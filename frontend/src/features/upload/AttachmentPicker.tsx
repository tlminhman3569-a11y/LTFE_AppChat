import { useRef } from 'react'
import type { UploadedImage } from '../../types/media'

interface Props {
    image?: { file?: File; previewUrl?: string; uploaded?: UploadedImage; error?: string; notice?: string }
    uploading?: boolean
    canSend: boolean
    blockedReason?: string
    onSelect: (file: File) => void
    onRemove: () => void
}

export default function AttachmentPicker({ image, uploading, canSend, blockedReason, onSelect, onRemove }: Props) {
    const input = useRef<HTMLInputElement>(null)
    const attached = Boolean(image?.file || image?.uploaded)

    return (
        <div className="attachment-picker-wrap">
            <div className="attachment-picker">
                <button type="button" className="attachment-picker-trigger" aria-label="Đính kèm ảnh"
                    disabled={!canSend || uploading} onClick={() => input.current?.click()}>＋</button>
                <input ref={input} className="attachment-picker-input" aria-label="Chọn ảnh" type="file"
                    accept="image/jpeg,image/png,image/webp" disabled={!canSend || uploading}
                    onChange={event => {
                        const selected = event.currentTarget.files?.[0]
                        event.currentTarget.value = ''
                        if (selected) onSelect(selected)
                    }} />
                {attached && <div className="attachment-picker-chip">
                    <img className="image-preview" src={image?.previewUrl ?? image?.uploaded?.url} alt="Ảnh đính kèm" />
                    <span>{image?.file?.name ?? 'Ảnh đã chọn'}</span>
                    <button type="button" aria-label="Bỏ ảnh đính kèm" disabled={uploading} onClick={onRemove}>×</button>
                </div>}
            </div>
            {uploading && <small role="status">Đang tải ảnh lên…</small>}
            {!canSend && blockedReason && <small role="status">{blockedReason}</small>}
            {image?.error && <small role="alert">{image.error}</small>}
            {image?.notice && <small role="status">{image.notice}</small>}
        </div>
    )
}
