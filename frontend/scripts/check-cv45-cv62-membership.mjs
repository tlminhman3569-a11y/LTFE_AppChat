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
    let raw, requestMeta
    const api = load('services/roomsApi.ts', { './socketClient': { SocketRequestError, socketClient: { request: async (...args) => { raw = undefined; requestMeta = { event: args[0], page: args[1]?.page ?? null }; raw = await request(...args); return raw } } } })
    const rooms = load('store/slices/roomsSlice.ts', { '@reduxjs/toolkit': toolkit, '../../services/roomsApi': api, '../../utils/conversationKey': keys, './authSlice': auth, './messagesSlice': { fetchHistoryPage: history } })
    const store = toolkit.configureStore({ reducer: { auth: auth.default, rooms: rooms.default } })
    store.dispatch(auth.sessionStarted(username)); store.dispatch(auth.connectionStatusChanged('connected'))
    const gen = () => store.getState().auth.sessionGeneration
    const entry = name => store.getState().rooms.byKey[keys.createConversationKey({ kind: 'room', name })]
    const allowed = name => permission.getImagePermission(store.getState(), { kind: 'room', name }, gen(), null).allowed
    let readId = 0
    const read = async (name, page = 1, refresh = false) => {
        let result
        if (refresh) result = await store.dispatch(rooms.refreshRoomMembers({ name, sessionGeneration: gen() })).unwrap()
        else {
            const arg = { conversation: { kind: 'room', name }, page, sessionGeneration: gen() }
            const id = `probe-${++readId}`
            store.dispatch(history.pending(id, arg))
            result = await api.loadRoom(name, page)
            store.dispatch(history.fulfilled(result.status === 'success' ? { status: 'success', data: { room: result.data } } : result, id, arg))
        }
        return result
    }
    const change = async (action, name) => {
        const result = await api[action](name)
        if (result.status === 'success') store.dispatch(rooms.roomConfirmed(result.data))
        return result
    }
    return { api, store, rooms, gen, entry, allowed, read, change, raw: () => raw, requestMeta: () => requestMeta }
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
    await check('Page 1 refresh still missing B keeps exact list and permission locked', async () => {
        const result = await read([{ id: 765, name: 'Danh' }], 1, true)
        const step = summarizeStep('refresh-B', 'B', b, result, room, 'A', 'B')
        assert.deepEqual([...b.entry(room).room.members], ['Danh']); assert.equal(b.entry(room).membershipConflict, true)
        assert.equal(step.request.page, 1); assert.equal(step.adapterListMatchesRaw, true); assert.equal(step.storeListMatchesRaw, true)
        assert.equal(step.review.outcome, 'LOCKED_MISSING_B'); assert.equal(step.review.permissionCheck, 'PASS')
    })
    await check('Page 1 exact account match restores permission', async () => { const result = await read([{ id: 12, name: 'B' }], 1, true); assert.equal(b.entry(room).membershipConflict, false); assert.equal(b.allowed(room), true); const step = summarizeStep('refresh-B', 'B', b, result, room, 'A', 'B'); assert.equal(step.review.outcome, 'OPEN_CONFIRMED_B'); assert.equal(step.review.permissionCheck, 'PASS') })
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
    await check('Report distinguishes persistent missing B, recovery and unsafe permission', () => {
        const make = (outcome, permissionCheck = 'PASS') => ({ review: { outcome, permissionCheck } })
        const a = make('OWNER_CONFIRMED_B_PRESENT')
        const missing = make('LOCKED_MISSING_B'), present = make('OPEN_CONFIRMED_B')
        assert.equal(reviewRun(missing, missing, a, a).result, 'BLOCKED')
        assert.equal(reviewRun(missing, present, a, a).transition, 'MISSING_B_THEN_CONFIRMED')
        assert.equal(reviewRun(missing, present, a, a).result, 'API_MATCH_UI_PENDING')
        assert.equal(reviewRun(make('UNSAFE_PERMISSION', 'FAIL'), present, a, a).result, 'FRONTEND_MISMATCH')
        assert.equal(reviewRun(present, make('INCONCLUSIVE', 'NOT_VERIFIED'), a, a).result, 'BLOCKED')
        assert.equal(reviewRun(present, present, a, make('OWNER_CONFIRMED_B_MISSING')).result, 'BLOCKED')
    })
    await check('Malformed or missing member list is not evidence of successful verification', async () => {
        await joinAck(); await read(['Danh'])
        const result = await read(undefined, 1, true)
        const step = summarizeStep('refresh-B', 'B', b, result, room, 'A', 'C')
        assert.equal(step.review.outcome, 'INCONCLUSIVE'); assert.equal(step.review.permissionCheck, 'NOT_VERIFIED')
        assert.equal(step.imagePermission, false)
    })
    await check('Sanitized raw summary never includes real names, IDs, chat content or session codes', () => {
        const sample = { event: 'GET_ROOM_CHAT_MES', status: 'success', data: { name: 'private-room-name', page: 1, own: 'private-user-A', userList: [{ id: 987654321, name: 'private-user-B' }, { id: 'private-id', name: 'private-other' }], chatData: [{ mes: 'private-message' }], RE_LOGIN_CODE: 'private-code' } }
        const summary = rawSummary(sample, 'private-room-name', 'private-user-A', 'private-user-B')
        assert.equal(summary.owner, 'A'); assert.deepEqual(summary.members.map(x => x.account), ['B', 'OTHER'])
        assert.equal(JSON.stringify(summary).includes('private-'), false); assert.equal(JSON.stringify(summary).includes('987654321'), false)
    })
    console.log(`CV45/CV62: ${count}/${count} PASS (offline, no API/UI). Run --live for real API evidence.`)
}
function rawList(raw) {
    const d = raw?.data
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { field: 'missing', list: undefined }
    for (const field of ['userList', 'user', 'members']) if (Object.hasOwn(d, field)) return { field, list: d[field] }
    return { field: 'missing', list: undefined }
}
function rawSummary(raw, name, a, b) {
    const d = raw?.data
    const { field, list } = rawList(raw)
    const who = n => n === a ? 'A' : n === b ? 'B' : typeof n === 'string' && n.trim() ? 'OTHER' : 'INVALID'
    return { event: ['CREATE_ROOM','JOIN_ROOM','GET_ROOM_CHAT_MES'].includes(raw?.event) ? raw.event : 'unknown', status: ['success','error'].includes(raw?.status) ? raw.status : 'unknown', roomMatches: d?.name === name,
        page: Number.isInteger(d?.page) ? d.page : null, owner: who(d && Object.hasOwn(d, 'own') ? d.own : d?.owner), listField: field,
        members: Array.isArray(list) ? list.map(x => ({ account: who(typeof x === 'string' ? x : x?.name), idPresent: typeof x?.id === 'number' || typeof x?.id === 'string' })) : null }
}
function summarizeStep(label, actor, c, result, name, a, b) {
    const response = c.raw(), raw = rawSummary(response, name, a, b)
    const data = result.status === 'success' ? result.data : null
    const who = n => n === a ? 'A' : n === b ? 'B' : 'OTHER'
    const entry = c.entry(name), request = c.requestMeta()
    const { list } = rawList(response)
    const names = Array.isArray(list) ? list.map(x => typeof x === 'string' ? x : x?.name) : null
    const normalized = names?.every(n => typeof n === 'string' && n.trim()) ? [...new Set(names)] : null
    const matches = values => normalized !== null && Array.isArray(values) && JSON.stringify(values) === JSON.stringify(normalized)
    const step = { label, actor, capturedAt: new Date().toISOString(), request, raw, adapterStatus: result.status,
        adapterErrorKind: result.status !== 'success' ? result.error.kind : undefined,
        adapterMembers: data?.membersKnown ? data.members?.map(who) : null, adapterOwner: data?.ownerKnown ? who(data.owner) : null,
        adapterMembership: data?.membership ?? null, adapterListMatchesRaw: matches(data?.members),
        storeMembers: entry?.room.membersKnown ? entry.room.members?.map(who) : null, storeListMatchesRaw: matches(entry?.room.members),
        storeMembership: entry?.room.membership ?? 'unknown', membershipConflict: !!entry?.membershipConflict, imagePermission: c.allowed(name) }
    if (request?.event === 'GET_ROOM_CHAT_MES' && request.page === 1) step.review = evaluateRead(step)
    return step
}
function evaluateRead(step) {
    const { raw } = step
    if (raw.event !== 'GET_ROOM_CHAT_MES' || raw.status !== 'success' || !raw.roomMatches || (raw.page !== null && raw.page !== 1)
        || raw.owner !== 'A' || !Array.isArray(raw.members) || raw.members.some(m => m.account === 'INVALID')) {
        return { outcome: 'INCONCLUSIVE', permissionCheck: 'NOT_VERIFIED', expectedImagePermission: null }
    }
    const containsB = raw.members.some(m => m.account === 'B')
    const expected = step.actor === 'A' || containsB
    const expectedMembership = step.actor === 'A' ? 'owner' : containsB ? 'member' : 'unknown'
    if (step.adapterStatus !== 'success') return { outcome: 'INCONCLUSIVE', permissionCheck: 'NOT_VERIFIED', expectedImagePermission: null }
    const pass = step.adapterOwner === 'A' && step.adapterListMatchesRaw && step.storeListMatchesRaw
        && step.imagePermission === expected && step.storeMembership === expectedMembership
        && (step.actor === 'A' || step.membershipConflict === !containsB)
    const outcome = !pass ? 'UNSAFE_PERMISSION' : step.actor === 'A'
        ? containsB ? 'OWNER_CONFIRMED_B_PRESENT' : 'OWNER_CONFIRMED_B_MISSING'
        : containsB ? 'OPEN_CONFIRMED_B' : 'LOCKED_MISSING_B'
    return { outcome, permissionCheck: pass ? 'PASS' : 'FAIL', expectedImagePermission: expected, containsB }
}
function reviewRun(firstB, freshB, firstA, freshA, afterRelogin = null) {
    const steps = [firstB, freshB, firstA, freshA, ...(afterRelogin ? [afterRelogin] : [])]
    const checks = steps.map(x => x.review)
    const before = firstB.review?.outcome, after = freshB.review?.outcome
    const transition = before === 'LOCKED_MISSING_B' && after === 'OPEN_CONFIRMED_B' ? 'MISSING_B_THEN_CONFIRMED'
        : before === 'LOCKED_MISSING_B' && after === 'LOCKED_MISSING_B' ? 'MISSING_B_PERSISTS'
            : before === 'OPEN_CONFIRMED_B' && after === 'LOCKED_MISSING_B' ? 'B_DISAPPEARED_ON_REFRESH'
                : before === 'OPEN_CONFIRMED_B' && after === 'OPEN_CONFIRMED_B' ? 'B_CONFIRMED_BOTH_READS' : 'INCONCLUSIVE'
    const failed = checks.some(x => x?.permissionCheck === 'FAIL')
    const verified = checks.every(x => x?.permissionCheck === 'PASS')
    const finalMatch = after === 'OPEN_CONFIRMED_B' && freshA.review?.outcome === 'OWNER_CONFIRMED_B_PRESENT'
        && (!afterRelogin || afterRelogin.review?.outcome === 'OPEN_CONFIRMED_B')
    const rawMissingB = step => step.raw?.event === 'GET_ROOM_CHAT_MES' && step.raw.status === 'success' && step.raw.roomMatches
        && (step.raw.page === null || step.raw.page === 1) && Array.isArray(step.raw.members)
        && step.raw.members.every(m => m.account !== 'INVALID') && !step.raw.members.some(m => m.account === 'B')
    const missingB = steps.some(rawMissingB) || checks.some(x => ['LOCKED_MISSING_B','OWNER_CONFIRMED_B_MISSING'].includes(x?.outcome))
    const diagnosis = rawMissingB(freshB) ? 'RAW_B_LIST_MISSING_B_AFTER_REFRESH'
        : rawMissingB(freshA) ? 'RAW_A_LIST_MISSING_B_AFTER_REFRESH'
            : missingB ? 'RAW_LIST_MISSING_B_OBSERVED'
                : failed ? 'CHECK_RAW_ADAPTER_AND_SESSION' : verified && finalMatch ? 'RAW_LISTS_MATCH' : 'CHECK_INCONCLUSIVE_STEPS'
    return { result: failed ? 'FRONTEND_MISMATCH' : verified && finalMatch ? 'API_MATCH_UI_PENDING' : 'BLOCKED', transition, diagnosis,
        frontendReadChecks: failed ? 'FAIL' : verified ? 'PASS' : 'PARTIAL', apiMissingBObserved: missingB,
        followUp: [ ...(missingB || !verified ? ['Kiet: verify JOIN_ROOM / GET_ROOM_CHAT_MES response; coordinate server/API owner'] : []),
            ...(failed ? ['Khoi: compare adapter, Redux and permission; investigate mismatch'] : []),
            ...(afterRelogin && afterRelogin.review?.outcome !== 'OPEN_CONFIRMED_B' ? ['Man: compare LOGIN/RE_LOGIN session mapping if inconsistent'] : []) ] }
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
    const record = { schemaVersion: 2, mode: 'live-api-only', createdAt: new Date().toISOString(), testRoom: name, result: 'BLOCKED', steps: [], ui: 'NOT_RUN', imageSend: 'NOT_RUN' }
    console.log(`LIVE API ONLY | test room: ${name} | two independent WebSockets | no image/send`)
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
    function note(label, actor, c, result) {
        const step = summarizeStep(label, actor, c, result, name, a, b)
        record.steps.push(step); console.log(JSON.stringify(step)); return step
    }
    try {
        stage = 'login-A'; const ca = await open(a, passA)
        stage = 'login-B'; const cb = await open(b, passB)
        stage = 'create-A'; const create = await ca.change('createRoom', name); note(stage, 'A', ca, create); if (create.status !== 'success') throw new Error('create unconfirmed')
        stage = 'read-A-before-join'; note(stage, 'A', ca, await ca.read(name))
        stage = 'join-B'; const joined = await cb.change('joinRoom', name); note(stage, 'B', cb, joined); if (joined.status !== 'success') throw new Error('join unconfirmed')
        stage = 'read-B-after-join'; const firstB = note(stage, 'B', cb, await cb.read(name))
        stage = 'read-A-after-join'; const firstA = note(stage, 'A', ca, await ca.read(name))
        stage = 'refresh-B'; const freshB = note(stage, 'B', cb, await cb.read(name, 1, true))
        stage = 'refresh-A'; const freshA = note(stage, 'A', ca, await ca.read(name, 1, true))
        let afterRelogin = null
        if (process.argv.includes('--relogin')) {
            stage = 'relogin-B'; cb.socket.disconnect(); cb.store.dispatch(auth.connectionStatusChanged('reconnecting')); await cb.socket.connect(url)
            const restored = await cb.socket.request('RE_LOGIN', { user: b, code: cb.code })
            if (restored.status !== 'success' || typeof restored.data?.RE_LOGIN_CODE !== 'string' || !restored.data.RE_LOGIN_CODE.trim()) throw new Error('relogin unconfirmed')
            record.steps.push({ label: stage, status: 'success' }); cb.store.dispatch(auth.sessionReconnected())
            stage = 'read-B-after-relogin'; afterRelogin = note(stage, 'B', cb, await cb.read(name, 1, true))
        }
        const review = reviewRun(firstB, freshB, firstA, freshA, afterRelogin)
        Object.assign(record, review)
        console.log(`JOIN -> refresh page 1: ${review.transition}; frontend checks: ${review.frontendReadChecks}; API missing B observed: ${review.apiMissingBObserved}`)
        if (record.result !== 'API_MATCH_UI_PENDING') process.exitCode = 1
    } catch { record.stoppedAt = stage; record.followUp = ['Check stopped stage; no conclusion on unexecuted steps. Coordinate Kiet for API response or Man for session mapping as applicable.']; process.exitCode = 1 }
    finally {
        for (const socket of connections) socket.disconnect()
        record.finishedAt = new Date().toISOString()
        writeFileSync(path, JSON.stringify(record, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
        console.log(`Result: ${record.result}. Sanitized log: ${path}. No image upload/SEND_CHAT; one test room may remain.`)
    }
}
const args = process.argv.slice(2)
if (args.includes('--help')) console.log('Default: OFFLINE mocks only. Real API: node scripts/check-cv45-cv62-membership.mjs --live [--relogin]. Requires two distinct authorized CV49_A_USER/PASS, CV49_B_USER/PASS and CV49_ALLOW_WRITES=YES. Output: OS temp directory, sanitized JSON. UI remains manual.')
else if (args.some(arg => !['--live', '--relogin'].includes(arg)) || (args.includes('--relogin') && !args.includes('--live'))) {
    console.error('Invalid flags. Use --help; --relogin requires --live.'); process.exitCode = 1
} else if (args.includes('--live')) await live()
else { console.log('OFFLINE MOCK ONLY — not real API evidence.'); await offline() }
