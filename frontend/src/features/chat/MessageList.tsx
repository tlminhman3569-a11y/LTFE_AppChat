import MessageBubble from '../../components/MessageBubble'
import type { Message, OutgoingMessage } from '../../types/message'

interface MessageListProps {
    messages: Message[]
    currentUser: string | null
    pending?: OutgoingMessage[]
    onRetryPending?: (message: OutgoingMessage) => void
}

export default function MessageList({ messages, currentUser, pending = [], onRetryPending }: MessageListProps) {
    return (
        <ul className="chat-messages" aria-label="Tin nhắn">
            {messages.map((message, index) => (
                <MessageBubble
                    key={message.id ?? `message-${index}`}
                    message={message}
                    currentUser={currentUser}
                />
            ))}
            {pending.map(message => (
                <MessageBubble key={message.localId} message={message} currentUser={currentUser}
                    pending pendingStatus={message.status}
                    onRetry={onRetryPending && message.status !== 'pending' ? () => onRetryPending(message) : undefined}
                />
            ))}
        </ul>
    )
}
