import { isValidElement } from 'react'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import MessageImage from '../src/components/MessageImage'
import MessageBubble from '../src/components/MessageBubble'
import { parseImageMessage, serializeImageMessage } from '../src/utils/imageMessage'
import { serializeRichMessage } from '../src/utils/richMessage'
import { loadHistory } from '../src/services/chatApi'
import { loadRoom } from '../src/services/roomsApi'
import { socketClient } from '../src/services/socketClient'
import { store } from '../src/store'
import { sessionStarted, sessionCleared, connectionStatusChanged } from '../src/store/slices/authSlice'
import { fetchHistoryPage, outgoingQueued, reconcileOutgoing } from '../src/store/slices/messagesSlice'
import { matchesOutgoing } from '../src/utils/matchesOutgoing'
import type { OutgoingMessage } from '../src/types/message'
import { createConversationKey } from '../src/utils/conversationKey'
import type { ImageMessageContent } from '../src/types/media'

const hooks = vi.hoisted(() => ({ status: 'loading', attempt: 0 }))
vi.mock('react', async original => ({
    ...await original<typeof import('react')>(),
    // Chỉ kiểm tra callback của MessageImage; không mô phỏng tải ảnh của trình duyệt.
    useState: (initial: unknown) => initial === 'loading'
        ? [hooks.status, (next: string) => { hooks.status = next }]
        : [hooks.attempt, (next: number) => { hooks.attempt = next }],
}))
vi.mock('../src/services/roomsApi', () => ({ loadRoom: vi.fn() }))

const people = { kind: 'people', name: 'peer' } as const
const room = { kind: 'room', name: 'peer' } as const
const content: ImageMessageContent = { version: 1, type: 'image', clientMessageId: 'b'.repeat(32),
    image: { url: 'https://res.cloudinary.com/demo/image/upload/v1/test.png', publicId: 'test',
        mimeType: 'image/png', bytes: 4000, width: 4000, height: 3000 } }

function encoded(value = content) {
    const result = serializeImageMessage(value)
    if (result.status !== 'success') throw new Error('Không dựng được tin thử')
    return result.data
}

function find(tree: unknown, type: string): ReactElement<Record<string, unknown>> {
    if (Array.isArray(tree)) {
        for (const child of tree) {
            try { return find(child, type) } catch { /* Tìm phần tử cùng cấp. */ }
        }
    } else if (isValidElement<Record<string, unknown>>(tree)) {
        if (tree.type === type) return tree
        return find(tree.props.children, type)
    }
    throw new Error('Không thấy phần tử ' + type)
}

beforeEach(() => {
    vi.stubEnv('VITE_CLOUDINARY_CLOUD_NAME', 'demo')
    hooks.status = 'loading'; hooks.attempt = 0
    store.dispatch(sessionCleared({}))
    store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.mocked(loadRoom).mockReset() })

it('ảnh lớn được giữ trong khung, tải lỗi có thông báo và thử lại đúng URL', () => {
    const tree = MessageImage({ image: content.image })
    const frame = find(tree, 'img')
    expect(frame.props.src).toBe(content.image.url)
    expect(renderToStaticMarkup(tree)).toContain('width:320px;height:240px')
    ;(frame.props.onError as () => void)()
    const failed = MessageImage({ image: content.image })
    expect(renderToStaticMarkup(failed)).toContain('Không tải được ảnh')
    expect(renderToStaticMarkup(failed)).not.toContain('<img')
    ;(find(failed, 'button').props.onClick as () => void)()
    const retried = MessageImage({ image: content.image })
    expect(find(retried, 'img').props.src).toBe(content.image.url)
    expect(find(retried, 'img').key).toBe('1')
    ;(find(retried, 'img').props.onLoad as () => void)()
    expect(renderToStaticMarkup(MessageImage({ image: content.image }))).not.toContain('Đang tải ảnh')
})

it('tin chữ cũ và rich text giữ nguyên; tin ảnh lỗi không tải URL hoặc lộ JSON', () => {
    const base = { kind: 'people' as const, name: 'peer', to: 'current' }
    const bubble = (mes: string) => renderToStaticMarkup(<MessageBubble message={{ ...base, mes }} currentUser="current" />)
    expect(bubble('<script>alert(1)</script>')).toContain('&lt;script&gt;')
    const rich = serializeRichMessage({ version: 1, clientMessageId: 'a'.repeat(32),
        runs: [{ text: 'Chào 😊', bold: true, italic: true, size: 24 }] })
    if (rich.status !== 'success') throw new Error('Thiếu dữ liệu rich text')
    expect(bubble(rich.data)).toContain('Chào 😊')
    expect(bubble(rich.data)).toContain('font-weight:bold')
    for (const mes of ['APPCHAT_IMAGE_V1{', 'APPCHAT_IMAGE_V1' + JSON.stringify({ ...content,
        image: { ...content.image, url: 'https://res.cloudinary.com/other/image/upload/test.png' } })]) {
        expect(bubble(mes)).toContain('Tin ảnh không hợp lệ')
        expect(bubble(mes)).not.toContain('<img')
        expect(bubble(mes)).not.toContain('APPCHAT_IMAGE_V1')
    }
    expect(bubble(encoded())).toContain('Mở ảnh kích thước gốc')
})

