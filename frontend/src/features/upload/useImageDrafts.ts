import { useEffect, useRef, useState } from 'react'
import { store } from '../../store'
import { createSessionUploadTask } from './sessionUploadTask'
import { sendText } from '../../services/chatApi'
import type { ConversationKey, ConversationRef } from '../../types/api'
import type { UploadedImage } from '../../types/media'
import { imageMimeTypes, maxImageBytes } from '../../types/media'
import { createConversationKey } from '../../utils/conversationKey'
import { createMessageId, previewRichMessage } from '../../utils/richMessage'
import { parseImageMessage, preflightImageMessage, serializeImageMessage } from '../../utils/imageMessage'
import { matchesOutgoing } from '../../utils/matchesOutgoing'
import type { OutgoingMessage, TextRun } from '../../types/message'
import { outgoingQueued, outgoingSendFailed } from '../../store/slices/messagesSlice'
import { getLeaveRequest, subscribeLeaveRequests } from '../rooms/leaveRoomRequestState'
import { getImageMembershipPermission, getImagePermission } from '../rooms/roomImagePermission'

interface ImageDraft {
    file?: File
    previewUrl?: string
    clientMessageId?: string
    uploaded?: UploadedImage
    uploadTask?: ReturnType<typeof createSessionUploadTask>
    retrySource?: OutgoingMessage
    retryConfirmed?: boolean
    uploading?: boolean
    notice?: string
    error?: string
    sessionGeneration: number
}

export function canSendImage(conversation: ConversationRef, sessionGeneration: number): boolean {
    return getImagePermission(store.getState(), conversation, sessionGeneration,
        conversation.kind === 'room' ? getLeaveRequest(sessionGeneration, conversation.name) : null).allowed
}

