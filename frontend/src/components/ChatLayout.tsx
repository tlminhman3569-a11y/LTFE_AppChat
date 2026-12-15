import { matchesOutgoing, sameTextRuns } from '../utils/matchesOutgoing'
import { useEffect, useEffectEvent, useState, useSyncExternalStore, useRef } from 'react'
import { useSocket } from '../hooks/useSocket'
import { retrySocketConnection } from '../features/auth/reconnectSession'
import { sendText, subscribeToMessages } from '../services/chatApi'
import { markViewed, messageReceived, outgoingQueued, outgoingSendFailed, outgoingErrorReceived, outgoingExpired } from '../store/slices/messagesSlice'
import { endSession } from '../features/auth/endSession'
import LogoutDialog from '../features/auth/LogoutDialog'
import { useAppDispatch, useAppSelector } from '../store/hooks'
import type { ConversationRef } from '../types/api'
import ConversationSidebar from './ConversationSidebar'
import type { ConversationSidebarHandle } from './ConversationSidebar'
import UserPresence from '../features/users/UserPresence'
import ChatPage from '../features/chat/ChatPage'
import RoomMembersPanel from '../features/rooms/RoomMembersPanel'
import { useChatDrafts } from '../features/chat/useChatDrafts'
import type { Message, OutgoingMessage } from '../types/message'
import { useOutgoingMessages } from '../hooks/useChat'
import { createConversationKey } from '../utils/conversationKey'
import { createMessageId, serializeRichMessage, parseRichMessage } from '../utils/richMessage'
import { getLeaveRequest, subscribeLeaveRequests } from '../features/rooms/leaveRoomRequestState'
import { getImagePermission } from '../features/rooms/roomImagePermission'
import { useImageDrafts } from '../features/upload/useImageDrafts'
import AttachmentPicker from '../features/upload/AttachmentPicker'
import { parseImageMessage } from '../utils/imageMessage'
import { store } from '../store'
import { refreshRoomMembers } from '../store/slices/roomsSlice'
import { syncRoomAfterImage } from '../features/rooms/roomSync'

