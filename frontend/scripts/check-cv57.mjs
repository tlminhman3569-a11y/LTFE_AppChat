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
const args = process.argv.slice(2)
if (args.includes('--help')) {
    console.log('Default: mock API integration. --mock-missing-member / --mock-upload-error: expected blocked/fail paths (exit 1). --live: two authorized disposable accounts, CV49_ALLOW_WRITES=YES, CV49_A_USER/PASS, CV49_B_USER/PASS, VITE_CLOUDINARY_CLOUD_NAME/UPLOAD_PRESET. Node >=22. Live creates a room and uploads up to 4 public test images; no auto deletion or retries. UI manual.')
    process.exit(0)
}
if (args.some(x => !['--live', '--mock-missing-member', '--mock-upload-error'].includes(x)) || (args.includes('--live') && args.length !== 1) || args.length > 1) { console.error('Unknown argument'); process.exit(2) }
const live = args.includes('--live')
const mockMissing = args.includes('--mock-missing-member')
const mockUploadError = args.includes('--mock-upload-error')
const e = process.env
const a = live ? e.CV49_A_USER?.trim() : 'A'
const b = live ? e.CV49_B_USER?.trim() : 'B'
const cloud = live ? e.VITE_CLOUDINARY_CLOUD_NAME?.trim() : 'demo'
const preset = live ? e.VITE_CLOUDINARY_UPLOAD_PRESET?.trim() : 'demo'
if (live && (e.CV49_ALLOW_WRITES !== 'YES' || !a || !b || a.toLowerCase() === b.toLowerCase() || !e.CV49_A_PASS || !e.CV49_B_PASS || !cloud || !preset || !/^[a-z0-9_-]+$/i.test(cloud) || !globalThis.WebSocket)) {
    console.error('BLOCKED: need explicit write consent, two distinct authorized accounts, cloud/preset and Node WebSocket. No network calls made.'); process.exit(2)
}
const env = { VITE_CLOUDINARY_CLOUD_NAME: cloud, VITE_CLOUDINARY_UPLOAD_PRESET: preset }
const room = `cv57_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`
const server = { room: null, members: new Set(), messages: [], sessions: new Set(), id: 0 }
let httpCalls = 0
async function fakeFetch(_url, options) {
    httpCalls++
    if (mockUploadError) return new Response('{}', { status: 503 })
    const file = options.body.get('file')
    const format = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file.type]
    return new Response(JSON.stringify({ secure_url: `https://res.cloudinary.com/demo/image/upload/v1/test${httpCalls}.${format}`, public_id: `test${httpCalls}`, resource_type: 'image', format, bytes: file.size, width: 8, height: 8 }), { status: 200 })
}
function mockSocket(user) {
    const listeners = new Set()
    const ok = (event, data) => ({ event, status: 'success', data })
    const socket = {
        async connect() { server.sessions.add(socket) }, disconnect() { server.sessions.delete(socket) },
        async request(event, data) {
            if (event === 'LOGIN' || event === 'RE_LOGIN') return ok(event, { RE_LOGIN_CODE: 'mock-code' })
            if (event === 'CREATE_ROOM') { server.room = data.name; server.members.add(user); return ok(event, { name: data.name, own: user }) }
            if (event === 'JOIN_ROOM') { server.members.add(user); return ok(event, { name: data.name, own: a }) }
            if (event === 'OUT_ROOM') { server.members.delete(user); return ok(event, { name: data.name }) }
            if (event === 'GET_ROOM_CHAT_MES') return ok(event, { name: data.name, page: data.page, own: a, userList: [...server.members].filter(name => !mockMissing || name !== b).map(name => ({ name })), chatData: server.messages.filter(m => m.type === 1 && m.to === data.name) })
            if (event === 'GET_PEOPLE_CHAT_MES') return ok(event, server.messages.filter(m => m.type === 0 && ((m.name === user && m.to === data.name) || (m.name === data.name && m.to === user))))
            throw Error('unexpected mock event')
        },
        send(raw) {
            const { type, to, mes } = JSON.parse(raw).data.data
            assert.ok(type === 'people' || server.members.has(user))
            const m = { type: type === 'people' ? 0 : 1, name: user, to, mes, id: ++server.id }
            server.messages.push(m)
            for (const target of server.sessions) if (target.user === user || (type === 'people' ? target.user === to : server.members.has(target.user))) target.deliver(ok('SEND_CHAT', m))
        },
        subscribe(_event, fn) { listeners.add(fn); return () => listeners.delete(fn) },
        deliver(reply) { for (const fn of listeners) fn(reply) }, user,
    }
    return { socketClient: socket, SocketRequestError: class extends Error {} }
}
function loader(socketModule) {
    const cache = new Map()
    function load(path) {
        if (path === 'services/socketClient.ts' && socketModule) return socketModule
        if (cache.has(path)) return cache.get(path).exports
        const src = new URL(`../src/${path}`, import.meta.url)
        const code = ts.transpileModule(readFileSync(src, 'utf8').replaceAll('import.meta.env', 'testEnv'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
        const module = { exports: {} }; cache.set(path, module)
        runInNewContext(code, { module, exports: module.exports, testEnv: env, WebSocket: globalThis.WebSocket, setTimeout, clearTimeout, URL, TextEncoder, File, FormData, AbortController, fetch: live ? globalThis.fetch : fakeFetch, console: { error() {}, log() {}, warn() {} }, require: spec => {
            if (spec === '@reduxjs/toolkit') return toolkit
            if (!spec.startsWith('.')) throw Error('unexpected dependency')
            if (spec.endsWith('/messagesSlice')) return { fetchHistoryPage: history }
            const resolved = new URL(`${spec}.ts`, src).pathname
            const root = new URL('../src/', import.meta.url).pathname
            assert.ok(resolved.startsWith(root)); return load(resolved.slice(root.length))
        } })
        return module.exports
    }
    const history = toolkit.createAsyncThunk('messages/fetchHistoryPage', async () => {})
    return load
}
const clients = []
const report = { schemaVersion: 1, mode: live ? 'LIVE_API_ONLY' : 'MOCK_API_ONLY', createdAt: new Date().toISOString(), ui: 'NOT_RUN', result: 'BLOCKED', steps: [] }
let stage = 'setup'
function record(id, status, details = {}) { report.steps.push({ id, status, ...details }); console.log(`${status} ${id}`) }
function check(condition, code) { if (!condition) throw Error(code) }
async function open(user, pass) {
    const load = loader(live ? null : mockSocket(user))
    const socket = load('services/socketClient.ts').socketClient
    clients.push(socket)
    await socket.connect('wss://chat.longapp.io.vn/chat/chat')
    const login = await socket.request('LOGIN', { user, pass })
    check(login.status === 'success' && typeof login.data?.RE_LOGIN_CODE === 'string' && login.data.RE_LOGIN_CODE.trim(), 'LOGIN_UNCONFIRMED')
    const auth = load('store/slices/authSlice.ts'), rooms = load('store/slices/roomsSlice.ts')
    const store = toolkit.configureStore({ reducer: { auth: auth.default, rooms: rooms.default } })
    store.dispatch(auth.sessionStarted(user)); store.dispatch(auth.connectionStatusChanged('connected'))
    const gen = () => store.getState().auth.sessionGeneration
    const api = load('services/roomsApi.ts'), chat = load('services/chatApi.ts'), encode = load('utils/imageMessage.ts')
    const permission = load('features/rooms/roomImagePermission.ts')
    const events = []
    chat.subscribeToMessages(user, (c,m) => events.push({ c,m }), () => {}, (c,m) => events.push({ c,m }))
    return { user, socket, auth, rooms, store, gen, api, chat, encode, events, code: login.data.RE_LOGIN_CODE, upload: load('services/uploadApi.ts').uploadImage,
        allowed: c => socket.getStatus?.() !== 'disconnected' && permission.getImagePermission(store.getState(), c, gen(), null).allowed,
        refresh: () => store.dispatch(rooms.refreshRoomMembers({ name: room, sessionGeneration: gen() })).unwrap(),
    }
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const roomRef = { kind: 'room', name: room }
const person = name => ({ kind: 'people', name })
function roomInfo(result, client) {
    const data = result.status === 'success' ? result.data : null
    return { readStatus: result.status, ownerIsA: data?.ownerKnown === true && data.owner === a, membersKnown: data?.membersKnown === true, hasB: data?.membersKnown === true && data.members.includes(b), permission: client.allowed(roomRef) }
}
async function verifyRoom(c, id) {
    const info = roomInfo(await c.refresh(), c)
    const confirmed = info.ownerIsA && info.membersKnown && info.hasB && info.permission
    const mismatch = info.ownerIsA && info.membersKnown && c.user === b && info.permission !== info.hasB
    record(id, confirmed ? 'PASS' : mismatch ? 'FAIL' : 'BLOCKED', info)
    return confirmed
}
const fixtures = new URL('./cv51-fixtures/', import.meta.url)
function fixture(name, type) { return new File([readFileSync(new URL(name, fixtures))], name, { type }) }
function exact(m, sender, dest, mes, id) { return m.name === sender && m.to === dest.name && m.kind === dest.kind && m.mes === mes && m.clientMessageId === id }
async function history(c, ref, sender, dest, mes, id) {
    for (let i = 0; i < (live ? 5 : 1); i++) {
        const result = await c.chat.loadHistory(ref, 1, c.user)
        if (result.status === 'success') {
            const matches = result.data.messages.filter(m => m.clientMessageId === id)
            if (matches.length) return matches.length === 1 && exact(matches[0], sender, dest, mes, id)
        }
        if (live) await delay(700)
    }
    return false
}
async function sendImage(id, from, to, dest, file) {
    check(from.allowed(dest), 'PERMISSION_BLOCKED_BEFORE_UPLOAD')
    const up = await from.upload(file, AbortSignal.timeout(30000))
    if (up.status !== 'success') { record(`${id}-upload`, 'FAIL', { errorKind: up.error.kind }); throw Error('UPLOAD_FAILED') }
    // Verify public image can actually be downloaded, without logging URL.
    if (live) {
        const res = await fetch(up.data.url, { signal: AbortSignal.timeout(15000), redirect: 'error' })
        check(res.ok && res.headers.get('content-type')?.startsWith('image/') && (await res.arrayBuffer()).byteLength > 0, 'IMAGE_URL_UNREADABLE')
    }
    const messageId = randomBytes(16).toString('hex')
    const encoded = from.encode.serializeImageMessage({ version: 1, type: 'image', clientMessageId: messageId, image: up.data })
    check(encoded.status === 'success' && !!from.encode.parseImageMessage(encoded.data), 'IMAGE_ENCODING_FAILED')
    if (dest.kind === 'room') check(await verifyRoom(from, `${id}-pre-send-rights`), 'ROOM_RIGHTS_NOT_CONFIRMED')
    check(from.allowed(dest), 'PERMISSION_BLOCKED_BEFORE_SEND')
    const mes = encoded.data
    record(`${id}-write-attempt`, 'ATTEMPTED', { count: 1, destinationKind: dest.kind })
    from.chat.sendText(dest, mes) // exactly one write; never retry on unknown outcome
    for (let i = 0; i < (live ? 40 : 1) && !to.events.some(({m}) => exact(m, from.user, dest, mes, messageId)); i++) if (live) await delay(250)
    const receiverRef = dest.kind === 'room' ? dest : person(from.user)
    const realtime = to.events.filter(({c,m}) => c.kind === receiverRef.kind && c.name === receiverRef.name && exact(m, from.user, dest, mes, messageId)).length === 1
    const senderHistory = await history(from, dest, from.user, dest, mes, messageId)
    const receiverHistory = await history(to, receiverRef, from.user, dest, mes, messageId)
    const pass = realtime && senderHistory && receiverHistory
    record(id, pass ? 'PASS' : 'FAIL', { upload: true, publicUrlRead: live ? 'PASS' : 'NOT_RUN', mime: up.data.mimeType, payloadBytes: new TextEncoder().encode(mes).length, realtime, senderHistory, receiverHistory })
    check(pass, 'SEND_OR_HISTORY_NOT_CONFIRMED')
    return { from, to, dest, receiverRef, mes, messageId }
}
try {
    stage = 'CV57-01-login'; const A = await open(a, e.CV49_A_PASS), B = await open(b, e.CV49_B_PASS); record(stage, 'PASS')
    stage = 'CV57-02-invalid-file'
    for (const file of [fixture('not-image.txt', 'text/plain'), fixture('empty.jpg', 'image/jpeg'), new File([new Uint8Array(5*1024*1024+1)], 'large.png', { type: 'image/png' })]) {
        const r = await A.upload(file); check(r.status === 'error' && r.error.kind === 'validation', 'INVALID_FILE_NOT_REJECTED')
    }
    if (!live) check(httpCalls === 0, 'INVALID_FILE_FETCHED'); record(stage, 'PASS')
    stage = 'CV57-03-private-A-B'; const first = await sendImage(stage, A, B, person(b), fixture('valid-png.png', 'image/png'))
    stage = 'CV57-04-private-B-A'; await sendImage(stage, B, A, person(a), fixture('valid-jpeg.jpg', 'image/jpeg'))
    stage = 'CV57-05-create-join'; const created = await A.api.createRoom(room); check(created.status === 'success', 'CREATE_UNCONFIRMED'); A.store.dispatch(A.rooms.roomConfirmed(created.data))
    check(!B.allowed(roomRef), 'NONMEMBER_ALLOWED'); const joined = await B.api.joinRoom(room); check(joined.status === 'success', 'JOIN_UNCONFIRMED'); B.store.dispatch(B.rooms.roomConfirmed(joined.data)); record(stage, 'PASS')
    stage = 'CV57-06-membership'; const ba = await verifyRoom(A, `${stage}-A`), bb = await verifyRoom(B, `${stage}-B`)
    if (!ba || !bb) { report.diagnosis = 'ROOM_METADATA_OR_PERMISSION_UNCONFIRMED'; throw Error('ROOM_BLOCKED') }
    stage = 'CV57-07-room-B-A'; const sentRoom = await sendImage(stage, B, A, roomRef, fixture('valid-webp.webp', 'image/webp'))
    stage = 'CV57-07b-room-A-B'; await sendImage(stage, A, B, roomRef, fixture('valid-png.png', 'image/png'))
    stage = 'CV57-08-relogin-B'; B.socket.disconnect(); B.store.dispatch(B.auth.connectionStatusChanged('reconnecting')); await B.socket.connect('wss://chat.longapp.io.vn/chat/chat')
    const restored = await B.socket.request('RE_LOGIN', { user: b, code: B.code }); check(restored.status === 'success' && typeof restored.data?.RE_LOGIN_CODE === 'string' && restored.data.RE_LOGIN_CODE.trim(), 'RELOGIN_UNCONFIRMED'); B.store.dispatch(B.auth.sessionReconnected())
    const privateSaved = await history(B, first.receiverRef, a, first.dest, first.mes, first.messageId)
    const roomSaved = await history(B, roomRef, b, roomRef, sentRoom.mes, sentRoom.messageId)
    record(stage, privateSaved && roomSaved ? 'PASS' : 'FAIL', { privateSaved, roomSaved }); check(privateSaved && roomSaved, 'RELOGIN_HISTORY_MISSING')
    stage = 'CV57-09-out'; check(await verifyRoom(B, `${stage}-before`), 'OUT_RIGHTS_UNCONFIRMED'); const out = await B.api.leaveRoom(room); check(out.status === 'success', 'OUT_UNCONFIRMED'); B.store.dispatch(B.rooms.roomLeft({ name: room, sessionGeneration: B.gen() })); check(!B.allowed(roomRef) && B.allowed(person(a)), 'LEFT_PERMISSION_WRONG'); record(stage, 'PASS', { roomImageAllowed: false, privateAllowed: true, attemptedUnauthorizedSend: false })
    stage = 'CV57-10-rejoin'; const again = await B.api.joinRoom(room); check(again.status === 'success', 'REJOIN_UNCONFIRMED'); B.store.dispatch(B.rooms.roomConfirmed(again.data)); check(await verifyRoom(B, stage), 'REJOIN_METADATA_UNCONFIRMED')
    report.result = live ? 'API_PASS_UI_PENDING' : 'MOCK_PASS'
} catch (err) {
    report.stoppedAt = stage
    // Error messages from dependencies can contain secrets: only our known fixed codes are allowed.
    const known = new Set(['LOGIN_UNCONFIRMED','INVALID_FILE_NOT_REJECTED','INVALID_FILE_FETCHED','PERMISSION_BLOCKED_BEFORE_UPLOAD','UPLOAD_FAILED','IMAGE_URL_UNREADABLE','IMAGE_ENCODING_FAILED','ROOM_RIGHTS_NOT_CONFIRMED','PERMISSION_BLOCKED_BEFORE_SEND','SEND_OR_HISTORY_NOT_CONFIRMED','CREATE_UNCONFIRMED','NONMEMBER_ALLOWED','JOIN_UNCONFIRMED','ROOM_BLOCKED','RELOGIN_UNCONFIRMED','RELOGIN_HISTORY_MISSING','OUT_RIGHTS_UNCONFIRMED','OUT_UNCONFIRMED','LEFT_PERMISSION_WRONG','REJOIN_UNCONFIRMED','REJOIN_METADATA_UNCONFIRMED'])
    report.diagnosis ??= known.has(err?.message) ? err.message : 'UNEXPECTED_ERROR'
    if (report.steps.some(s => s.status === 'FAIL')) report.result = 'FAIL'
    if (!report.steps.some(s => s.id === stage && s.status !== 'PASS')) record(stage, 'BLOCKED')
    process.exitCode = 1
} finally {
    for (const socket of clients) socket.disconnect()
    report.finishedAt = new Date().toISOString()
    if (!live) report.mockHttpCalls = httpCalls
    const path = join(tmpdir(), `cv57-${Date.now()}-${randomBytes(3).toString('hex')}-sanitized.json`)
    writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    console.log(`${report.result}; evidence: ${path}; UI NOT_RUN. ${live ? 'Test room, public uploads and test messages may remain; no auto-delete.' : 'No network.'}`)
}
