import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import type { AuthStatus, ConnectionStatus } from '../../types/api'
import type { RecentConversationsResult } from '../../utils/normalizeRecentConversations'
import type { RecentConversation } from '../../types/user'
import type { Room } from '../../types/room'
import { createConversationKey } from '../../utils/conversationKey'
import { getRecentConversations } from '../../services/usersApi'
import {
    emptyConversationsState,
    finishConversationsLoad,
    startConversationsLoad,
} from '../../utils/conversationsStoreState'
import { sessionChecking, sessionCleared, sessionStarted } from './authSlice'

type ThunkState = {
    auth: {
        authStatus: AuthStatus
        connectionStatus: ConnectionStatus
        sessionGeneration: number
    }
    conversations: { loading: boolean }
}

export const refreshConversations = createAsyncThunk(
    'conversations/refresh',
    async (arg: number | { sessionGeneration: number; force: true }, { getState }): Promise<RecentConversationsResult> => {
        const sessionGeneration = typeof arg === 'number' ? arg : arg.sessionGeneration
        const { auth } = getState() as ThunkState

        if (auth.authStatus !== 'authenticated' || auth.sessionGeneration !== sessionGeneration) {
            return {
                status: 'error',
                error: { kind: 'session', message: 'Phiên đăng nhập đã thay đổi.' },
            }
        }

        if (auth.connectionStatus !== 'connected') {
            return {
                status: 'error',
                error: { kind: 'connection', message: 'Chưa kết nối máy chủ, không thể làm mới danh sách.' },
            }
        }

        return getRecentConversations()
    },
    {
        condition: (arg, { getState }) => {
            const generation = typeof arg === 'number' ? arg : arg.sessionGeneration
            const { auth, conversations } = getState() as ThunkState
            return auth.authStatus === 'authenticated'
                && auth.sessionGeneration === generation
                && (typeof arg !== 'number' || !conversations.loading)
        },
    },
)

const generationOf = (arg: number | { sessionGeneration: number }) => typeof arg === 'number' ? arg : arg.sessionGeneration

const conversationsSlice = createSlice({
    name: 'conversations',
    initialState: emptyConversationsState(),
    reducers: {},
    extraReducers: builder => {
        builder
            .addCase(sessionChecking, () => emptyConversationsState())
            .addCase(sessionCleared, () => emptyConversationsState())
            .addCase(sessionStarted, () => emptyConversationsState())
            .addCase('auth/sessionReconnected', state => {
                state.requestId = null
                state.loading = false
                if (state.loaded) state.error = 'Cần làm mới danh sách sau khi kết nối lại.'
            })
            .addCase(refreshConversations.pending, (state, action) => {
                return startConversationsLoad(state, generationOf(action.meta.arg), action.meta.requestId)
            })
            .addCase(refreshConversations.fulfilled, (state, action) => {
                return finishConversationsLoad(state, generationOf(action.meta.arg), action.meta.requestId, action.payload)
            })
            .addCase(refreshConversations.rejected, (state, action) => {
                return finishConversationsLoad(state, generationOf(action.meta.arg), action.meta.requestId, {
                    status: 'error',
                    error: { kind: 'connection', message: action.error.message || 'Không tải được danh sách hội thoại.' },
                })
            })
    },
})

export function conversationsForSidebar(
    recent: RecentConversation[],
    roomsByKey: Record<string, { room: Room; knownInSession?: boolean }>,
    selected?: RecentConversation | null,
): RecentConversation[] {
    const seen = new Set<string>()
    const visible: RecentConversation[] = []

    function add(conversation: RecentConversation) {
        const key = createConversationKey(conversation)
        if (seen.has(key) || (conversation.kind === 'room' && roomsByKey[key]?.room.membership === 'left')) return
        seen.add(key)
        visible.push(conversation)
    }

    recent.forEach(add)
    Object.values(roomsByKey).forEach(({ room, knownInSession }) => {
        if (knownInSession || room.membership === 'owner' || room.membership === 'member') {
            add({ kind: 'room', name: room.name })
        }
    })
    if (selected) add(selected)
    return visible
}

export default conversationsSlice.reducer
