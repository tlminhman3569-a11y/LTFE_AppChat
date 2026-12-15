import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
const require = createRequire(import.meta.url)
const toolkit = require('@reduxjs/toolkit')
const base = new URL('../src/', import.meta.url)
function load(path, deps = {}) {
    const source = readFileSync(new URL(path, base), 'utf8').replaceAll('import.meta.env', 'testEnv')
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    const module = { exports: {} }
    runInNewContext(js, { module, exports: module.exports, console, URL, File, AbortController, TextEncoder, Date,
        testEnv: { VITE_CLOUDINARY_CLOUD_NAME: 'demo' }, require: name => {
            assert.ok(Object.hasOwn(deps, name), `Unexpected dependency: ${name}`)
            return deps[name]
        } })
    return module.exports
}
const auth = load('store/slices/authSlice.ts', { '@reduxjs/toolkit': toolkit })
const keys = load('utils/conversationKey.ts')
const messageActions = {
    fetchHistoryPage: toolkit.createAsyncThunk('messages/fetchHistoryPage', async () => {}),
    outgoingQueued: toolkit.createAction('messages/outgoingQueued'),
    outgoingSendFailed: toolkit.createAction('messages/outgoingSendFailed'),
}
const { fetchHistoryPage } = messageActions
const rooms = load('store/slices/roomsSlice.ts', { '@reduxjs/toolkit': toolkit, '../../services/roomsApi': { loadRoom: async () => ({ status: 'error' }) }, '../../utils/conversationKey': keys, './authSlice': auth, './messagesSlice': { fetchHistoryPage } })
const leave = load('features/rooms/leaveRoomRequestState.ts')
const join = load('features/rooms/roomRequestState.ts')
const permission = load('features/rooms/roomImagePermission.ts', { '../../utils/conversationKey': keys })
const media = load('types/media.ts', { './message': { maxMessageBytes: 1900 } })
const encoding = load('utils/imageMessage.ts', { '../types/media': media, './imageUrl': load('utils/imageUrl.ts') })
const room = { kind: 'room', name: 'Lop_A' }, people = { kind: 'people', name: 'Lop_A' }, other = { kind: 'room', name: 'Lop_B' }
const file = new File(['image'], 'anh.png', { type: 'image/png' })
const image = { url: 'https://res.cloudinary.com/demo/image/upload/v1/anh.png', publicId: 'anh', mimeType: 'image/png', bytes: 5, width: 8, height: 8 }
const success = { status: 'success', data: image }
const roomData = (conversation, membership = 'member') => ({ name: conversation.name, membership, ownerKnown: false, membersKnown: false })
let store, state, ref, cleanup, hook, sendCalls, uploadCalls, upload, id = 0
const fakeReact = { useRef: initial => ref ??= { current: initial }, useState: initial => [state ??= initial, value => { state = value }], useEffect: effect => { cleanup ??= effect() } }
const uploadAdapter = { uploadImage: (f, signal) => { uploadCalls.push({ f, signal }); return upload() } }
const uploadTasks = load('features/upload/uploadTask.ts', { '../../services/uploadApi': uploadAdapter })
const sessionUploads = load('features/upload/sessionUploadTask.ts', {
    '../../store': { store: { getState: () => store.getState(), subscribe: cb => store.subscribe(cb) } },
    './uploadTask': uploadTasks,
})
const rich = load('utils/richMessage.ts', { '../types/message': { maxMessageBytes: 1900 } })
const matches = load('utils/matchesOutgoing.ts', { './richMessage': rich, './imageMessage': encoding })
const hookModule = load('features/upload/useImageDrafts.ts', { react: fakeReact, '../../store': { store: { getState: () => store.getState(), subscribe: cb => store.subscribe(cb), dispatch: action => store.dispatch(action) } }, './sessionUploadTask': sessionUploads, '../../services/chatApi': { sendText: (conversation, mes) => sendCalls.push({ conversation, mes }) }, '../../types/media': media, '../../utils/conversationKey': keys, '../../utils/richMessage': { createMessageId: () => (++id).toString(16).padStart(32, '0') }, '../../utils/imageMessage': encoding, '../rooms/leaveRoomRequestState': leave, '../rooms/roomImagePermission': permission, '../../utils/matchesOutgoing': matches, '../../store/slices/messagesSlice': messageActions })
const gen = () => store.getState().auth.sessionGeneration
const confirm = (conversation = room, membership = 'member') => store.dispatch(rooms.roomConfirmed(roomData(conversation, membership)))
const block = (conversation = room) => store.dispatch(rooms.roomJoinUnconfirmed({ name: conversation.name, sessionGeneration: gen() }))
const left = () => store.dispatch(rooms.roomLeft({ name: room.name, sessionGeneration: gen() }))
const leaveStatus = status => leave.updateLeaveRequest(gen(), room.name, { status, message: status })
const allowed = (conversation = room) => hookModule.canSendImage(conversation, gen())
const draft = (conversation = room) => hook().get(conversation)
let readId = 0
function applyMetadata(data) {
    const arg = { conversation: room, page: 1, sessionGeneration: gen() }
    const id = `probe-${++readId}`
    store.dispatch(fetchHistoryPage.pending(id, arg))
    store.dispatch(fetchHistoryPage.fulfilled({ status: 'success', data: { room: data } }, id, arg))
}
const metadata = (members = ['A']) => applyMetadata({ roomName: room.name, page: 1, messages: [], ownerKnown: false, membersKnown: true, members, membership: 'member' })
function reset() {
    cleanup?.(); leave.clearLeaveRequests(); join.clearRoomRequests()
    store = toolkit.configureStore({ reducer: { auth: auth.default, rooms: rooms.default, messages: (state = {}, action) => {
                if (messageActions.outgoingQueued.match(action)) {
                    const { conversation, message } = action.payload
                    const key = keys.createConversationKey(conversation)
                    return { ...state, [key]: { messages: [], outgoing: [message] } }
                }
                return state
            } } })
    store.dispatch(auth.sessionStarted('A')); store.dispatch(auth.connectionStatusChanged('connected'))
    state = undefined; ref = undefined; cleanup = undefined; sendCalls = []; uploadCalls = []; upload = async () => success
    hook = () => hookModule.useImageDrafts(gen())
}
let passed = 0, failed = 0, index = 0
async function test(label, fn) {
    reset(); index++
    try { await fn(); passed++; console.log(`PASS CV62-${String(index).padStart(2, '0')} ${label}`) }
    catch (error) { failed++; console.error(`FAIL CV62-${String(index).padStart(2, '0')} ${label}: ${error.stack}`) }
    finally { cleanup?.(); cleanup = undefined }
}
await test('owner và member có quyền; unknown/left/không có room bị khóa', () => {
    assert.equal(allowed(), false); confirm(room, 'unknown'); assert.equal(allowed(), false)
    for (const role of ['owner', 'member']) { confirm(room, role); assert.equal(allowed(), true) }
    left(); assert.equal(allowed(), false)
})
await test('phòng và chat riêng trùng tên tách quyền', () => { block(); assert.equal(allowed(), false); assert.equal(allowed(people), true) })
await test('JOIN pending khóa cả phòng có membership cũ', async () => {
    confirm(); let finish; const result = join.sendRoomRequest('join', room.name, gen(), gen, () => new Promise(r => { finish = r }), update => { if (update.status !== 'success') block() })
    assert.equal(allowed(), false); finish({ status: 'success', data: roomData(room) }); await result
    assert.equal(allowed(), false); confirm(); assert.equal(allowed(), true)
})
await test('JOIN unknown và metadata cũ không cấp quyền', async () => {
    confirm(); await join.sendRoomRequest('join', room.name, gen(), gen, async () => ({ status: 'unknown', error: { kind: 'timeout', message: 'timeout' } }), () => block()); metadata(); assert.equal(allowed(), false)
})
await test('JOIN success sai tên không cấp quyền', async () => {
    confirm(); const result = await join.sendRoomRequest('join', room.name, gen(), gen, async () => ({ status: 'success', data: roomData(other) }), () => block()); assert.equal(result.status, 'unknown'); assert.equal(allowed(), false)
})
await test('JOIN lỗi nghiệp vụ không cấp quyền; success đúng phòng mới mở', () => { confirm(); block(); metadata(); confirm(other); assert.equal(allowed(), false); confirm(); assert.equal(allowed(), true) })
await test('OUT pending, unknown và success đều khóa', () => { confirm(); for (const status of ['pending','unknown','success']) { leaveStatus(status); assert.equal(allowed(), false) } })
await test('OUT bị từ chối vẫn khóa khi metadata liệt kê user', () => { confirm(); store.dispatch(rooms.roomLeaveRejected({ name: room.name, sessionGeneration: gen(), message: 'rejected' })); metadata(); assert.equal(allowed(), false) })
await test('OUT unknown vẫn khóa ngay cả metadata owner/member', () => { confirm(); store.dispatch(rooms.roomLeaveUncertain({ name: room.name, sessionGeneration: gen() })); metadata(); assert.equal(allowed(), false) })
const jsx = (type, props) => ({ type, props })
const jsxRuntime = { jsx, jsxs: jsx, Fragment: 'fragment' }
function findNodes(tree) {
    const nodes = []
    function visit(node) { if (Array.isArray(node)) node.forEach(visit); else if (node?.props) { nodes.push(node); visit(node.props.children) } }
    visit(tree); return nodes
}
const leaveComponent = load('features/rooms/LeaveRoom.tsx', {
    react: { useSyncExternalStore: (_, get) => get() }, 'react/jsx-runtime': jsxRuntime,
    '../../store/hooks': { useAppSelector: selector => selector(store.getState()) },
    '../../store': { store: { getState: () => store.getState() } },
    './leaveRoomRequestState': leave, './roomRequestState': join, './room-mobile.css': {},
}).default
await test('RoomMembersPanel cảnh báo ảnh nháp; bấm Hủy thật trong component không OUT, giữ file và ID', () => {
    confirm(); hook().select(room, file); const before = draft(); let closed = false, out = 0, removed = 0
    const Panel = load('features/rooms/RoomMembersPanel.tsx', {
        react: { useEffect: () => {}, useId: () => 'members-test', useRef: () => ({ current: null }), useSyncExternalStore: () => true, useState: () => [true, value => { if (!value) closed = true }] }, 'react/jsx-runtime': jsxRuntime,
        '../../store/hooks': { useAppDispatch: () => store.dispatch, useAppSelector: selector => selector({ ...store.getState(), messages: {} }) },
        '../../store/slices/roomsSlice': rooms, '../../services/roomsApi': { leaveRoom: async () => { out++ } },
        './LeaveRoom': { default: leaveComponent }, '../../utils/conversationKey': keys, './MemberList': { default: 'MemberList' }, './room-mobile.css': {},
    }).default
    const panel = Panel({ conversation: room, currentUser: 'A', sessionGeneration: gen(), canLoad: true, draft: '', hasImageDraft: true, onLeaveConfirmed: () => { removed++; hook().remove(room) } })
    const props = findNodes(panel).find(node => node.type === leaveComponent).props
    assert.equal(props.hasDraft, true); assert.equal(props.draftPreview, '[Ảnh nháp]')
    const dialog = leaveComponent(props)
    findNodes(dialog).find(node => node.type === 'button' && node.props.children === 'Hủy').props.onClick()
    assert.equal(closed, true); assert.equal(out, 0); assert.equal(removed, 0); assert.equal(allowed(), true)
    assert.equal(draft().file, before.file); assert.equal(draft().clientMessageId, before.clientMessageId)
})
await test('ảnh nháp bị khóa không upload hoặc SEND_CHAT', async () => { confirm(); hook().select(room,file); block(); await hook().send(room); assert.equal(uploadCalls.length, 0); assert.equal(sendCalls.length, 0); assert.equal(draft().file,file) })
await test('JOIN pending trong upload hủy tác vụ; JOIN success trước response không tự gửi', async () => {
    confirm(); hook().select(room,file); let finish; upload = () => new Promise(r => { finish = r }); const pending = hook().send(room); block(); assert.equal(uploadCalls[0].signal.aborted,true); confirm(); finish(success); await pending; assert.equal(sendCalls.length,0); assert.equal(draft().file,file); assert.equal(draft().uploading,false)
    upload = async () => success; await hook().send(room); assert.equal(sendCalls.length,1); assert.equal(encoding.parseImageMessage(sendCalls[0].mes).type,'image')
})
await test('OUT pending trong upload hủy; unknown giữ nháp, không tự gửi', async () => { confirm(); hook().select(room,file); let finish; upload = () => new Promise(r => { finish = r }); const pending = hook().send(room); leaveStatus('pending'); leaveStatus('unknown'); finish(success); await pending; assert.equal(uploadCalls[0].signal.aborted,true); assert.equal(sendCalls.length,0); assert.equal(draft().file,file) })
await test('OUT success chỉ xóa nháp phòng đó bằng callback; JOIN lại không tự gửi', async () => { confirm(); hook().select(room,file); hook().select(people,file); leaveStatus('pending'); leaveStatus('success'); left(); hook().remove(room); assert.equal(draft()?.file,undefined); assert.equal(draft(people).file,file); leave.resetLeaveAfterJoin(gen(),room.name); confirm(); assert.equal(allowed(),true); await hook().send(room); assert.equal(sendCalls.length,0) })
await test('đổi hội thoại không làm đổi đích; phòng khác không khóa ảnh đang upload', async () => { confirm(); hook().select(room,file); let finish; upload = () => new Promise(r => { finish=r }); const pending=hook().send(room); block(other); hook().select(people,file); finish(success); await pending; assert.equal(sendCalls.length,1); assert.equal(sendCalls[0].conversation,room); assert.equal(draft(people).file,file) })
await test('mất mạng khi HTTP đang chạy: không abort, giữ URL nếu xong offline, retry không upload lại', async () => {
    for (const conversation of [room, people]) {
        confirm(); hook().select(conversation,file); const id = draft(conversation).clientMessageId
        let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(conversation); const call=uploadCalls.at(-1)
        const sentBefore=sendCalls.length; const uploadedBefore=uploadCalls.length
        store.dispatch(auth.connectionStatusChanged('disconnected')); assert.equal(allowed(conversation),false); assert.equal(call.signal.aborted,false)
        finish(success); await pending; assert.equal(sendCalls.length,sentBefore); assert.equal(draft(conversation).file,file); assert.equal(draft(conversation).uploaded,image); assert.doesNotMatch(draft(conversation).error,/Quyền gửi ảnh đã thay đổi/)
        store.dispatch(auth.sessionReconnected()); metadata(); assert.equal(sendCalls.length,sentBefore); assert.equal(allowed(conversation),true)
        await hook().send(conversation); assert.equal(uploadCalls.length,uploadedBefore); assert.equal(sendCalls.length,sentBefore+1); assert.equal(encoding.parseImageMessage(sendCalls.at(-1).mes).clientMessageId,id)
    }
})
await test('đổi phiên khóa callback cũ, bỏ qua action JOIN phiên cũ', async () => { confirm(); const old=gen(); hook().select(room,file); let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(room); store.dispatch(auth.sessionStarted('B')); assert.equal(uploadCalls[0].signal.aborted,true); store.dispatch(rooms.roomJoinUnconfirmed({name:room.name,sessionGeneration:old})); finish(success); await pending; assert.equal(sendCalls.length,0); assert.equal(hookModule.canSendImage(people,old),false); assert.equal(store.getState().rooms.byKey[keys.createConversationKey(room)],undefined) })
await test('UI ImagePicker khóa cả chọn và gửi nhưng vẫn có nút bỏ ảnh', () => {
    const Picker=load('features/upload/ImagePicker.tsx', {'react/jsx-runtime':jsxRuntime}).default
    const tree=Picker({file,previewUrl:'blob:test',canSend:false,blockedReason:'JOIN pending',onSelect(){},onRemove(){},onSend(){}})
    const nodes=findNodes(tree)
    assert.equal(nodes.find(n=>n.type==='input').props.disabled,true); assert.equal(nodes.find(n=>n.type==='button'&&n.props.children==='Gửi ảnh').props.disabled,true); assert.equal(nodes.find(n=>n.type==='button'&&n.props.children==='Bỏ ảnh').props.disabled,undefined)
})

