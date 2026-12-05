// @vitest-environment jsdom
import MessageImage from '../src/components/MessageImage'
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useImageDrafts } from '../src/features/upload/useImageDrafts'
import { endSession } from '../src/features/auth/endSession'
import { logout } from '../src/services/authApi'
import { sendText } from '../src/services/chatApi'
import { store } from '../src/store'
import { connectionStatusChanged, sessionCleared, sessionStarted } from '../src/store/slices/authSlice'
import { parseImageMessage } from '../src/utils/imageMessage'

vi.mock('../src/services/authApi', () => ({ logout: vi.fn() }))
vi.mock('../src/services/chatApi', async original => ({
    ...await original<typeof import('../src/services/chatApi')>(),
    sendText: vi.fn(),
}))

const people = { kind: 'people' as const, name: 'minh_an' }
const cloudReply = {
    secure_url: 'https://res.cloudinary.com/demo/image/upload/anh.png',
    public_id: 'anh', resource_type: 'image', format: 'png', bytes: 3, width: 80, height: 60,
}
const reqSpy = vi.fn<typeof fetch>()
let root: Root
let host: HTMLDivElement
let drafts: ReturnType<typeof useImageDrafts>
let generation: number
let file: File

function Probe() {
    const images = useImageDrafts(generation)
    useLayoutEffect(() => { drafts = images })
    return null
}

function waitForFetch() {
    let resolve!: (res: Response) => void
    const promise = new Promise<Response>(done => { resolve = done })
    reqSpy.mockReturnValueOnce(promise)
    return { resolve }
}

beforeEach(async () => {
    vi.resetAllMocks()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('fetch', reqSpy)
    vi.stubEnv('VITE_CLOUDINARY_CLOUD_NAME', 'demo')
    vi.stubEnv('VITE_CLOUDINARY_UPLOAD_PRESET', 'anh_demo')
    vi.stubGlobal('URL', class extends URL {
        static createObjectURL = vi.fn(() => 'blob:anh-thu')
        static revokeObjectURL = vi.fn()
    })
    reqSpy.mockImplementation(async () => Response.json(cloudReply))
    vi.mocked(logout).mockResolvedValue({ status: 'success', data: null })
    store.dispatch(sessionStarted('demo'))
    store.dispatch(connectionStatusChanged('connected'))
    generation = store.getState().auth.sessionGeneration
    file = new File(['abc'], 'anh.png', { type: 'image/png' })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root.render(<Probe />) })
})