export default function ChatLayout() {
    const dispatch = useAppDispatch()
    const { currentUser, authStatus, sessionGeneration } = useAppSelector(state => state.auth)
    const { connectionStatus, reconnectCount, canUseSocket } = useSocket()
    const [selectedConversation, setSelectedConversation] = useState<ConversationRef | null>(null)

    const sidebarRef = useRef<ConversationSidebarHandle>(null)
    const [showLogoutDialog, setShowLogoutDialog] = useState(false)
    const [isLoggingOut, setIsLoggingOut] = useState(false)
    const { checkHistory } = useOutgoingMessages()
    const histories = useAppSelector(state => state.messages)
    const [sendError, setSendError] = useState('')
    const { getDraft, getRetrySource, updateDraft, hasAnyDraft, hasDraft, clearDraft } = useChatDrafts()
    const images = useImageDrafts(sessionGeneration, syncRoomAfterImage)
    const imageDraft = selectedConversation ? images.get(selectedConversation) : undefined
    const conversationKey = selectedConversation ? createConversationKey(selectedConversation) : null
    const roomPermission = useAppSelector(state => selectedConversation?.kind === 'room' && conversationKey
        ? state.rooms.byKey[conversationKey] : undefined)
    const roomMembership = roomPermission?.room.membership
    const leaveRequest = useSyncExternalStore(subscribeLeaveRequests,
        () => selectedConversation?.kind === 'room'
            ? getLeaveRequest(sessionGeneration, selectedConversation.name) : null,
        () => null)
    const canSend = canUseSocket && !isLoggingOut && (selectedConversation?.kind === 'people'
        || (selectedConversation?.kind === 'room'
            && (roomMembership === 'member' || roomMembership === 'owner')
            && !roomPermission?.leaveRejected
            && !roomPermission?.leaveUncertain
            && !roomPermission?.joinUnconfirmed
            && !roomPermission?.membershipConflict
            && leaveRequest?.status !== 'pending' && leaveRequest?.status !== 'unknown'
            && leaveRequest?.status !== 'success'))

    const imageBlockReason = useAppSelector(state => selectedConversation
        ? getImagePermission(state, selectedConversation, sessionGeneration, leaveRequest).reason : '')
    const canSendSelectedImage = Boolean(selectedConversation && canUseSocket && !isLoggingOut && !imageBlockReason)

    const receiveMessage = useEffectEvent((conversation: ConversationRef, message: Message) => {
        if (!canUseSocket || isLoggingOut) return
        dispatch(messageReceived({
            conversation, message, viewed: createConversationKey(conversation) === conversationKey,
        }))
    })

    const checkOwnMessage = useEffectEvent((conversation: ConversationRef, message: Message) => {
        void checkHistory(conversation)
        if (parseImageMessage(message.mes)) syncRoomAfterImage(conversation, sessionGeneration)
    })

    const selectedRoomName = selectedConversation?.kind === 'room' ? selectedConversation.name : undefined
    useEffect(() => {
        if (!selectedRoomName || !canUseSocket || isLoggingOut) return
        const entry = store.getState().rooms.byKey[createConversationKey({ kind: 'room', name: selectedRoomName })]
        if (entry && !entry.loadedAt && entry.room.membership !== 'left') {
            void dispatch(refreshRoomMembers({ name: selectedRoomName, sessionGeneration }))
        }
    }, [selectedRoomName, canUseSocket, isLoggingOut, reconnectCount, sessionGeneration, dispatch])

    useEffect(() => {
        if (!currentUser || !canUseSocket || isLoggingOut) return
        return subscribeToMessages(
            currentUser,
            (conversation, message) => receiveMessage(conversation, message),
            message => {
                dispatch(outgoingExpired(Date.now()))
                if (message) {
                    const target = { kind: message.kind, name: message.to }
                    const pending = store.getState().messages[createConversationKey(target)]?.outgoing
                    const matchedImage = message.name === currentUser && Boolean(parseImageMessage(message.mes))
                        && pending?.some(item => matchesOutgoing(item, message))
                    dispatch(outgoingErrorReceived(message))
                    if (matchedImage) syncRoomAfterImage(target, sessionGeneration, true)
                }
                setSendError('Máy chủ báo lỗi gửi. Chỉ tin có phản hồi khớp mới được đánh dấu thất bại.')
            },
            (conversation, message) => checkOwnMessage(conversation, message),
        )
    }, [currentUser, canUseSocket, isLoggingOut, dispatch, sessionGeneration])

    function selectConversation(conversation: ConversationRef | null) {
        setSendError('')
        if (conversation) dispatch(markViewed(createConversationKey(conversation)))
        setSelectedConversation(conversation)
    }

    async function handleLogout() {
        if (isLoggingOut) return
        setShowLogoutDialog(false)
        setIsLoggingOut(true)
        images.cancelUploads()

        await endSession()
    }

    function requestLogout() {
        if (hasAnyDraft() || images.hasAny()) {
            setShowLogoutDialog(true)
            return
        }
        void handleLogout()
    }

    return (
        <main className="chat-layout">
            <header className="session-bar">
                <h1>App Chat</h1>
                <span>{currentUser}</span>
                <span role="status">{canUseSocket ? 'Đã kết nối'
                    : connectionStatus === 'reconnecting' ? 'Đang kết nối lại…'
                        : 'Mất kết nối'}</span>
                {connectionStatus === 'disconnected' && (
                    <button type="button" disabled={isLoggingOut} onClick={retrySocketConnection}>
                        Thử kết nối lại
                    </button>
                )}
                <button type="button" disabled={isLoggingOut} onClick={requestLogout}>
                    {isLoggingOut ? 'Đang đăng xuất…' : 'Đăng xuất'}
                </button>
            </header>
            {showLogoutDialog && (
                <LogoutDialog onCancel={() => setShowLogoutDialog(false)} onConfirm={handleLogout} />
            )}
            <div inert={isLoggingOut} className={`chat-columns${selectedConversation ? ' has-conversation' : ''}`}>
                <ConversationSidebar selectedConversation={selectedConversation} onSelectConversation={selectConversation} ref={sidebarRef} />
                <ChatPage
                    conversation={selectedConversation}
                    conversationKey={conversationKey}
                    currentUser={currentUser}
                    authStatus={authStatus}
                    connectionStatus={connectionStatus}
                    sessionGeneration={sessionGeneration}
                    reconnectCount={reconnectCount}
                    conversationSubtitle={selectedConversation?.kind === 'room' && roomPermission?.room.membersKnown && Array.isArray(roomPermission.room.members)
                        ? `Phòng chat · ${roomPermission.room.members.length} thành viên${roomPermission.error || !roomPermission.loadedAt ? ' (dữ liệu có thể cũ)' : ''}` : undefined}
                    emptyActions={<div className="cv39-welcome-actions">
                        <button type="button" onClick={() => sidebarRef.current?.findUser()}>Tìm người dùng</button>
                        <button type="button" disabled={!canUseSocket} onClick={() => sidebarRef.current?.openRoom('create')}>Tạo phòng</button>
                        <button type="button" disabled={!canUseSocket} onClick={() => sidebarRef.current?.openRoom('join')}>Tham gia phòng</button>
                    </div>}
                    headerActions={selectedConversation?.kind === 'room' ? (
                        <RoomMembersPanel
                            key={`${sessionGeneration}:${selectedConversation.name}`}
                            conversation={{ kind: 'room', name: selectedConversation.name }}
                            currentUser={currentUser}
                            sessionGeneration={sessionGeneration}
                            canLoad={canUseSocket}
                            hasImageDraft={Boolean(imageDraft?.file || imageDraft?.uploaded)}
                            draft={getDraft(selectedConversation).map(run => run.text).join('')}
                            onLeaveConfirmed={conversation => {
                                clearDraft(conversation)
                                images.remove(conversation)
                                setSelectedConversation(previous => previous?.kind === 'room' && previous.name === conversation.name ? null : previous)
                            }}
                        />
                    ) : selectedConversation?.kind === 'people' ? <UserPresence
                        key={`${sessionGeneration}:${connectionStatus}:${selectedConversation.name}`}
                        username={selectedConversation.name} authStatus={authStatus} connectionStatus={connectionStatus} sessionGeneration={sessionGeneration}
                    /> : undefined}
                    draft={selectedConversation ? getDraft(selectedConversation) : []}
                    attachmentPicker={selectedConversation && <AttachmentPicker
                        image={imageDraft}
                        blockedReason={imageBlockReason}
                        canSend={canSend && canSendSelectedImage}
                        uploading={imageDraft?.uploading}
                        onSelect={file => images.select(selectedConversation, file)}
                        onRemove={() => images.remove(selectedConversation)}
                    />}
                    hasAttachment={Boolean(imageDraft?.file || imageDraft?.uploaded)}
                    attachmentUploading={Boolean(imageDraft?.uploading)}
                    canSend={canSend}
                    onDraftChange={(conversation, draft) => {
                        setSendError('')
                        updateDraft(conversation, draft)
                    }}
                    onSend={(conversation, draft) => {
                        if (!canSend || !currentUser || createConversationKey(conversation) !== conversationKey) return
                        setSendError('')
                        if (imageDraft?.file || imageDraft?.uploaded) {
                            void images.send(conversation, draft, () => clearDraft(conversation))
                            return
                        }
                        let outgoing: OutgoingMessage | undefined
                        try {
                            const retrySource = getRetrySource(conversation)
                            const previousContent = retrySource && parseRichMessage(retrySource.mes)
                            const sameContent = previousContent && sameTextRuns(previousContent.runs, draft)
                            const clientMessageId = sameContent ? previousContent.clientMessageId : createMessageId()
                            const encoded = serializeRichMessage({ version: 1, clientMessageId, runs: draft })
                            if (encoded.status !== 'success') {
                                setSendError(encoded.error.message)
                                return
                            }
                            outgoing = {
                                localId: clientMessageId, clientMessageId, name: currentUser,
                                kind: conversation.kind, to: conversation.name, mes: encoded.data,
                                sentAt: Date.now(), status: 'pending',
                                attempts: sameContent ? (retrySource?.attempts ?? 1) + 1 : 1,
                            }
                            dispatch(outgoingQueued({ conversation, message: outgoing }))
                            sendText(conversation, encoded.data)
                            clearDraft(conversation)
                        } catch {
                            if (outgoing) {
                                dispatch(outgoingSendFailed({ conversation, localId: outgoing.localId }))
                                updateDraft(conversation, draft, outgoing)
                            }
                            setSendError('Không gửi được tin nhắn. Bản nháp vẫn được giữ.')
                        }
                    }}
                    pending={conversationKey ? histories[conversationKey]?.outgoing ?? [] : []}
                    reconcileError={conversationKey ? histories[conversationKey]?.reconcileError : undefined}
                    checkingHistory={Boolean(conversationKey && histories[conversationKey]?.reconcileRequestId)}
                    onCheckHistory={() => { if (selectedConversation) void checkHistory(selectedConversation) }}
                    onRestorePending={message => {
                        if (!selectedConversation || hasDraft(selectedConversation)) {
                            setSendError('Đang có bản nháp. Hãy xử lý bản nháp trước khi sửa tin này.')
                            return
                        }
                        const imageContent = parseImageMessage(message.mes)
                        if (imageContent) {
                            if (imageDraft?.file || imageDraft?.uploaded) {
                                setSendError('Đang có ảnh nháp. Hãy xử lý ảnh nháp trước khi thử lại.')
                                return
                            }
                            images.restore(selectedConversation, message)
                            updateDraft(selectedConversation, imageContent.runs ?? [], message)
                            return
                        }
                        const content = parseRichMessage(message.mes)
                        if (content) updateDraft(selectedConversation, content.runs, message)
                    }}
                    sendError={sendError}
                    onBack={() => selectConversation(null)}
                />
            </div>
        </main>
    )
}
