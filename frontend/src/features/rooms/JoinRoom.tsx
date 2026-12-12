import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import type { ApiResult, ConversationRef } from '../../types/api'
import type { Room } from '../../types/room'
import { mockJoinRoom } from './roomMockServices'
import type { RoomMockMode } from './roomMockServices'
import { getRoomRequest, sendRoomRequest, subscribeRoomRequests } from './roomRequestState'
import type { RoomRequestStatus } from './roomRequestState'
import { useAppSelector } from '../../store/hooks'
import { store } from '../../store'
import { getLeaveRequest, resetLeaveAfterJoin } from './leaveRoomRequestState'
import { getImageMembershipPermission } from './roomImagePermission'
import './room-mobile.css'

type RequestUpdate = {
    name: string
    sessionGeneration: number
    status: RoomRequestStatus
}

interface Props {
    onClose: (request?: { name: string; sessionGeneration: number; status: 'pending' | 'unknown' }) => void
    onJoined?: (room: Room, shouldSelect?: boolean) => void
    onSelectConversation?: (conversation: ConversationRef) => void
    onRequestChange?: (request: RequestUpdate) => void
    joinRoom?: (name: string) => Promise<ApiResult<Room>>
    initialName?: string
    rejoining?: boolean
    existingRoomNames?: readonly string[]
    onOpenExisting?: (conversation: ConversationRef) => void
    mockMode?: RoomMockMode
}

const boxStyle: CSSProperties = {
    width: 'min(100%, 560px)',
    boxSizing: 'border-box',
    padding: 'clamp(20px, 5vw, 32px)',
    border: '1px solid #d8dfe8',
    borderRadius: 16,
    background: '#fff',
    color: '#182333',
    boxShadow: '0 16px 48px #0f172a25',
    textAlign: 'left',
}

const buttonStyle: CSSProperties = {
    padding: '12px 18px',
    borderRadius: 9,
    border: '1px solid #d8dfe8',
    background: '#fff',
    color: '#182333',
    cursor: 'pointer',
    fontSize: 16,
}

