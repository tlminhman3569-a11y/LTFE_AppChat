// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { Provider } from 'react-redux'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { store } from '../src/store'
import { useAppSelector } from '../src/store/hooks'
import { useImageDrafts } from '../src/features/upload/useImageDrafts'
import { uploadImage } from '../src/services/uploadApi'
import { socketClient } from '../src/services/socketClient'
import { sessionStarted, sessionCleared, connectionStatusChanged, sessionReconnected } from '../src/store/slices/authSlice'
import { outgoingExpired, reconcileOutgoing, fetchHistoryPage } from '../src/store/slices/messagesSlice'
import { createConversationKey } from '../src/utils/conversationKey'
import { parseImageMessage } from '../src/utils/imageMessage'
import { previewRichMessage } from '../src/utils/richMessage'
import type { UploadResult } from '../src/types/media'

vi.mock('../src/services/uploadApi', () => ({ uploadImage: vi.fn() }))
const conversation = { kind: 'people', name: 'peer' } as const
const other = { kind: 'people', name: 'other' } as const
const key = createConversationKey(conversation)
const file = new File(['photo'], 'photo.png', { type: 'image/png' })
const result: UploadResult = { status: 'success', data: { url: 'https://res.cloudinary.com/demo/image/upload/test.png',
    publicId: 'test', mimeType: 'image/png', width: 20, height: 20, bytes: 5 } }
let api: ReturnType<typeof useImageDrafts>
let root: Root
let host: HTMLDivElement

function Probe() {
    const generation = useAppSelector(state => state.auth.sessionGeneration)
    const images = useImageDrafts(generation)
    useLayoutEffect(() => { api = images })
    return <p>{images.get(conversation)?.error}</p>
}

const pending = () => store.getState().messages[key]?.outgoing ?? []
const generation = () => store.getState().auth.sessionGeneration
const upload = vi.mocked(uploadImage)

beforeEach(async () => {
    vi.stubEnv('VITE_CLOUDINARY_CLOUD_NAME', 'demo')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.spyOn(socketClient, 'send').mockImplementation(() => {})
    upload.mockReset().mockResolvedValue(result)
    store.dispatch(sessionCleared({})); store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    await act(async () => { root.render(<Provider store={store}><Probe /></Provider>) })
})
afterEach(async () => {
    await act(async () => { root.unmount() }); host.remove()
    vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals()
})

async function select() { await act(async () => { api.select(conversation, file) }) }
async function send() { await act(async () => { await api.send(conversation) }) }

it('upload → chờ → chưa xác nhận → bản lưu; tải lại không trùng và không gửi lại', async () => {
    await select(); await send()
    expect(pending()).toHaveLength(1)
    const original = pending()[0]
    expect(original.status).toBe('pending')
    expect(parseImageMessage(original.mes)?.clientMessageId).toBe(original.clientMessageId)
    expect(api.get(conversation)?.file).toBeUndefined()
    await act(async () => { store.dispatch(outgoingExpired(Date.now())); store.dispatch(sessionReconnected()) })
    expect(pending()[0].status).toBe('unconfirmed')
    const raw = { ...original, type: 0, id: 61 }
    vi.spyOn(socketClient, 'request').mockResolvedValue({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [raw] })
    await act(async () => { await store.dispatch(reconcileOutgoing({ conversation, sessionGeneration: generation() })) })
    expect(pending()).toHaveLength(0)
    await act(async () => { await store.dispatch(fetchHistoryPage({ conversation, page: 1, sessionGeneration: generation() })) })
    expect(store.getState().messages[key]?.messages).toHaveLength(1)
    expect(store.getState().messages[key]?.messages[0].deliveryStatus).toBe('saved')
    expect(socketClient.send).toHaveBeenCalledTimes(1)
})

it('upload lỗi giữ ảnh nháp; nối lại không tự upload hoặc tạo tin chờ', async () => {
    upload.mockResolvedValue({ status: 'error', error: { kind: 'network', message: 'Lỗi upload' } })
    await select(); await send()
    expect(api.get(conversation)?.file).toBe(file)
    expect(api.get(conversation)?.error).toBe('Lỗi upload')
    await act(async () => { store.dispatch(sessionReconnected()) })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(pending()).toHaveLength(0)
    expect(socketClient.send).not.toHaveBeenCalled()
})

