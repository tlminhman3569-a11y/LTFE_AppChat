import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
const require = createRequire(import.meta.url)
const calls = []
let requests = []
const socket = { request(event, data) {
    calls.push({ event, data })
    return new Promise(resolve => requests.push({ event, data, resolve }))
}, send(raw) { calls.push({ event: 'WRITE', raw }) } }
let refs = [], cursor = 0, hookState, cleanup
const reactHooks = {
    useRef: initial => refs[cursor++] ?? (refs[cursor - 1] = { current: initial }),
    useState: initial => [hookState ?? initial, value => { hookState = value }],
    useEffect: effect => { cleanup ??= effect() },
}
let upload = async () => ({ status: 'error', error: { kind: 'connection', message: 'HTTP 503' } })
const modules = new Map()
function load(url) {
    if (url.pathname.endsWith('/services/socketClient.ts')) return { socketClient: socket, SocketRequestError: class extends Error {} }
    if (url.pathname.endsWith('/services/uploadApi.ts')) return { uploadImage: (...args) => upload(...args) }
    if (modules.has(url.href)) return modules.get(url.href).exports
    const module = { exports: {} }; modules.set(url.href, module)
    const source = readFileSync(url, 'utf8').replaceAll('import.meta.env', 'testEnv')
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    runInNewContext(code, { module, exports: module.exports, console, URL, File, TextEncoder, AbortController, crypto: globalThis.crypto,
        setTimeout, clearTimeout, testEnv: { VITE_CLOUDINARY_CLOUD_NAME: 'demo' }, require(spec) {
            if (spec === 'react' && url.pathname.endsWith('/useImageDrafts.ts')) return reactHooks
            if (spec.endsWith('.css')) return {}
            if (!spec.startsWith('.')) return require(spec)
            for (const suffix of ['.ts', '.tsx', '/index.ts']) {
                const candidate = new URL(spec + suffix, url)
                if (existsSync(fileURLToPath(candidate))) return load(candidate)
            }
            throw Error(`Unknown import ${spec} from ${url.pathname}`)
        } })
    return module.exports
}
const get = path => load(new URL(`../src/${path}`, import.meta.url))
const { store } = get('store/index.ts')
const auth = get('store/slices/authSlice.ts')
const rooms = get('store/slices/roomsSlice.ts')
const recent = get('store/slices/conversationsSlice.ts')
const history = get('store/slices/messagesSlice.ts')
const { getImagePermission } = get('features/rooms/roomImagePermission.ts')
const { syncRoomAfterImage } = get('features/rooms/roomSync.ts')
const { useImageDrafts } = get('features/upload/useImageDrafts.ts')
const { createConversationKey } = get('utils/conversationKey.ts')
const room = { kind: 'room', name: 'RoomA' }, person = { kind: 'people', name: 'RoomA' }, other = { kind: 'room', name: 'RoomB' }
const key = createConversationKey(room)
const gen = () => store.getState().auth.sessionGeneration
const entry = () => store.getState().rooms.byKey[key]
const allowed = (target = room) => getImagePermission(store.getState(), target, gen(), null).allowed
const confirm = (target = room) => store.dispatch(rooms.roomConfirmed({ name: target.name, membership: 'member', ownerKnown: true, owner: 'A', membersKnown: true, members: ['B'] }))
const plain = value => JSON.parse(JSON.stringify(value))
const listReply = data => ({ event: 'GET_USER_LIST', status: 'success', data })
const roomReply = (members = ['B'], name = room.name, page = 1) => ({ event: 'GET_ROOM_CHAT_MES', status: 'success', data: { name, page, own: 'A', chatData: [], ...(members === null ? {} : { userList: members }) } })
const failure = event => ({ event, status: 'error', data: 'test failure' })
const take = event => { const index = requests.findIndex(x => x.event === event); assert.ok(index >= 0, `missing ${event}`); return requests.splice(index, 1)[0] }
const tick = () => new Promise(resolve => setImmediate(resolve))
function reset() {
    cleanup?.(); cleanup = undefined; refs = []; cursor = 0; hookState = undefined
    store.dispatch(auth.sessionCleared()); store.dispatch(auth.sessionStarted('B')); store.dispatch(auth.connectionStatusChanged('connected'))
    calls.length = 0; requests = []; upload = async () => ({ status: 'error', error: { kind: 'connection', message: 'HTTP 503' } })
}
function visible(selected = null) { const s = store.getState(); return plain(recent.conversationsForSidebar(s.conversations.items, s.rooms.byKey, selected)) }
function hook() { cursor = 0; return useImageDrafts(gen(), syncRoomAfterImage) }
async function settle(list = [], members = ['B'], name = room.name) { take('GET_USER_LIST').resolve(listReply(list)); take('GET_ROOM_CHAT_MES').resolve(roomReply(members, name)); await tick() }
let passed = 0
async function test(label, fn) { reset(); await fn(); assert.equal(requests.length, 0, 'unresolved mock request'); console.log(`PASS CV63-${String(++passed).padStart(2, '0')} ${label}`) }
await test('Đọc sau gửi ảnh dùng đúng phòng, không gửi lại hoặc JOIN', async () => {
    confirm(); syncRoomAfterImage(room, gen()); assert.deepEqual(calls.map(x => x.event), ['GET_USER_LIST', 'GET_ROOM_CHAT_MES']); assert.equal(calls[1].data.name, room.name); assert.equal(calls[1].data.page, 1)
    await settle([{ name: room.name, type: 1, actionTime: 'server-time' }]); assert.equal(visible()[0].actionTime, 'server-time'); assert.equal(allowed(), true)
})
await test('Ảnh chat riêng trùng tên không gọi đọc phòng', () => { confirm(); syncRoomAfterImage(person, gen(), true); assert.equal(calls.length, 0); assert.equal(allowed(), true) })
await test('Upload HTTP lỗi giữ nháp, làm mới sidebar và phòng đúng đích', async () => {
    confirm(); hook().select(room, new File(['x'], 'test.png', { type: 'image/png' })); await hook().send(room)
    assert.equal(hook().get(room).error, 'HTTP 503'); assert.ok(hook().get(room).file); assert.equal(calls.some(x => x.event === 'WRITE'), false)
    await settle(); assert.equal(allowed(), true)
})
await test('Gửi ảnh thành công chỉ một SEND_CHAT, refresh không tạo tin trùng', async () => {
    confirm(); upload = async () => ({ status: 'success', data: { url: 'https://res.cloudinary.com/demo/image/upload/v1/a.png', publicId: 'a', mimeType: 'image/png', bytes: 1, width: 8, height: 8 } })
    hook().select(room, new File(['x'], 'test.png', { type: 'image/png' })); await hook().send(room)
    assert.equal(calls.filter(x => x.event === 'WRITE').length, 1); assert.equal(hook().get(room).file, undefined)
    await settle(); assert.equal(calls.filter(x => x.event === 'WRITE').length, 1); assert.equal(store.getState().messages[key].outgoing.length, 1)
})
await test('SEND_CHAT lỗi khớp: khóa trong lúc xác minh, thiếu B giữ nguyên userList', async () => {
    confirm(); syncRoomAfterImage(room, gen(), true); assert.equal(allowed(), false); assert.equal(allowed(person), true)
    await settle([], ['Danh']); assert.deepEqual(plain(entry().room.members), ['Danh']); assert.equal(entry().membershipConflict, true); assert.equal(allowed(), false); assert.deepEqual(visible(room), [room])
})
await test('Trang 1 hợp lệ mới mở lại quyền sau SEND_CHAT lỗi; thiếu metadata không mở', async () => {
    confirm(); syncRoomAfterImage(room, gen(), true); await settle([], null); assert.equal(allowed(), false); assert.equal(entry().error.kind, 'parse'); assert.deepEqual(plain(entry().room.members), ['B'])
    const req = store.dispatch(rooms.refreshRoomMembers({ name: room.name, sessionGeneration: gen() })); take('GET_ROOM_CHAT_MES').resolve(roomReply()); await req; assert.equal(allowed(), true); assert.equal(entry().error, null)
})
await test('Lỗi GET_USER_LIST/GET_ROOM_CHAT_MES giữ cache và cảnh báo', async () => {
    confirm(); const first = store.dispatch(recent.refreshConversations(gen())); take('GET_USER_LIST').resolve(listReply([{ name: 'Peer', type: 0 }])); await first
    syncRoomAfterImage(room, gen(), true); take('GET_USER_LIST').resolve(failure('GET_USER_LIST')); take('GET_ROOM_CHAT_MES').resolve(failure('GET_ROOM_CHAT_MES')); await tick()
    assert.ok(store.getState().conversations.error); assert.ok(entry().error); assert.deepEqual(plain(entry().room.members), ['B']); assert.deepEqual(visible(room), [{ kind: 'people', name: 'Peer' }, room]); assert.equal(allowed(), false)
})
await test('Reconnect giữ phòng đã biết, hủy hiệu lực lượt đọc cũ cùng phiên', async () => {
    confirm(); const old = store.dispatch(rooms.refreshRoomMembers({ name: room.name, sessionGeneration: gen() })); const oldRoom = take('GET_ROOM_CHAT_MES')
    const oldList = store.dispatch(recent.refreshConversations(gen())); const oldUsers = take('GET_USER_LIST')
    store.dispatch(auth.sessionReconnected()); assert.equal(allowed(), false); assert.equal(entry().loading, false); assert.deepEqual(visible(room), [room]); assert.equal(store.getState().conversations.loading, false)
    oldRoom.resolve(roomReply()); oldUsers.resolve(listReply([{ name: 'old', type: 0 }])); await Promise.all([old, oldList]); assert.equal(allowed(), false); assert.deepEqual(visible(), [room])
    syncRoomAfterImage(room, gen()); await settle([], ['B']); assert.equal(allowed(), true)
})
await test('Lượt refresh cũ không ghi đè dữ liệu mới của phòng/sidebar', async () => {
    confirm(); syncRoomAfterImage(room, gen()); const oldRoom = take('GET_ROOM_CHAT_MES'), oldUsers = take('GET_USER_LIST')
    syncRoomAfterImage(room, gen()); await settle([{ name: 'new', type: 0 }], ['Danh']); oldRoom.resolve(roomReply()); oldUsers.resolve(listReply([{ name: 'old', type: 0 }])); await tick()
    assert.equal(allowed(), false); assert.deepEqual(plain(entry().room.members), ['Danh']); assert.equal(visible()[0].name, 'new')
})
await test('Lịch sử page 1 cũ hoàn thành muộn không mở quyền; page 2 không mở quyền', async () => {
    confirm(); const arg = { conversation: room, page: 1, sessionGeneration: gen() }; store.dispatch(history.fetchHistoryPage.pending('history-old', arg))
    syncRoomAfterImage(room, gen(), true); await settle([], ['Danh'])
    const meta = page => ({ roomName: room.name, page, messages: [], ownerKnown: true, owner: 'A', membersKnown: true, members: ['B'], membership: 'unknown' })
    store.dispatch(history.fetchHistoryPage.fulfilled({ status: 'success', data: { conversation: room, page: 1, messages: [], room: meta(1) } }, 'history-old', arg))
    const page2 = { ...arg, page: 2 }; store.dispatch(history.fetchHistoryPage.pending('page2', page2)); store.dispatch(history.fetchHistoryPage.fulfilled({ status: 'success', data: { conversation: room, page: 2, messages: [], room: meta(2) } }, 'page2', page2)); assert.equal(allowed(), false); assert.deepEqual(plain(entry().room.members), ['Danh'])
})
await test('OUT thành công giữ left, không refresh do callback ảnh cũ; JOIN lại cập nhật', async () => {
    confirm(); const old = store.dispatch(rooms.refreshRoomMembers({ name: room.name, sessionGeneration: gen() })); const stale = take('GET_ROOM_CHAT_MES')
    store.dispatch(rooms.roomLeft({ name: room.name, sessionGeneration: gen() })); syncRoomAfterImage(room, gen()); assert.equal(requests.length, 0); assert.deepEqual(visible(room), [])
    stale.resolve(roomReply()); await old; assert.equal(allowed(), false); assert.equal(entry().room.membership, 'left')
    confirm(); syncRoomAfterImage(room, gen()); await settle([], ['B']); assert.equal(allowed(), true); assert.deepEqual(visible(), [room]); assert.equal(calls.some(x => x.event === 'JOIN_ROOM'), false)
})
await test('JOIN pending/OUT rejected không được cấp quyền bằng GET_ROOM_CHAT_MES', async () => {
    confirm(); store.dispatch(rooms.roomJoinUnconfirmed({ name: room.name, sessionGeneration: gen() })); syncRoomAfterImage(room, gen()); await settle(); assert.equal(allowed(), false)
    confirm(); store.dispatch(rooms.roomLeaveRejected({ name: room.name, sessionGeneration: gen(), message: 'rejected' })); syncRoomAfterImage(room, gen()); await settle(); assert.equal(allowed(), false)
})
await test('Đổi hội thoại không đổi đích, phòng/người trùng tên không nhân bản', async () => {
    confirm(); confirm(other); syncRoomAfterImage(room, gen()); await settle([{ name: room.name, type: 0 }, { name: room.name, type: 1 }]); assert.equal(calls[1].data.name, room.name); assert.deepEqual(visible(other), [person, room, other])
})
await test('Logout/đổi tài khoản bỏ kết quả cũ; callback cũ không đọc dữ liệu', async () => {
    confirm(); const oldGen = gen(); syncRoomAfterImage(room, oldGen); const oldRoom = take('GET_ROOM_CHAT_MES'), oldUsers = take('GET_USER_LIST'); store.dispatch(auth.sessionCleared()); store.dispatch(auth.sessionStarted('C')); store.dispatch(auth.connectionStatusChanged('connected'))
    syncRoomAfterImage(room, oldGen, true); assert.equal(requests.length, 0); oldRoom.resolve(roomReply()); oldUsers.resolve(listReply([{ name: 'old', type: 0 }])); await tick(); assert.equal(entry(), undefined); assert.deepEqual(visible(), [])
})
await test('Mất mạng trước đồng bộ không phát lệnh ghi/đọc; reconnect vẫn khóa member', () => {
    confirm(); store.dispatch(auth.connectionStatusChanged('disconnected')); syncRoomAfterImage(room, gen()); assert.equal(calls.length, 0); assert.equal(allowed(), false); store.dispatch(auth.sessionReconnected()); assert.equal(allowed(), false)
})
console.log(`CV63: ${passed}/${passed} PASS (MOCK ONLY; no live API or browser UI).`)