it('đọc ảnh qua adapter riêng/phòng dùng chung, giữ ID và metadata', async () => {
    const mes = encoded()
    vi.spyOn(socketClient, 'request').mockResolvedValue({ event: 'GET_PEOPLE_CHAT_MES', status: 'success',
        data: [{ id: 1, type: 0, name: 'peer', to: 'current', mes }] })
    const privateResult = await loadHistory(people, 1, 'current')
    expect(privateResult).toMatchObject({ status: 'success', data: { messages: [{ mes, clientMessageId: content.clientMessageId }] } })
    vi.mocked(loadRoom).mockResolvedValue({ status: 'success', data: { roomName: 'peer', page: 2,
        ownerKnown: false, membersKnown: false, membership: 'unknown',
        messages: [{ id: 2, kind: 'room', name: 'current', to: 'peer', mes }] } })
    expect(await loadHistory(room, 2, 'current')).toMatchObject({ status: 'success', data: {
        messages: [{ mes, clientMessageId: content.clientMessageId, deliveryStatus: 'saved' }] } })
    expect(loadRoom).toHaveBeenCalledExactlyOnceWith('peer', 2)
    expect(parseImageMessage(mes)?.image).toEqual(content.image)
})

it('phân trang tin ảnh/text không trùng ID; phiên mới đọc lại được cùng nội dung', async () => {
    const mes = encoded()
    const request = vi.spyOn(socketClient, 'request')
    const photo = { id: 2, type: 0, name: 'peer', to: 'current', mes }
    const text = { ...photo, id: 1, mes: 'Tin chữ cũ' }
    async function page(number: number) {
        await store.dispatch(fetchHistoryPage({ conversation: people, page: number,
            sessionGeneration: store.getState().auth.sessionGeneration }))
    }
    request.mockResolvedValueOnce({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [photo] })
    request.mockResolvedValueOnce({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [photo, text] })
    request.mockResolvedValueOnce({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [] })
    await page(1); await page(2); await page(3)
    const history = store.getState().messages[createConversationKey(people)]
    expect(history?.messages.map(message => message.id)).toEqual([1, 2])
    expect(history?.hasOlder).toBe(false)
    store.dispatch(sessionCleared({})); store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
    request.mockResolvedValueOnce({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [photo] })
    await page(1)
    expect(parseImageMessage(store.getState().messages[createConversationKey(people)]!.messages[0].mes)).toEqual(content)
})

it.each(['đối chiếu', 'tải trang'])('ảnh chờ khớp bản lưu qua %s chỉ còn một ảnh, tải lại không hiện trùng', async mode => {
    const mes = encoded()
    const pending: OutgoingMessage = { kind: 'people', name: 'current', to: 'peer', mes,
        localId: content.clientMessageId, clientMessageId: content.clientMessageId,
        status: 'pending', sentAt: Date.now() }
    store.dispatch(outgoingQueued({ conversation: people, message: pending }))
    const raw = { id: 60, type: 0, name: 'current', to: 'peer', mes }
    const request = vi.spyOn(socketClient, 'request').mockImplementation(async (_event, params) => ({
        event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: params?.page === 1 ? [raw] : [],
    }))
    const send = vi.spyOn(socketClient, 'send')
    const sessionGeneration = store.getState().auth.sessionGeneration
    if (mode === 'đối chiếu') await store.dispatch(reconcileOutgoing({ conversation: people, sessionGeneration }))
    else await store.dispatch(fetchHistoryPage({ conversation: people, page: 1, sessionGeneration }))
    const key = createConversationKey(people)
    expect(store.getState().messages[key]?.outgoing).toHaveLength(0)
    expect(store.getState().messages[key]?.messages).toMatchObject([{ id: 60, deliveryStatus: 'saved' }])
    const page = mode === 'đối chiếu' ? 1 : 2
    request.mockResolvedValueOnce({ event: 'GET_PEOPLE_CHAT_MES', status: 'success', data: [raw] })
    await store.dispatch(fetchHistoryPage({ conversation: people, page, sessionGeneration }))
    expect(store.getState().messages[key]?.messages).toHaveLength(1)
    expect(store.getState().messages[key]?.outgoing).toHaveLength(0)
    expect(send).not.toHaveBeenCalled()
})

it('không ghép ảnh khác người/đích/loại/mã/nội dung dù có cùng URL', () => {
    const pending = { kind: 'people' as const, name: 'current', to: 'peer', mes: encoded() }
    expect(matchesOutgoing(pending, { ...pending, id: 60 })).toBe(true)
    for (const patch of [{ name: 'someone' }, { to: 'someone' }, { kind: 'room' as const },
        { mes: encoded({ ...content, clientMessageId: 'c'.repeat(32) }) },
        { mes: encoded({ ...content, image: { ...content.image, url: content.image.url.replace('test.png', 'other.png') } }) },
        { mes: encoded({ ...content, image: { ...content.image, width: 100 } }) },
        { mes: 'APPCHAT_IMAGE_V1{' }]) {
        expect(matchesOutgoing(pending, { ...pending, ...patch })).toBe(false)
    }
})
