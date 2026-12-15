import { useEffect, useState } from 'react'
import { checkOnline } from '../../services/usersApi'
import type { AuthStatus, ConnectionStatus } from '../../types/api'
import type { UserPresence as Presence } from '../../types/user'

interface Props {
    username: string
    authStatus: AuthStatus
    connectionStatus: ConnectionStatus
    sessionGeneration: number
}

export default function UserPresence({ username, authStatus, connectionStatus, sessionGeneration }: Props) {
    const [retry, setRetry] = useState(0)
    const [result, setResult] = useState<{ username: string; sessionGeneration: number; presence: Presence; loading: boolean }>({
        username, sessionGeneration, presence: { status: 'unknown' }, loading: true,
    })
    const ready = authStatus === 'authenticated' && connectionStatus === 'connected'
    const active = result.username === username && result.sessionGeneration === sessionGeneration
    const presence = active ? result.presence : { status: 'unknown' as const }
    const loading = active && result.loading && ready

    useEffect(() => {
        let current = true
        const checkedAt = new Date().toISOString()
        if (!ready) return () => { current = false }

        async function loadPresence() {
            const response = await checkOnline(username)
            if (!current) return
            setResult({
                username, sessionGeneration, loading: false,
                presence: response.status === 'success' ? response.data : { status: 'unknown', checkedAt },
            })
        }

        void loadPresence()
        return () => { current = false }
    }, [username, sessionGeneration, ready, retry])

    const dotClass = !ready || loading || presence.status === 'unknown'
        ? 'cv43-status-dot--unknown'
        : presence.status === 'online'
            ? 'cv43-status-dot--online'
            : 'cv43-status-dot--offline'

    const text = !ready ? 'Chưa kết nối' : loading ? 'Đang kiểm tra...' :
        presence.status === 'online' ? 'Đang trực tuyến' :
            presence.status === 'offline' ? 'Ngoại tuyến' : 'Không xác định'

    const checkedTime = ready && presence.checkedAt
        ? `Kiểm tra lúc ${new Date(presence.checkedAt).toLocaleString('vi-VN')} (không phải thời gian thực)`
        : 'Trạng thái tại thời điểm kiểm tra, không phải theo thời gian thực.'

    return (
        <section className="cv43-presence" aria-label="Trạng thái người đang trò chuyện" title={checkedTime}>
            <h3 className="cv43-presence-title">Trạng thái: {username}</h3>
            <div className="cv43-presence-heading cv43-presence-bar">
                <span className={`cv43-status-dot ${dotClass}`} aria-hidden="true" />
                <p role="status">{text}</p>
                <button type="button" title={checkedTime} disabled={!ready || loading} onClick={() => {
                    setResult({ username, sessionGeneration, presence: { status: 'unknown' }, loading: true })
                    setRetry(value => value + 1)
                }}>
                    Làm mới
                </button>
            </div>
        </section>
    )
}
