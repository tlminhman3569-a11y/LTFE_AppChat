import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
const require = createRequire(import.meta.url)
const toolkit = require('@reduxjs/toolkit')
function load(path, deps = {}) {
    const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    const module = { exports: {} }
    runInNewContext(js, { module, exports: module.exports, WebSocket: globalThis.WebSocket, setTimeout, clearTimeout, console,
        require: name => { assert.ok(Object.hasOwn(deps, name), `Unexpected import ${name}`); return deps[name] } })
    return module.exports
}
const auth = load('store/slices/authSlice.ts', { '@reduxjs/toolkit': toolkit })
const keys = load('utils/conversationKey.ts')
const permission = load('features/rooms/roomImagePermission.ts', { '../../utils/conversationKey': keys })
const history = toolkit.createAsyncThunk('messages/fetchHistoryPage', async () => {})
function client(username, request, SocketRequestError = class extends Error {}) {
    let raw
    const api = load('services/roomsApi.ts', { './socketClient': { SocketRequestError, socketClient: { request: async (...args) => { raw = undefined; raw = await request(...args); return raw } } } })
    const rooms = load('store/slices/roomsSlice.ts', { '@reduxjs/toolkit': toolkit, '../../services/roomsApi': api, '../../utils/conversationKey': keys, './authSlice': auth, './messagesSlice': { fetchHistoryPage: history } })
    const store = toolkit.configureStore({ reducer: { auth: auth.default, rooms: rooms.default } })
    store.dispatch(auth.sessionStarted(username)); store.dispatch(auth.connectionStatusChanged('connected'))
    const gen = () => store.getState().auth.sessionGeneration
    const entry = name => store.getState().rooms.byKey[keys.createConversationKey({ kind: 'room', name })]
    const allowed = name => permission.getImagePermission(store.getState(), { kind: 'room', name }, gen(), null).allowed
    const read = async (name, page = 1, refresh = false) => {
        let result
        if (refresh) result = await store.dispatch(rooms.refreshRoomMembers({ name, sessionGeneration: gen() })).unwrap()
        else {
            result = await api.loadRoom(name, page)
            if (result.status === 'success') store.dispatch(history.fulfilled({ status: 'success', data: { room: result.data } }, 'probe', { sessionGeneration: gen() }))
        }
        return result
    }
    const change = async (action, name) => {
        const result = await api[action](name)
        if (result.status === 'success') store.dispatch(rooms.roomConfirmed(result.data))
        return result
    }
    return { api, store, rooms, gen, entry, allowed, read, change, raw: () => raw }
}
const room = 'cv45_cv62_mock'
const reply = (event, data) => ({ event, status: 'success', data: { name: room, ...data } })
async function offline() {
    let response
    const b = client('B', async () => response)
    let count = 0
    const check = async (label, fn) => { await fn(); console.log(`PASS ${++count}: ${label}`) }
    const joinAck = () => { response = reply('JOIN_ROOM', { own: 'A' }); return b.change('joinRoom', room) }
    const read = (members, page = 1, refresh = false) => { response = reply('GET_ROOM_CHAT_MES', { own: 'A', chatData: [], ...(members === undefined ? {} : { userList: members }) }); return b.read(room, page, refresh) }
    await check('JOIN success, exact raw Danh list -> unknown, no image permission', async () => {
        assert.equal((await joinAck()).status, 'success'); assert.equal(b.allowed(room), true)
        const result = await read([{ id: 765, name: 'Danh' }]); assert.equal(result.status, 'success')
        assert.deepEqual([...result.data.members], ['Danh']); assert.equal(result.data.membership, 'unknown')
        assert.equal(b.entry(room).room.membership, 'unknown'); assert.equal(b.entry(room).membershipConflict, true); assert.equal(b.allowed(room), false)
    })
    await check('Repeated JOIN ACK cannot override known conflict', async () => { await joinAck(); assert.equal(b.allowed(room), false) })
    await check('Missing metadata does not clear conflict', async () => { await read(undefined); assert.equal(b.entry(room).membershipConflict, true); assert.equal(b.allowed(room), false) })
    await check('Page 2 positive metadata cannot clear conflict', async () => { await read([{ id: 12, name: 'B' }], 2); assert.equal(b.allowed(room), false) })
    await check('Refresh failure or malformed response does not clear conflict', async () => { response = reply('GET_ROOM_CHAT_MES', { userList: [null], chatData: [] }); assert.equal((await b.read(room, 1, true)).status, 'error'); assert.equal(b.allowed(room), false) })
    await check('Page 1 exact account match restores permission', async () => { await read([{ id: 12, name: 'B' }], 1, true); assert.equal(b.entry(room).membershipConflict, false); assert.equal(b.allowed(room), true) })
    await check('Reconnect followed by wrong list remains blocked', async () => { b.store.dispatch(auth.sessionReconnected()); await read([{ id: 765, name: 'Danh' }]); assert.equal(b.entry(room).membershipConflict, true); assert.equal(b.allowed(room), false) })
    await check('Same room name as private chat does not block private images', () => { assert.equal(permission.getImagePermission(b.store.getState(), { kind: 'people', name: room }, b.gen(), null).allowed, true) })
    await check('Old session cannot clear conflict; new account resets state', () => {
        const old = b.gen(); b.store.dispatch(auth.sessionCleared()); b.store.dispatch(auth.sessionStarted('C')); b.store.dispatch(auth.connectionStatusChanged('connected'))
        b.store.dispatch(history.fulfilled({ status: 'success', data: { room: { roomName: room, page: 1, messages: [], ownerKnown: false, membersKnown: true, members: ['C'], membership: 'unknown' } } }, 'old', { sessionGeneration: old }))
        assert.equal(b.entry(room), undefined); assert.equal(b.allowed(room), false)
    })
    await check('Contradictory JOIN payload is blocked immediately', async () => { response = reply('JOIN_ROOM', { own: 'A', userList: [{ id: 765, name: 'Danh' }] }); await b.change('joinRoom', room); assert.equal(b.entry(room).membershipConflict, true); assert.equal(b.allowed(room), false) })
    await check('OUT uncertain/rejected and left are never unlocked by matching read', async () => {
        b.store.dispatch(b.rooms.roomLeaveUncertain({ name: room, sessionGeneration: b.gen() })); await read(['C']); assert.equal(b.allowed(room), false)
        b.store.dispatch(b.rooms.roomLeaveRejected({ name: room, sessionGeneration: b.gen(), message: 'rejected' })); await read(['C']); assert.equal(b.allowed(room), false)
        b.store.dispatch(b.rooms.roomLeft({ name: room, sessionGeneration: b.gen() })); await read(['C']); assert.equal(b.allowed(room), false)
    })
    await check('Owner A may be absent from list and remain owner', async () => {
        const a = client('A', async () => reply('GET_ROOM_CHAT_MES', { own: 'A', userList: [{ id: 765, name: 'Danh' }], chatData: [] })); await a.read(room); assert.equal(a.entry(room).room.membership, 'owner'); assert.equal(a.allowed(room), true)
    })
    console.log(`CV45/CV62: ${count}/${count} PASS (offline, no API/UI).`)
}
function rawSummary(raw, name, a, b) {
    const d = raw?.data
    const list = d?.userList ?? d?.user ?? d?.members
    const who = n => n === a ? 'A' : n === b ? 'B' : typeof n === 'string' && n.trim() ? 'OTHER' : 'INVALID'
    return { event: ['CREATE_ROOM','JOIN_ROOM','GET_ROOM_CHAT_MES'].includes(raw?.event) ? raw.event : 'unknown', status: ['success','error'].includes(raw?.status) ? raw.status : 'unknown', roomMatches: d?.name === name,
        owner: who(d?.own ?? d?.owner), listField: d && Object.hasOwn(d, 'userList') ? 'userList' : d && Object.hasOwn(d, 'user') ? 'user' : d && Object.hasOwn(d, 'members') ? 'members' : 'missing',
        members: Array.isArray(list) ? list.map(x => ({ account: who(typeof x === 'string' ? x : x?.name), idPresent: typeof x?.id === 'number' || typeof x?.id === 'string' })) : null }
}
async function live() {
    const a = process.env.CV49_A_USER, b = process.env.CV49_B_USER
    const passA = process.env.CV49_A_PASS, passB = process.env.CV49_B_PASS
    if (process.env.CV49_ALLOW_WRITES !== 'YES' || !a || !b || !passA || !passB || a.toLowerCase() === b.toLowerCase() || !globalThis.WebSocket) {
        console.error('Live refused: two distinct authorized accounts, CV49_ALLOW_WRITES=YES and Node WebSocket required.'); process.exitCode = 1; return
    }
    const name = `cv62_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`
    const url = 'wss://chat.longapp.io.vn/chat/chat'
    const path = join(tmpdir(), `cv45-cv62-${Date.now()}-sanitized.json`)
    const record = { mode: 'live-api-only', createdAt: new Date().toISOString(), result: 'BLOCKED', steps: [], ui: 'NOT_RUN', imageSend: 'NOT_RUN' }
    const connections = []
    let stage = 'connect'
    const open = async (user, pass) => {
        // Two independently instantiated copies of the actual socketClient, not a shared session.
        const socket = load('services/socketClient.ts'); connections.push(socket.socketClient)
        await socket.socketClient.connect(url)
        const login = await socket.socketClient.request('LOGIN', { user, pass })
        if (login.status !== 'success' || typeof login.data?.RE_LOGIN_CODE !== 'string' || !login.data.RE_LOGIN_CODE.trim()) throw new Error('login not confirmed')
        return { ...client(user, socket.socketClient.request, socket.SocketRequestError), socket: socket.socketClient, code: login.data.RE_LOGIN_CODE }
    }
    function note(label, c, result) {
        const raw = rawSummary(c.raw(), name, a, b)
        const data = result.status === 'success' ? result.data : null
        const who = n => n === a ? 'A' : n === b ? 'B' : 'OTHER'
        const entry = c.entry(name)
        const step = { label, raw, adapterStatus: result.status, adapterErrorKind: result.status !== 'success' ? result.error.kind : undefined,
            adapterMembers: data?.membersKnown ? data.members?.map(who) : null, adapterOwner: data?.ownerKnown ? who(data.owner) : null,
            storeMembership: entry?.room.membership ?? 'unknown', membershipConflict: !!entry?.membershipConflict, imagePermission: c.allowed(name) }
        record.steps.push(step); console.log(JSON.stringify(step)); return step
    }
    try {
        stage = 'login-A'; const ca = await open(a, passA)
        stage = 'login-B'; const cb = await open(b, passB)
        stage = 'create-A'; const create = await ca.change('createRoom', name); note(stage, ca, create); if (create.status !== 'success') throw new Error('create unconfirmed')
        stage = 'read-A-before-join'; note(stage, ca, await ca.read(name))
        stage = 'join-B'; const joined = await cb.change('joinRoom', name); note(stage, cb, joined); if (joined.status !== 'success') throw new Error('join unconfirmed')
        stage = 'read-B-after-join'; const firstB = note(stage, cb, await cb.read(name))
        stage = 'read-A-after-join'; const firstA = note(stage, ca, await ca.read(name))
        stage = 'refresh-B'; const freshB = note(stage, cb, await cb.read(name, 1, true))
        if (process.argv.includes('--relogin')) {
            stage = 'relogin-B'; cb.socket.disconnect(); cb.store.dispatch(auth.connectionStatusChanged('reconnecting')); await cb.socket.connect(url)
            const restored = await cb.socket.request('RE_LOGIN', { user: b, code: cb.code })
            if (restored.status !== 'success' || typeof restored.data?.RE_LOGIN_CODE !== 'string' || !restored.data.RE_LOGIN_CODE.trim()) throw new Error('relogin unconfirmed')
            record.steps.push({ label: stage, status: 'success' }); cb.store.dispatch(auth.sessionReconnected())
            stage = 'read-B-after-relogin'; note(stage, cb, await cb.read(name, 1, true))
        }
        const reads = record.steps.filter(x => x.label.includes('after-join') || x.label === 'refresh-B' || x.label === 'read-B-after-relogin')
        const consistent = reads.every(x => x.raw.status === 'success' && x.raw.roomMatches && x.raw.owner === 'A' && x.raw.members?.some(m => m.account === 'B') && x.adapterStatus === 'success' && x.adapterOwner === 'A' && x.adapterMembers?.includes('B') && x.imagePermission && !x.membershipConflict)
        record.result = consistent ? 'API_MATCH_UI_PENDING' : 'BLOCKED'
        record.diagnosis = firstB.raw.status === 'success' && firstB.raw.roomMatches && firstB.raw.members && !firstB.raw.members.some(m => m.account === 'B') ? 'RAW_B_LIST_MISSING_B' : firstA.raw.members && !firstA.raw.members.some(m => m.account === 'B') ? 'RAW_A_LIST_MISSING_B' : !freshB.imagePermission ? 'CHECK_RAW_ADAPTER_AND_SESSION' : 'CHECK_ALL_STEPS'
        if (!consistent) process.exitCode = 1
    } catch { record.stoppedAt = stage; process.exitCode = 1 }
    finally {
        for (const socket of connections) socket.disconnect()
        writeFileSync(path, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
        console.log(`Result: ${record.result}. Sanitized log: ${path}. No image upload/SEND_CHAT; one test room may remain.`)
    }
}
if (process.argv.includes('--live')) await live()
else await offline()
