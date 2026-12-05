import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadHistory } from '../src/services/chatApi'
import { store } from '../src/store'
import { connectionStatusChanged, sessionCleared, sessionReconnected, sessionStarted } from '../src/store/slices/authSlice'
import { fetchHistoryPage, messageReceived } from '../src/store/slices/messagesSlice'
import type { ConversationRef } from '../src/types/api'
import type { Message } from '../src/types/message'
import { createConversationKey } from '../src/utils/conversationKey'
import { serializeRichMessage } from '../src/utils/richMessage'

vi.mock('../src/services/chatApi', () => ({ loadHistory: vi.fn() }))

const people = { kind: 'people', name: 'demo' } as const
const room = { kind: 'room', name: 'demo' } as const
const read = vi.mocked(loadHistory)
type Reply = Awaited<ReturnType<typeof loadHistory>>

function fetchPage(conversation: ConversationRef, page: number) {
    return store.dispatch(fetchHistoryPage({
        conversation, page, sessionGeneration: store.getState().auth.sessionGeneration,
    }))
}

function history(conversation: ConversationRef) {
    return store.getState().messages[createConversationKey(conversation)]
}

function message(id: number): Message {
    return { id, kind: 'people', name: 'demo', to: 'current', mes: 'Tin mẫu', createAt: `2026-11-13 08:00:0${id}` }
}

function success(conversation: ConversationRef, page: number, messages: Message[]): Reply {
    return { status: 'success', data: { conversation, page, messages } }
}

beforeEach(() => {
    store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
})
afterEach(() => read.mockReset())

it('hiển thị cũ đến mới, gộp theo ID, thử lại đúng trang và dừng ở trang rỗng', async () => {
    read.mockResolvedValueOnce(success(people, 1, [message(4), message(3)]))
    await fetchPage(people, 1)
    expect(history(people)?.messages.map(item => item.id)).toEqual([3, 4])

    read.mockResolvedValueOnce({ status: 'error', error: { kind: 'timeout', message: 'Hết thời gian chờ' } })
    await fetchPage(people, 2)
    expect(history(people)).toMatchObject({ nextPage: 2, error: 'Hết thời gian chờ' })
    expect(history(people)?.messages.map(item => item.id)).toEqual([3, 4])

    read.mockResolvedValueOnce(success(people, 2, [message(3), message(2), message(1), message(1)]))
    await fetchPage(people, 2)
    expect(history(people)?.messages.map(item => item.id)).toEqual([1, 2, 3, 4])

    read.mockResolvedValueOnce(success(people, 3, []))
    await fetchPage(people, 3)
    await fetchPage(people, 3)
    expect(history(people)?.hasOlder).toBe(false)
    expect(read).toHaveBeenCalledTimes(4)
})

it('gắn phản hồi trễ vào đúng hội thoại và loại bỏ phản hồi từ phiên cũ', async () => {
    let resolveFirst!: (reply: Reply) => void
    read.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
    const first = fetchPage(people, 1)
    await fetchPage(people, 1)

    const roomMessage = { ...message(2), kind: 'room', to: room.name } as const
    read.mockResolvedValueOnce(success(room, 1, [roomMessage]))
    await fetchPage(room, 1)
    resolveFirst(success(people, 1, [message(1)]))
    await first
    expect(read).toHaveBeenCalledTimes(2)
    expect(history(room)?.messages).toEqual([roomMessage])
    expect(history(people)?.messages).toEqual([message(1)])

    let resolveOld!: (reply: Reply) => void
    read.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    const old = fetchPage(people, 2)
    store.dispatch(sessionCleared({}))
    store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
    read.mockResolvedValueOnce(success(people, 1, [message(4)]))
    await fetchPage(people, 1)
    resolveOld(success(people, 2, [message(2)]))
    await old
    expect(history(people)?.messages).toEqual([message(4)])
})

it('đảo theo thứ tự máy chủ khi tin cùng giây hoặc thiếu thời gian', async () => {
    const sameTime = message(4).createAt
    read.mockResolvedValueOnce(success(people, 1, [
        message(4), { ...message(3), createAt: sameTime }, { ...message(2), createAt: undefined },
    ]))
    await fetchPage(people, 1)
    expect(history(people)?.messages.map(item => item.id)).toEqual([2, 3, 4])
})