it('chữ vượt giới hạn thì không bắt đầu upload ảnh', async () => {
    await select()
    const caption = [{ text: '😊'.repeat(200), bold: false, italic: false, size: 16 as const }]

    await act(async () => { await api.send(conversation, caption) })

    expect(upload).not.toHaveBeenCalled()
    expect(api.get(conversation)?.file).toBe(file)
    expect(api.get(conversation)?.error).toContain('Hãy rút ngắn')
})

it('caption hợp lệ với tin chữ nhưng vượt giới hạn gói tin ảnh thì không upload', async () => {
    await select()
    const caption = [{ text: 'a'.repeat(999), bold: false, italic: false, size: 16 as const }]
    expect(previewRichMessage(caption).valid).toBe(true)

    await act(async () => { await api.send(conversation, caption) })

    expect(upload).not.toHaveBeenCalled()
    expect(api.get(conversation)?.file).toBe(file)
    expect(api.get(conversation)?.error).toContain('1.900 byte')
})

it('bản nháp chỉ có khoảng trắng được xử lý như gửi ảnh không kèm caption', async () => {
    await select()
    const whitespace = [{ text: ' \n '.repeat(300), bold: false, italic: false, size: 16 as const }]

    await act(async () => { await api.send(conversation, whitespace) })

    expect(upload).toHaveBeenCalledOnce()
    expect(parseImageMessage(pending()[0].mes)?.runs).toBeUndefined()
})

it('lỗi socket giữ ảnh đã upload; hủy cảnh báo không gửi, đồng ý giữ mã và không upload lại', async () => {
    vi.mocked(socketClient.send).mockImplementationOnce(() => { throw new Error('closed') })
    await select(); await send()
    const original = pending()[0]
    expect(original.status).toBe('failed')
    expect(api.get(conversation)?.file).toBe(file)
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await send()
    expect(socketClient.send).toHaveBeenCalledTimes(1)
    await send()
    expect(pending()).toHaveLength(1)
    expect(pending()[0]).toMatchObject({ clientMessageId: original.clientMessageId, attempts: 2, status: 'pending' })
    expect(socketClient.send).toHaveBeenCalledTimes(2)
    expect(upload).toHaveBeenCalledTimes(1)
})

it('khôi phục ảnh chưa xác nhận dùng lại URL và mã gốc, không cần file hoặc upload mới', async () => {
    await select(); await send()
    await act(async () => { store.dispatch(outgoingExpired(Date.now())) })
    const original = pending()[0]
    await act(async () => { api.restore(conversation, original) })
    expect(api.get(conversation)?.uploaded).toEqual(result.status === 'success' ? result.data : undefined)
    await send()
    expect(pending()).toHaveLength(1)
    expect(pending()[0].clientMessageId).toBe(original.clientMessageId)
    expect(upload).toHaveBeenCalledTimes(1)
})

it('ảnh đã được đối chiếu trong lúc nằm ở composer thì không gửi lại', async () => {
    await select(); await send()
    const original = pending()[0]
    await act(async () => { api.restore(conversation, original) })
    vi.spyOn(socketClient, 'request').mockResolvedValue({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [{ ...original, type: 0, id: 62 }] })
    await act(async () => { await store.dispatch(reconcileOutgoing({ conversation, sessionGeneration: generation() })) })
    await send()
    expect(socketClient.send).toHaveBeenCalledTimes(1)
    expect(api.get(conversation)?.uploaded).toBeUndefined()
    expect(api.get(conversation)?.notice).toContain('đã có bản lưu')
})

it('đổi hội thoại trong lúc upload không chuyển tin chờ hoặc xóa ảnh nháp của đích khác', async () => {
    let finish!: (value: UploadResult) => void
    upload.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    await select()
    let sending!: Promise<void>
    await act(async () => { sending = api.send(conversation) })
    await act(async () => { api.select(other, file) })
    await act(async () => { finish(result); await sending })
    expect(pending()).toHaveLength(1)
    expect(pending()[0].to).toBe('peer')
    expect(store.getState().messages[createConversationKey(other)]?.outgoing).toBeUndefined()
    expect(api.get(other)?.file).toBe(file)
})

it('đổi tài khoản hủy upload và bỏ kết quả cũ trước bước tạo tin chờ', async () => {
    let finish!: (value: UploadResult) => void
    upload.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    await select()
    let sending!: Promise<void>
    await act(async () => { sending = api.send(conversation) })
    await act(async () => { store.dispatch(sessionCleared({})); store.dispatch(sessionStarted('other')) })
    await act(async () => { finish(result); await sending })
    expect(pending()).toHaveLength(0)
    expect(api.get(conversation)).toBeUndefined()
    expect(socketClient.send).not.toHaveBeenCalled()
})
