import { useState } from 'react'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { refreshRoomMembers, roomLeft, roomLeaveRejected, roomLeaveUncertain } from '../../store/slices/roomsSlice'
import { leaveRoom } from '../../services/roomsApi'
import type { ConversationRef } from '../../types/api'
import LeaveRoom from './LeaveRoom'
import { createConversationKey } from '../../utils/conversationKey'
import type { RoomConversationRef } from '../../types/room'
import MemberList from './MemberList'
import './room-mobile.css'

type Props = { conversation: RoomConversationRef; currentUser: string | null; sessionGeneration: number; canLoad: boolean; draft: string; hasImageDraft?: boolean; onLeaveConfirmed: (conversation: ConversationRef) => void }

export default function RoomMembersPanel({ conversation, currentUser, sessionGeneration, canLoad, draft, hasImageDraft, onLeaveConfirmed }: Props) {
    const dispatch = useAppDispatch()
    const [open, setOpen] = useState(false)
    const [showLeave, setShowLeave] = useState(false)
    const entry = useAppSelector(state => state.rooms.byKey[createConversationKey(conversation)])
    const historyLoading = useAppSelector(state => Boolean(state.messages[createConversationKey(conversation)]?.requestId))
    const room = entry?.room ?? { name: conversation.name, ownerKnown: false, membersKnown: false, membership: 'unknown' as const }
    const loading = Boolean(entry?.loading || (historyLoading && !entry?.loadedAt))
    const error = entry?.error ?? null
    const loadedAt = entry?.loadedAt ? new Date(entry.loadedAt).toLocaleString('vi-VN') : undefined

    const isOwner = room.ownerKnown ? Boolean(currentUser && room.owner === currentUser) : room.membership === 'owner'

    function refresh() {
        if (canLoad) void dispatch(refreshRoomMembers({ name: conversation.name, sessionGeneration }))
    }

    function show() {
        setOpen(true)
        if (!entry?.loadedAt && !loading) refresh()
    }

    return (
        <>
            <div className="cv48-header-actions">
                <button className="cv48-members-trigger" type="button" aria-expanded={open} onClick={open ? () => setOpen(false) : show}>Thành viên</button>
                <button className="cv48-leave-trigger" type="button" disabled={isOwner || room.membership === 'left' || !currentUser || !canLoad}
                        title={isOwner ? 'Chủ phòng không thể tự rời phòng' : undefined} onClick={() => setShowLeave(true)}>Rời phòng</button>
            </div>
            {open && (
                <div className="cv48-members-overlay" style={{ position: 'fixed', inset: 0, zIndex: 900, background: '#0f172a77', display: 'grid', placeItems: 'center', padding: 16, overflowY: 'auto' }}>
                    <div className="cv48-members-dialog" role="region" aria-label={`Danh sách thành viên phòng ${conversation.name}`} style={{ width: 'min(100%, 360px)' }}>
                        <MemberList
                            room={room}
                            currentUser={currentUser}
                            loading={loading}
                            error={error ?? (!canLoad ? { kind: 'connection', message: 'Cần kết nối để tải thành viên phòng.' } : null)}
                            onRefresh={refresh}
                            onClose={() => setOpen(false)}
                            loadedAt={loadedAt}
                            leaveRejection={entry?.leaveRejected}
                            membershipConflict={entry?.membershipConflict}
                            onRequestLeave={() => setShowLeave(true)}
                        />
                    </div>
                </div>
            )}
            {showLeave && (
                <LeaveRoom
                    room={room}
                    currentUser={currentUser}
                    hasDraft={Boolean(draft.trim() || hasImageDraft)}
                    draftPreview={[draft.trim().slice(0, 120), hasImageDraft ? '[Ảnh nháp]' : ''].filter(Boolean).join(' ')}
                    onClose={() => setShowLeave(false)}
                    leaveRoom={leaveRoom}
                    onStatusChange={(_, status, failure) => {
                        if (status === 'unknown') dispatch(roomLeaveUncertain({ name: conversation.name, sessionGeneration }))
                        if (status === 'error' && failure?.kind === 'business') {
                            dispatch(roomLeaveRejected({ name: conversation.name, sessionGeneration, message: failure.message }))
                            if (canLoad) void dispatch(refreshRoomMembers({ name: conversation.name, sessionGeneration }))
                        }
                    }}
                    onLeaveConfirmed={() => {
                        dispatch(roomLeft({ name: conversation.name, sessionGeneration }))
                        onLeaveConfirmed(conversation)
                        setShowLeave(false)
                        setOpen(false)
                    }}
                />
            )}
        </>
    )
}
