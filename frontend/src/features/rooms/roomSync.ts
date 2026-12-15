import { store } from '../../store'
import { refreshConversations } from '../../store/slices/conversationsSlice'
import { refreshRoomMembers, roomNeedsVerification } from '../../store/slices/roomsSlice'
import type { ConversationRef } from '../../types/api'
import { createConversationKey } from '../../utils/conversationKey'

export function syncRoomAfterImage(conversation: ConversationRef, sessionGeneration: number, serverRejected = false) {
    const { auth, rooms } = store.getState()
    if (conversation.kind !== 'room' || auth.authStatus !== 'authenticated'
        || auth.sessionGeneration !== sessionGeneration
        || rooms.byKey[createConversationKey(conversation)]?.room.membership === 'left') return
    if (serverRejected) store.dispatch(roomNeedsVerification({ name: conversation.name, sessionGeneration }))
    if (auth.connectionStatus !== 'connected') return
    // A refresh begun before the image operation is not proof of the state after it.
    void store.dispatch(refreshConversations({ sessionGeneration, force: true }))
    void store.dispatch(refreshRoomMembers({ name: conversation.name, sessionGeneration, force: true }))
}
