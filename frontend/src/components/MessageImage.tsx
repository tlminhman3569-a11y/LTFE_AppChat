import { useState } from 'react'
import type { UploadedImage } from '../types/media'

export default function MessageImage({ image }: { image: UploadedImage }) {
    const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading')
    const [attempt, setAttempt] = useState(0)
    const scale = Math.min(1, 320 / image.width, 240 / image.height)

    return (
        <div className="chat-image">
            <div className="chat-image-frame" style={{ width: image.width * scale, height: image.height * scale }}>
                {status !== 'error' && <img key={attempt} src={image.url} alt="Ảnh trong tin nhắn"
                    loading="lazy" referrerPolicy="no-referrer"
                    onLoad={() => setStatus('loaded')} onError={() => setStatus('error')} />}
            </div>
            {status === 'loading' && <small role="status">Đang tải ảnh…</small>}
            {status === 'error' && <>
                <p role="alert">Không tải được ảnh. Tin nhắn vẫn được giữ.</p>
                <button type="button" onClick={() => { setStatus('loading'); setAttempt(attempt + 1) }}>Thử tải lại ảnh</button>
            </>}
            <a href={image.url} target="_blank" rel="noopener noreferrer">Mở ảnh kích thước gốc</a>
        </div>
    )
}