afterEach(async () => {
    await act(async () => { root.unmount() })
    host.remove()
    store.dispatch(sessionCleared({}))
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe('ảnh nháp qua Fetch và adapter thật', () => {
    it('chỉ upload khi xác nhận, gửi URL và ID đúng hợp đồng', async () => {
        await act(async () => { drafts.select(people, file) })
        const id = drafts.get(people)?.clientMessageId

        expect(reqSpy).not.toHaveBeenCalled()

        await act(async () => { await drafts.send(people) })
        const [url, options] = reqSpy.mock.calls[0]
        const body = options?.body as FormData
        const [target, mes] = vi.mocked(sendText).mock.calls[0]
        const content = parseImageMessage(mes)

        expect(url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload')
        expect(options).toMatchObject({ method: 'POST', credentials: 'omit' })
        expect(options?.headers).toBeUndefined()
        expect(body.get('file')).toBe(file)
        expect(body.get('upload_preset')).toBe('anh_demo')
        expect(target).toEqual(people)
        expect(content?.clientMessageId).toBe(id)
        expect(content?.image.url).toBe(cloudReply.secure_url)
        expect(drafts.get(people)?.file).toBeUndefined()
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:anh-thu')
    })

    it('HTTP lỗi giữ ảnh và thông báo của Fetch, không tự gửi lại', async () => {
        reqSpy.mockResolvedValueOnce(new Response('', { status: 503 }))
        await act(async () => { drafts.select(people, file) })

        await act(async () => { await drafts.send(people) })

        expect(drafts.get(people)?.file).toBe(file)
        expect(drafts.get(people)?.error).toBe('Máy chủ trả lỗi HTTP (503)')
        expect(drafts.get(people)?.uploading).toBe(false)
        expect(reqSpy).toHaveBeenCalledOnce()
        expect(sendText).not.toHaveBeenCalled()
    })

    it('JSON hỏng hiện đúng lỗi đọc phản hồi và giữ nháp', async () => {
        reqSpy.mockResolvedValueOnce(new Response('{broken', { status: 200 }))
        await act(async () => { drafts.select(people, file) })

        await act(async () => { await drafts.send(people) })

        expect(drafts.get(people)?.error).toBe('Dữ liệu trả về không đọc được dưới dạng JSON')
        expect(drafts.get(people)?.file).toBe(file)
        expect(sendText).not.toHaveBeenCalled()
    })

    it('URL khác cloud bị adapter chặn trước khi gửi tin', async () => {
        reqSpy.mockResolvedValueOnce(Response.json({
            ...cloudReply, secure_url: 'https://res.cloudinary.com/other/image/upload/anh.png',
        }))
        await act(async () => { drafts.select(people, file) })

        await act(async () => { await drafts.send(people) })

        expect(drafts.get(people)?.error).toBe('Cloudinary chưa trả về URL ảnh dùng được')
        expect(drafts.get(people)?.file).toBe(file)
        expect(sendText).not.toHaveBeenCalled()
    })

    it('bỏ ảnh hủy Fetch và không nhận URL trả muộn', async () => {
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal

        await act(async () => { drafts.remove(people) })
        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
        })

        expect(signal?.aborted).toBe(true)
        expect(drafts.get(people)?.file).toBeUndefined()
        expect(sendText).not.toHaveBeenCalled()
        expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
    })

    it('endSession hủy Fetch ngay cả khi không gọi cancelUploads ở ChatLayout', async () => {
        let finishLogout!: (res: Awaited<ReturnType<typeof logout>>) => void
        vi.mocked(logout).mockReturnValue(new Promise(done => { finishLogout = done }))
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        let pending!: Promise<void>
        let signingOut!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal

        // LOGOUT chưa trả lời, Redux vẫn giữ phiên cũ nhưng HTTP phải dừng ngay
        await act(async () => { signingOut = endSession() })

        expect(signal?.aborted).toBe(true)
        expect(store.getState().auth.authStatus).toBe('authenticated')

        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
            finishLogout({ status: 'success', data: null })
            await signingOut
        })

        expect(sendText).not.toHaveBeenCalled()
    })

    it('mất socket vẫn giữ URL, xác nhận lại không upload lần hai', async () => {
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        const id = drafts.get(people)?.clientMessageId
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal

        await act(async () => { store.dispatch(connectionStatusChanged('reconnecting')) })
        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
        })

        expect(signal?.aborted).toBe(false)
        expect(drafts.get(people)?.uploaded?.url).toBe(cloudReply.secure_url)
        expect(sendText).not.toHaveBeenCalled()

        await act(async () => { store.dispatch(connectionStatusChanged('connected')) })
        await act(async () => { await drafts.send(people) })
        const content = parseImageMessage(vi.mocked(sendText).mock.calls[0][1])

        expect(reqSpy).toHaveBeenCalledOnce()
        expect(sendText).toHaveBeenCalledOnce()
        expect(content?.clientMessageId).toBe(id)
    })

    it('đang logout thì URL đã giữ cũng không được gửi từ callback cũ', async () => {
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        await act(async () => { store.dispatch(connectionStatusChanged('reconnecting')) })
        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
        })
        await act(async () => { store.dispatch(connectionStatusChanged('connected')) })
        let finishLogout!: (res: Awaited<ReturnType<typeof logout>>) => void
        vi.mocked(logout).mockReturnValue(new Promise(done => { finishLogout = done }))
        let signingOut!: Promise<void>

        await act(async () => { signingOut = endSession() })
        await act(async () => { await drafts.send(people) })

        expect(reqSpy).toHaveBeenCalledOnce()
        expect(sendText).not.toHaveBeenCalled()
        expect(drafts.get(people)?.uploading).toBe(false)

        await act(async () => {
            finishLogout({ status: 'success', data: null })
            await signingOut
        })
    })

    it('unmount hủy HTTP và thu hồi preview, không gửi ảnh cũ', async () => {
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal

        await act(async () => { root.render(null) })
        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
        })

        expect(signal?.aborted).toBe(true)
        expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
        expect(sendText).not.toHaveBeenCalled()
    })

    it('Fetch không trả lời quá 30 giây thì dừng và cho người dùng thử lại', async () => {
        await act(async () => { drafts.select(people, file) })
        vi.useFakeTimers()
        reqSpy.mockImplementationOnce((_url, options) => new Promise((_done, reject) => {
            options?.signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')))
        }))
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal

        await act(async () => { await vi.advanceTimersByTimeAsync(29_999) })

        expect(signal?.aborted).toBe(false)
        expect(drafts.get(people)?.uploading).toBe(true)

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1)
            await pending
        })

        expect(signal?.aborted).toBe(true)
        expect(drafts.get(people)?.uploading).toBe(false)
        expect(drafts.get(people)?.file).toBe(file)
        expect(drafts.get(people)?.error).toContain('Upload quá 30 giây')
        expect(sendText).not.toHaveBeenCalled()
        expect(reqSpy).toHaveBeenCalledOnce()

        vi.useRealTimers()
        await act(async () => { await drafts.send(people) })

        expect(reqSpy).toHaveBeenCalledTimes(2)
        expect(sendText).toHaveBeenCalledOnce()
    })

    it('timeout bao gồm cả lúc đang chờ đọc JSON của Cloudinary', async () => {
        await act(async () => { drafts.select(people, file) })
        vi.useFakeTimers()
        reqSpy.mockImplementationOnce(async (_url, options) => ({
            ok: true,
            json: () => new Promise((_done, reject) => {
                options?.signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')))
            }),
        } as Response))
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })

        await act(async () => {
            await vi.advanceTimersByTimeAsync(30_000)
            await pending
        })

        expect(drafts.get(people)?.error).toContain('Upload quá 30 giây')
        expect(drafts.get(people)?.uploading).toBe(false)
        expect(sendText).not.toHaveBeenCalled()
    })

    it('mất mạng trong Fetch giữ ảnh và không tự upload lại', async () => {
        reqSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'))
        await act(async () => { drafts.select(people, file) })

        await act(async () => { await drafts.send(people) })

        expect(drafts.get(people)?.error).toBe('Không có phản hồi từ máy chủ')
        expect(drafts.get(people)?.file).toBe(file)
        expect(drafts.get(people)?.uploading).toBe(false)
        expect(reqSpy).toHaveBeenCalledOnce()
        expect(sendText).not.toHaveBeenCalled()
    })

    it('phiên hết hạn giữa upload hủy HTTP và không gửi URL cũ', async () => {
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal

        await act(async () => {
            store.dispatch(sessionCleared({ restoreError: 'Phiên đã hết hạn, vui lòng đăng nhập lại' }))
            root.render(null)
        })
        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
        })

        expect(signal?.aborted).toBe(true)
        expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
        expect(sendText).not.toHaveBeenCalled()
    })

    it('phiên hết hạn sau khi giữ URL vẫn không được dùng URL đó gửi ảnh', async () => {
        const reply = waitForFetch()
        await act(async () => { drafts.select(people, file) })
        let pending!: Promise<void>
        await act(async () => { pending = drafts.send(people) })
        await act(async () => { store.dispatch(connectionStatusChanged('disconnected')) })
        await act(async () => {
            reply.resolve(Response.json(cloudReply))
            await pending
        })
        const sendOldDraft = drafts.send

        await act(async () => { store.dispatch(sessionCleared({})) })
        await act(async () => { await sendOldDraft(people) })

        expect(reqSpy).toHaveBeenCalledOnce()
        expect(sendText).not.toHaveBeenCalled()
    })

    it('upload xong đã dọn timeout, chờ lâu cũng không hủy request thành công', async () => {
        await act(async () => { drafts.select(people, file) })
        vi.useFakeTimers()

        await act(async () => { await drafts.send(people) })
        const signal = reqSpy.mock.calls[0][1]?.signal
        await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })

        expect(signal?.aborted).toBe(false)
        expect(sendText).toHaveBeenCalledOnce()
        expect(vi.getTimerCount()).toBe(0)
    })

    it('URL ảnh không tải được có nút thử lại, không phát lại tin nhắn', async () => {
        await act(async () => {
            root.render(<MessageImage image={{
                url: cloudReply.secure_url, publicId: 'anh', mimeType: 'image/png', bytes: 3, width: 80, height: 60,
            }} />)
        })
        const image = host.querySelector('img')!

        await act(async () => { image.dispatchEvent(new Event('error')) })

        expect(host.textContent).toContain('Không tải được ảnh')
        expect(host.querySelector('a')?.getAttribute('href')).toBe(cloudReply.secure_url)

        const retry = host.querySelector('button')!
        await act(async () => { retry.click() })
        const newImage = host.querySelector('img')!
        await act(async () => { newImage.dispatchEvent(new Event('load')) })

        expect(newImage).not.toBe(image)
        expect(host.textContent).not.toContain('Không tải được ảnh')
        expect(reqSpy).not.toHaveBeenCalled()
        expect(sendText).not.toHaveBeenCalled()
    })

})
