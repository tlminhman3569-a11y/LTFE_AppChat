import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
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

// Keep this query identical to the desktop dock breakpoint in room-mobile.css.
const desktopQuery = '(min-width: 1000px)'
function subscribeDesktop(onChange: () => void) {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {}
    const media = window.matchMedia(desktopQuery)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
}
function getDesktopSnapshot() {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.(desktopQuery).matches)
}

export default function RoomMembersPanel({ conversation, currentUser, sessionGeneration, canLoad, draft, hasImageDraft, onLeaveConfirmed }: Props) {
    const dispatch = useAppDispatch()
    const [open, setOpen] = useState(false)
    const [showLeave, setShowLeave] = useState(false)
    const isDesktop = useSyncExternalStore(subscribeDesktop, getDesktopSnapshot, () => false)
    const panelId = useId()
    const panelRef = useRef<HTMLDivElement>(null)
    const triggerRef = useRef<HTMLButtonElement>(null)
    const entry = useAppSelector(state => state.rooms.byKey[createConversationKey(conversation)])
    const historyLoading = useAppSelector(state => Boolean(state.messages[createConversationKey(conversation)]?.requestId))
    const room = entry?.room ?? { name: conversation.name, ownerKnown: false, membersKnown: false, membership: 'unknown' as const }
    const loading = Boolean(entry?.loading || (historyLoading && !entry?.loadedAt))
    const error = entry?.error ?? null
    const loadedAt = entry?.loadedAt ? new Date(entry.loadedAt).toLocaleString('vi-VN') : undefined

    const isOwner = room.ownerKnown ? Boolean(currentUser && room.owner === currentUser) : room.membership === 'owner'

    // Only the overlay is modal. The desktop dock must not trap keyboard focus.
    useEffect(() => {
        if (!open || isDesktop || showLeave) return
        const panel = panelRef.current
        if (!panel) return
        function focusable() {
            return Array.from(panel!.querySelectorAll<HTMLElement>(
                'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            )).filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0)
        }
        panel.focus()
        function keepFocus(event: FocusEvent) {
            if (!panel!.contains(event.target as Node)) (focusable()[0] ?? panel)?.focus()
        }
        function handleKey(event: KeyboardEvent) {
            if (event.key === 'Escape') {
                event.preventDefault()
                setOpen(false)
                requestAnimationFrame(() => triggerRef.current?.focus())
            } else if (event.key === 'Tab') {
                const items = focusable()
                const first = items[0]
                const last = items.at(-1)
                const active = document.activeElement
                if (!first || !last) {
                    event.preventDefault()
                    panel?.focus()
                } else if (event.shiftKey && (active === first || !items.includes(active as HTMLElement))) {
                    event.preventDefault()
                    last.focus()
                } else if (!event.shiftKey && (active === last || !items.includes(active as HTMLElement))) {
                    event.preventDefault()
                    first.focus()
                }
            }
        }
        document.addEventListener('focusin', keepFocus)
        document.addEventListener('keydown', handleKey)
        return () => {
            document.removeEventListener('focusin', keepFocus)
            document.removeEventListener('keydown', handleKey)
        }
    }, [open, isDesktop, showLeave])

    useEffect(() => {
        if (!showLeave) return
        const leaveDialog = document.querySelector<HTMLElement>('[aria-labelledby="cv41-leave-title"]')
        leaveDialog?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
    }, [showLeave])

    function closeMembers() {
        setOpen(false)
        // Focus after React removes the modal's focus guard.
        requestAnimationFrame(() => triggerRef.current?.focus())
    }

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
                <button className="cv48-members-trigger" type="button" ref={triggerRef} aria-expanded={open} aria-controls={open ? panelId : undefined} aria-haspopup={isDesktop ? undefined : 'dialog'} onClick={open ? closeMembers : show}>Thành viên</button>
                <button className="cv48-leave-trigger" type="button" disabled={isOwner || room.membership === 'left' || !currentUser || !canLoad}
                        title={isOwner ? 'Chủ phòng không thể tự rời phòng' : undefined} onClick={() => setShowLeave(true)}>Rời phòng</button>
            </div>
            {open && (
                <div className="cv48-members-overlay" inert={showLeave || undefined} style={{ position: 'fixed', inset: 0, zIndex: 900, background: '#0f172a77', display: 'grid', placeItems: 'center', padding: 16, overflowY: 'auto' }}>
                    <div className="cv48-members-dialog" id={panelId} ref={panelRef} tabIndex={isDesktop ? undefined : -1} role={isDesktop ? 'region' : 'dialog'} aria-modal={!isDesktop && !showLeave ? true : undefined} aria-label={`Danh sách thành viên phòng ${conversation.name}`} style={{ width: 'min(100%, 360px)' }}>
                        <MemberList
                            room={room}
                            currentUser={currentUser}
                            loading={loading}
                            error={error ?? (!canLoad ? { kind: 'connection', message: 'Cần kết nối để tải thành viên phòng.' } : null)}
                            onRefresh={refresh}
                            onClose={closeMembers}
                            loadedAt={loadedAt}
                            leaveRejection={entry?.leaveRejected}
                            membershipConflict={entry?.membershipConflict}
                            membershipUnconfirmed={Boolean(entry?.joinUnconfirmed || entry?.leaveUncertain || entry?.membershipRevalidating)}
                            canLoad={canLoad}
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