export function useImageDrafts(sessionGeneration: number, onAttemptSettled?: (conversation: ConversationRef, sessionGeneration: number) => void) {
    const entries = useRef<Partial<Record<ConversationKey, ImageDraft>>>({})
    const [drafts, setDrafts] = useState<Partial<Record<ConversationKey, ImageDraft>>>({})

    function save(key: ConversationKey, draft: ImageDraft) {
        entries.current = { ...entries.current, [key]: draft }
        setDrafts(entries.current)
    }

    function remove(conversation: ConversationRef) {
        const key = createConversationKey(conversation)
        const draft = entries.current[key]
        draft?.uploadTask?.dispose()
        if (draft?.previewUrl) URL.revokeObjectURL(draft.previewUrl)
        save(key, { sessionGeneration })
    }

    useEffect(() => () => {
        for (const draft of Object.values(entries.current)) {
            draft?.uploadTask?.dispose()
            if (draft?.previewUrl) URL.revokeObjectURL(draft.previewUrl)
        }
        entries.current = {}
    }, [sessionGeneration])

    function select(conversation: ConversationRef, file: File) {
        if (!canSendImage(conversation, sessionGeneration)) return
        const key = createConversationKey(conversation)
        const previous = entries.current[key]
        let error = ''
        if (!imageMimeTypes.some(mime => mime === file.type)) error = 'Chỉ chọn ảnh JPEG, PNG hoặc WebP.'
        else if (!file.size || file.size > maxImageBytes) error = 'Chọn ảnh lớn hơn 0 và không quá 5 MiB.'
        if (error) {
            save(key, { ...previous, sessionGeneration, error })
            return
        }
        try {
            const clientMessageId = createMessageId()
            const previewUrl = URL.createObjectURL(file)
            remove(conversation)
            save(key, { file, previewUrl, clientMessageId, sessionGeneration })
        } catch {
            save(key, { ...previous, sessionGeneration, error: 'Không mở được ảnh. Hãy chọn lại.' })
        }
    }

    async function send(conversation: ConversationRef, runs: TextRun[] = [], onSent?: () => void) {
        const key = createConversationKey(conversation)
        const draft = entries.current[key]
        if ((!draft?.file && !draft?.uploaded) || draft.uploading || !canSendImage(conversation, sessionGeneration)) return
        const hasText = runs.some(run => run.text.trim())
        const captionRuns = hasText ? runs : []
        if (hasText && !previewRichMessage(captionRuns).valid) {
            save(key, { ...draft, error: 'Nội dung vượt giới hạn hoặc không hợp lệ. Hãy rút ngắn phần chữ trước khi gửi ảnh.' })
            return
        }
        const preflight = preflightImageMessage(draft.clientMessageId ?? '', captionRuns)
        if (preflight.status !== 'success') {
            save(key, { ...draft, error: preflight.error.message })
            return
        }
        const retrySource = draft.retrySource
        if (retrySource) {
            const history = store.getState().messages[key]
            if (history?.messages.some(message => matchesOutgoing(retrySource, message))) {
                remove(conversation)
                save(key, { sessionGeneration, notice: 'Ảnh này đã có bản lưu trong lịch sử, không gửi lại.' })
                return
            }
            if (!draft.retryConfirmed && !window.confirm('Tin ảnh cũ có thể đã được lưu. Gửi lại có thể tạo tin trùng. Bạn vẫn muốn gửi lại cùng ảnh?')) return
        }
        const uploadTask = createSessionUploadTask()
        if (!uploadTask.isCurrent()) {
            uploadTask.dispose()
            return
        }
        const task: ImageDraft = { ...draft, uploadTask, uploading: true, retryConfirmed: false, error: '', notice: '' }
        save(key, task)
        let outgoing: OutgoingMessage | undefined
        let settled = false
        // Nếu mất quyền giữa upload, dừng tác vụ cũ ngay cả khi JOIN thành công
        // trước khi upload trả về. Người dùng phải chủ động bấm gửi lại.
        function stopIfBlocked() {
            if (entries.current[key] !== task || !uploadTask.isCurrent()) return
            const state = store.getState()
            const leaving = conversation.kind === 'room' ? getLeaveRequest(sessionGeneration, conversation.name) : null
            if (getImageMembershipPermission(state, conversation, sessionGeneration, leaving, true).allowed) return
            uploadTask.dispose()
            if (state.auth.sessionGeneration === sessionGeneration && state.auth.authStatus === 'authenticated') {
                save(key, { ...task, uploading: false, error: 'Quyền gửi ảnh đã thay đổi. Ảnh nháp vẫn được giữ; không tự gửi lại.' })
            }
        }
        const unsubscribeStore = store.subscribe(stopIfBlocked)
        const unsubscribeLeave = subscribeLeaveRequests(stopIfBlocked)
        try {
            const result = task.uploaded ? { status: 'success' as const, data: task.uploaded }
                : await uploadTask.start(task.file!, conversation)
            // Bỏ kết quả của ảnh đã bỏ/thay hoặc tài khoản đã đổi; không đổi đích sang chat đang mở.
            if (entries.current[key] !== task || !uploadTask.isCurrent()) return
            settled = true
            if (!result) {
                save(key, { ...task, uploading: false, error: 'Upload đã dừng. Ảnh nháp vẫn được giữ.' })
                return
            }
            if (result.status !== 'success') {
                save(key, { ...task, uploading: false, error: result.error.message })
                return
            }
            task.uploaded = result.data
            if (!canSendImage(conversation, sessionGeneration)) {
                save(key, { ...task, uploading: false, error: 'Chưa thể gửi: kiểm tra kết nối, phiên và quyền hội thoại. Ảnh nháp vẫn được giữ.' })
                return
            }
            const encoded = serializeImageMessage({ version: 1, type: 'image',
                clientMessageId: task.clientMessageId!, image: result.data, runs: captionRuns })
            if (encoded.status !== 'success') {
                save(key, { ...task, uploading: false, error: encoded.error.message })
                return
            }
            const currentUser = store.getState().auth.currentUser
            if (!currentUser) return
            outgoing = { localId: task.clientMessageId!, clientMessageId: task.clientMessageId,
                name: currentUser, kind: conversation.kind, to: conversation.name, mes: encoded.data,
                sentAt: Date.now(), status: 'pending', attempts: (task.retrySource?.attempts ?? 0) + 1 }
            store.dispatch(outgoingQueued({ conversation, message: outgoing }))
            sendText(conversation, encoded.data)
            remove(conversation)
            onSent?.()
        } catch {
            settled = entries.current[key] === task || Boolean(outgoing)
            if (outgoing) store.dispatch(outgoingSendFailed({ conversation, localId: outgoing.localId }))
            if (entries.current[key] === task) save(key, { ...task, uploading: false,
                retrySource: outgoing ?? task.retrySource,
                error: 'Không gửi được ảnh. Ảnh nháp vẫn được giữ; không tự gửi lại.' })
        } finally {
            uploadTask.dispose()
            unsubscribeStore()
            unsubscribeLeave()
            if (settled && store.getState().auth.sessionGeneration === sessionGeneration) onAttemptSettled?.(conversation, sessionGeneration)
        }
    }

    function restore(conversation: ConversationRef, message: OutgoingMessage) {
        const content = parseImageMessage(message.mes)
        const { currentUser } = store.getState().auth
        if (!content || message.name !== currentUser || message.kind !== conversation.kind || message.to !== conversation.name) return
        if (entries.current[createConversationKey(conversation)]?.file || entries.current[createConversationKey(conversation)]?.uploaded) return
        save(createConversationKey(conversation), { sessionGeneration, uploaded: content.image,
            clientMessageId: content.clientMessageId, retrySource: message, retryConfirmed: true })
    }

    return {
        get: (conversation: ConversationRef) => {
            const draft = drafts[createConversationKey(conversation)]
            return draft?.sessionGeneration === sessionGeneration ? draft : undefined
        },
        hasAny: () => Object.values(drafts).some(draft => draft?.sessionGeneration === sessionGeneration && (draft.file || draft.uploaded)),
        cancelUploads: () => {
            for (const [key, draft] of Object.entries(entries.current)) {
                if (!draft?.uploading) continue
                draft.uploadTask?.dispose()
                save(key as ConversationKey, { ...draft, uploading: false, error: 'Đã dừng upload. Ảnh nháp vẫn được giữ.' })
            }
        },
        select, remove, send, restore,
    }
}