it('gộp realtime thiếu ID với bản lưu theo mã tin, giữ tin khác mã và ID khác nhau', async () => {
    const encoded = (id: string, text: string) => {
        const result = serializeRichMessage({ version: 1, clientMessageId: id.repeat(32),
            runs: [{ text, bold: false, italic: false, size: 16 }] })
        if (result.status !== 'success') throw new Error('Không tạo được tin thử')
        return result.data
    }
    const first = { kind: 'people' as const, name: 'demo', to: 'current', mes: encoded('a', 'Ảnh/tin A') }
    const second = { kind: 'people' as const, name: 'demo', to: 'current', mes: encoded('b', 'Tin B') }
    // R2: realtime chưa có ID đến sau khi trang đầu đã tải.
    read.mockResolvedValueOnce(success(people, 1, [{ ...first, id: 1 }]))
    await fetchPage(people, 1)
    store.dispatch(messageReceived({ conversation: people, message: first, viewed: true }))
    expect(history(people)?.messages).toHaveLength(1)
    expect(history(people)?.messages[0].id).toBe(1)

    // R3: tin realtime thiếu ID đã được chèn sau trang 1; trang cũ cập nhật nó với ID.
    store.dispatch(sessionCleared({})); store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
    read.mockResolvedValueOnce(success(people, 1, [message(90)]))
    await fetchPage(people, 1)
    store.dispatch(messageReceived({ conversation: people, message: first, viewed: true }))
    expect(history(people)?.messages).toHaveLength(2)
    read.mockResolvedValueOnce(success(people, 2, [{ ...first, id: 11 }]))
    await fetchPage(people, 2)
    expect(history(people)?.messages).toHaveLength(2)
    expect(history(people)?.messages.map(item => item.id)).toEqual([90, 11])

    // R4: cùng mã nhưng hai ID rõ ràng khác nhau được giữ như hai tin.
    read.mockResolvedValueOnce(success(people, 3, [{ ...first, id: 12 }]))
    await fetchPage(people, 3)
    expect(history(people)?.messages.filter(item => item.mes === first.mes)).toHaveLength(2)

    // R5: khác mã, dù cùng URL/nội dung hiển thị, không bị gộp.
    store.dispatch(messageReceived({ conversation: people, message: second, viewed: true }))
    expect(history(people)?.messages.filter(item => item.mes === second.mes)).toHaveLength(1)
    expect(history(people)?.messages).toHaveLength(4)
})

it('gộp ID realtime khác ID lịch sử theo mã tin, nhưng giữ các bản lưu khác ID', async () => {
    const encoded = serializeRichMessage({ version: 1, clientMessageId: 'd'.repeat(32),
        runs: [{ text: 'Probe khác ID', bold: false, italic: false, size: 16 }] })
    if (encoded.status !== 'success') throw new Error('Không tạo được tin thử')
    const live: Message = { id: 401, kind: 'people', name: 'demo', to: 'current', mes: encoded.data }
    const saved = { ...live, id: 902 }

    // Realtime đến sau khi đã tải trang: dùng bản lịch sử, không thêm bubble thứ hai.
    read.mockResolvedValueOnce(success(people, 1, [saved]))
    await fetchPage(people, 1)
    store.dispatch(messageReceived({ conversation: people, message: live, viewed: true }))
    expect(history(people)?.messages).toHaveLength(1)
    expect(history(people)?.messages[0].id).toBe(902)

    // Realtime đến trước trang có bản lưu: thay đúng bubble realtime bằng bản có ID lịch sử.
    store.dispatch(sessionCleared({})); store.dispatch(sessionStarted('current'))
    store.dispatch(connectionStatusChanged('connected'))
    read.mockResolvedValueOnce(success(people, 1, [message(100)]))
    await fetchPage(people, 1)
    store.dispatch(messageReceived({ conversation: people, message: live, viewed: true }))
    read.mockResolvedValueOnce(success(people, 2, [saved]))
    await fetchPage(people, 2)
    expect(history(people)?.messages).toHaveLength(2)
    expect(history(people)?.messages.map(item => item.id)).toEqual([100, 902])

    // Hai bản ghi lịch sử cùng mã nhưng ID máy chủ khác nhau vẫn là hai tin.
    read.mockResolvedValueOnce(success(people, 3, [{ ...saved, id: 903 }]))
    await fetchPage(people, 3)
    expect(history(people)?.messages.filter(item => item.mes === saved.mes)).toHaveLength(2)
})

it('cho tải lại trang đầu sau reconnect và giữ lịch sử đã có', async () => {
    read.mockResolvedValueOnce(success(room, 1, [{ ...message(2), kind: 'room' }]))
    await fetchPage(room, 1)
    const roomHistory = history(room)

    read.mockResolvedValueOnce({ status: 'error', error: { kind: 'connection', message: 'Mất kết nối' } })
    await fetchPage(people, 1)
    expect(history(people)?.error).toBe('Mất kết nối')

    store.dispatch(sessionReconnected())
    expect(history(people)).toBeUndefined()
    expect(history(room)).toEqual({ ...roomHistory, needsRefresh: true })

    read.mockResolvedValueOnce(success(people, 1, [message(1)]))
    await fetchPage(people, 1)
    expect(history(people)?.messages).toEqual([message(1)])
})