export default function JoinRoom({
                                     onClose, onJoined, onSelectConversation, onRequestChange, joinRoom, initialName = '', rejoining = false, existingRoomNames = [], onOpenExisting, mockMode = 'normal',
                                 }: Props) {
    const sessionGeneration = useAppSelector(state => state.auth.sessionGeneration)
    const [name, setName] = useState(initialName)
    const [inputError, setInputError] = useState('')
    const isOpen = useRef(true)

    useEffect(() => {
        isOpen.current = true
        return () => { isOpen.current = false }
    }, [])

    const request = useSyncExternalStore(
        subscribeRoomRequests,
        () => getRoomRequest('join', name.trim(), sessionGeneration),
        () => null,
    )
    const status = request?.status ?? 'idle'
    const locked = status === 'pending' || status === 'unknown' || status === 'success'
    const knownExisting = !rejoining && existingRoomNames.includes(name.trim()) && Boolean(onOpenExisting)

    function close() {
        isOpen.current = false
        const latest = getRoomRequest('join', name.trim(), sessionGeneration)
        if (latest?.status === 'pending' || latest?.status === 'unknown') {
            onClose({ name: latest.name, sessionGeneration: latest.sessionGeneration, status: latest.status })
        } else {
            onClose()
        }
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const roomName = name.trim()
        if (!roomName) {
            setInputError('Vui lòng nhập tên phòng.')
            return
        }

        const state = store.getState()
        if (state.auth.sessionGeneration !== sessionGeneration) return
        const conversation = { kind: 'room' as const, name: roomName }
        const leaving = getLeaveRequest(sessionGeneration, roomName)
        const existing = getImageMembershipPermission(state, conversation, sessionGeneration, leaving)
        if (existing.allowed) {
            setInputError('Bạn đã là thành viên hoặc chủ phòng này. Hãy mở phòng từ danh sách hội thoại.')
            return
        }
        if (getImageMembershipPermission(state, conversation, sessionGeneration, leaving, true).allowed) {
            setInputError('Đang xác minh lại quyền phòng sau khi kết nối lại. Hãy mở phòng để tải lại thông tin thành viên.')
            return
        }

        setInputError('')
        const result = await sendRoomRequest(
            'join',
            roomName,
            sessionGeneration,
            () => store.getState().auth.sessionGeneration,
            () => joinRoom ? joinRoom(roomName) : mockJoinRoom(roomName, mockMode),
            update => onRequestChange?.({ name: update.name, sessionGeneration: update.sessionGeneration, status: update.status }),
        )

        if (result?.status === 'success' && result.data.name === roomName) {
            resetLeaveAfterJoin(sessionGeneration, roomName)
            onJoined?.(result.data, isOpen.current)
            if (isOpen.current) {
                onSelectConversation?.({ kind: 'room', name: result.data.name })
            }
        }
    }

    return (
        <div className="cv48-room-overlay" style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'grid', placeItems: 'center', padding: 16, overflowY: 'auto', background: '#0f172a77' }}>
            <section className="cv48-room-dialog" role="dialog" aria-modal="true" aria-labelledby="cv40-join-title" style={boxStyle}>
                <div className="cv48-room-dialog-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                    <h2 id="cv40-join-title" style={{ margin: 0, fontSize: 26 }}>{rejoining ? 'Tham gia lại phòng?' : knownExisting ? 'Phòng đã có trong danh sách' : 'Tham gia phòng'}</h2>
                    <button type="button" onClick={close} style={{ ...buttonStyle, border: 0, color: '#2563eb' }}>Đóng</button>
                </div>
                <form onSubmit={submit} style={{ display: 'grid', gap: 18, marginTop: 24 }}>
                    <label style={{ display: 'grid', gap: 9, fontWeight: 600 }}>
                        Tên phòng chính xác
                        <input
                            value={name}
                            onChange={event => {
                                setName(event.target.value)
                                setInputError('')
                            }}
                            placeholder="Chưa nhập"
                            aria-invalid={Boolean(inputError || status === 'error') || undefined}
                            disabled={locked}
                            autoComplete="off"
                            style={{ boxSizing: 'border-box', width: '100%', padding: '12px 14px', borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 16 }}
                        />
                    </label>
                    <p style={{ margin: 0, padding: 12, borderRadius: 9, background: '#eff6ff', color: '#1d3557', fontSize: 15 }}>
                        {rejoining ? 'Bạn đã rời phòng này. Chỉ mở lại quyền gửi sau khi máy chủ xác nhận. Bản nháp cũ không được khôi phục hoặc tự gửi.' : 'Xác nhận sẽ yêu cầu tham gia phòng và có thể thay đổi tư cách thành viên. Gõ tên không tự tham gia.'}
                    </p>
                    {knownExisting && <p className="cv48-state-info">Không thêm hội thoại trùng. Mục trong danh sách gần đây không tự chứng minh quyền gửi hiện tại. Bạn có thể mở phòng để kiểm tra quyền hoặc xác nhận tham gia nếu chưa là thành viên.</p>}
                    {status === 'pending' && <p role="status">Đang chờ phản hồi. Bạn không thể gửi lại cùng tên phòng lúc này.</p>}
                    {(inputError || (request?.message && status !== 'pending')) && (
                        <p role={status === 'success' ? 'status' : 'alert'} style={{ margin: 0, color: status === 'success' ? '#166534' : '#b42318' }}>
                            {inputError || request?.message}
                        </p>
                    )}
                    <div className="cv48-room-actions" style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
                        <button type="button" onClick={close} style={buttonStyle}>Hủy</button>
                        {knownExisting && <button type="button" disabled={locked} onClick={() => {
                            close()
                            onOpenExisting?.({ kind: 'room', name: name.trim() })
                        }} style={buttonStyle}>Mở phòng hiện có</button>}
                        <button type="submit" disabled={locked} style={{ ...buttonStyle, background: '#2563eb', borderColor: '#2563eb', color: '#fff', opacity: locked ? 0.7 : 1 }}>
                            {status === 'pending' ? 'Đang tham gia...' : rejoining ? 'Tham gia lại' : 'Tham gia phòng'}
                        </button>
                    </div>
                </form>
            </section>
        </div>
    )
}
