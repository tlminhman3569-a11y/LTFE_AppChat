import type { ConversationRef } from '../../types/api'
import type { RootState } from '../../store'
import type { LeaveRequest } from './leaveRoomRequestState'
import { createConversationKey } from '../../utils/conversationKey'

export function getImageMembershipPermission(
    state: Pick<RootState, 'auth' | 'rooms'>,
    conversation: ConversationRef,
    sessionGeneration: number,
    leaving: LeaveRequest | null,
    allowRevalidating = false,
): { allowed: boolean; reason: string } {
    const { auth, rooms } = state
    const deny = (reason: string) => ({ allowed: false, reason })
    if (auth.authStatus !== 'authenticated' || auth.sessionGeneration !== sessionGeneration) return deny('Cần phiên đăng nhập hợp lệ để gửi ảnh.')
    if (conversation.kind === 'people') return { allowed: true, reason: '' }
    const entry = rooms.byKey[createConversationKey(conversation)]
    if (leaving?.status === 'pending' || leaving?.status === 'unknown' || entry?.leaveUncertain)
        return deny('Chưa xác định kết quả rời phòng. Ảnh nháp vẫn được giữ.')
    if (leaving?.status === 'success' || entry?.room.membership === 'left')
        return deny('Đã rời phòng. Cần tham gia lại thành công để gửi ảnh.')
    if (entry?.joinUnconfirmed) return deny('Chưa có xác nhận tham gia phòng thành công. Không thể gửi ảnh.')
    if (entry?.leaveRejected) return deny('Quyền phòng cần xác minh sau khi máy chủ từ chối rời phòng.')
    if (entry?.membershipConflict) return deny('Thông tin thành viên từ máy chủ chưa khớp tài khoản đã xác nhận trước đó. Hãy mở Thành viên và Làm mới để xác minh quyền gửi ảnh.')
    if (allowRevalidating && entry?.membershipRevalidating && entry.room.membership === 'unknown')
        return { allowed: true, reason: '' }
    if (entry?.room.membership !== 'member' && entry?.room.membership !== 'owner')
        return deny('Chưa xác định quyền gửi ảnh trong phòng.')
    return { allowed: true, reason: '' }
}

export function getImagePermission(
    state: Pick<RootState, 'auth' | 'rooms'>,
    conversation: ConversationRef,
    sessionGeneration: number,
    leaving: LeaveRequest | null,
): { allowed: boolean; reason: string } {
    const permission = getImageMembershipPermission(state, conversation, sessionGeneration, leaving)
    if (!permission.allowed) return permission
    if (state.auth.connectionStatus !== 'connected')
        return { allowed: false, reason: 'Cần kết nối hợp lệ để gửi ảnh.' }
    return permission
}