await test('reconnect cùng phiên trước khi upload xong: không abort, gửi đúng một lần khi quyền hợp lệ', async () => {
    for (const conversation of [room, people]) {
        confirm(); hook().select(conversation,file); let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(conversation); const call=uploadCalls.at(-1); const sentBefore=sendCalls.length
        store.dispatch(auth.connectionStatusChanged('reconnecting')); assert.equal(call.signal.aborted,false)
        store.dispatch(auth.sessionReconnected()); assert.equal(call.signal.aborted,false)
        if(conversation.kind==='room') { assert.equal(allowed(),false); metadata() }
        assert.equal(allowed(conversation),true); assert.equal(call.signal.aborted,false); finish(success); await pending; assert.equal(sendCalls.length,sentBefore+1)
    }
})
await test('HTTP xong khi phòng đang xác minh: giữ URL và không tự gửi khi metadata về', async () => {
    confirm(); hook().select(room,file); let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(room)
    store.dispatch(auth.sessionReconnected()); assert.equal(uploadCalls[0].signal.aborted,false); assert.equal(allowed(),false)
    finish(success); await pending; assert.equal(draft().uploaded,image); assert.equal(sendCalls.length,0)
    metadata(); assert.equal(sendCalls.length,0); await hook().send(room); assert.equal(uploadCalls.length,1); assert.equal(sendCalls.length,1)
})
await test('metadata mới xác nhận không còn thành viên: abort ngay, không gửi response trễ', async () => {
    confirm(); hook().select(room,file); let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(room)
    store.dispatch(auth.sessionReconnected()); assert.equal(uploadCalls[0].signal.aborted,false); metadata(['B']); assert.equal(uploadCalls[0].signal.aborted,true)
    finish(success); await pending; assert.equal(sendCalls.length,0); assert.equal(draft().file,file)
})
await test('metadata chỉ có owner không tái cấp quyền từ danh sách thành viên cũ sau reconnect', () => {
    confirm(); metadata(); store.dispatch(auth.sessionReconnected())
    applyMetadata({roomName:room.name,page:1,messages:[],ownerKnown:true,owner:'B',membersKnown:false,membership:'unknown'})
    assert.equal(allowed(),false); metadata(); assert.equal(allowed(),true)
})
await test('OUT bị từ chối hoặc LEFT khi upload: abort, không gửi lại sau khi JOIN thành công', async () => {
    for (const lose of [() => store.dispatch(rooms.roomLeaveRejected({name:room.name,sessionGeneration:gen(),message:'rejected'})), left]) {
        confirm(); hook().select(room,file); let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(room); lose(); assert.equal(uploadCalls.at(-1).signal.aborted,true); confirm(); finish(success); await pending; assert.equal(sendCalls.length,0); assert.equal(draft().file,file)
    }
})
await test('JoinRoom: chặn JOIN lặp khi member/owner hợp lệ, không khóa quyền hoặc abort upload; cho phép JOIN phục hồi sau OUT lỗi', async () => {
    const JoinRoom=load('features/rooms/JoinRoom.tsx', {
        react:{useEffect:fn=>fn(),useRef:initial=>({current:initial}),useState:initial=>[initial,()=>{}],useSyncExternalStore:(_,get)=>get()}, 'react/jsx-runtime':jsxRuntime,
        './roomMockServices':{}, './roomRequestState':join, './leaveRoomRequestState':leave, './roomImagePermission':permission, './room-mobile.css':{},
        '../../store/hooks':{useAppSelector:selector=>selector(store.getState())}, '../../store':{store},
    }).default
    let calls=0, updates=0
    const submit=()=>findNodes(JoinRoom({initialName:room.name,onClose(){},joinRoom:async()=>{calls++;return {status:'success',data:roomData(room)}},onRequestChange:update=>{updates++;if(update.status!=='success')block()},onJoined:()=>confirm()})).find(n=>n.type==='form').props.onSubmit({preventDefault(){}})
    for (const membership of ['member','owner']) { confirm(room,membership); await submit(); assert.equal(calls,0); assert.equal(updates,0); assert.equal(allowed(),true) }
    confirm(); hook().select(room,file); let finish; upload=()=>new Promise(r=>{finish=r}); const pending=hook().send(room); await submit(); assert.equal(uploadCalls[0].signal.aborted,false); assert.equal(calls,0); finish(success); await pending; assert.equal(sendCalls.length,1)
    store.dispatch(auth.sessionReconnected()); await submit(); assert.equal(calls,0); assert.equal(allowed(),false); metadata(); assert.equal(allowed(),true)
    store.dispatch(rooms.roomLeaveRejected({name:room.name,sessionGeneration:gen(),message:'rejected'})); await submit(); assert.equal(calls,1); assert.equal(allowed(),true)
})

console.log(`CV62: ${passed}/${index} PASS; ${failed} FAIL. Mock only; no live API/UI.`)
if (failed) process.exitCode = 1
