import type { ApiResult } from '../types/api'
import {
    imageMessagePrefix, imageMimeTypes, maxImageBytes, maxImageMessageBytes,
    maxImagePublicIdJsonBytes, maxImageUrlJsonBytes,
} from '../types/media'
import type { ImageMessageContent } from '../types/media'
import type { TextRun } from '../types/message'
import { isCloudinaryImageUrl } from './imageUrl'

function escapedJsonStringBytes(value: string): number {
    const json = JSON.stringify(value).replace(/[\u007f-\uffff]/g, unit =>
        '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
    return new TextEncoder().encode(json).length
}

function isImageContent(value: unknown): value is ImageMessageContent {
    if (typeof value !== 'object' || value === null) return false
    const content = value as Partial<ImageMessageContent>
    const image = content.image
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME?.trim()
    if (!cloudName) return false
    return content.version === 1 && content.type === 'image'
        && typeof content.clientMessageId === 'string' && /^[a-f0-9]{32}$/.test(content.clientMessageId)
        && typeof image === 'object' && image !== null
        && typeof image.url === 'string' && isCloudinaryImageUrl(image.url, cloudName)
        && escapedJsonStringBytes(image.url) <= maxImageUrlJsonBytes
        && typeof image.publicId === 'string' && Boolean(image.publicId.trim())
        && escapedJsonStringBytes(image.publicId) <= maxImagePublicIdJsonBytes
        && imageMimeTypes.includes(image.mimeType)
        && Number.isFinite(image.bytes) && image.bytes > 0 && image.bytes <= maxImageBytes
        && Number.isFinite(image.width) && image.width > 0
        && Number.isFinite(image.height) && image.height > 0
        && (content.runs === undefined || (Array.isArray(content.runs) && content.runs.length <= 32
            && content.runs.every(run => typeof run === 'object' && run !== null
                && typeof run.text === 'string' && typeof run.bold === 'boolean' && typeof run.italic === 'boolean'
                && [12, 14, 16, 18, 24].includes(run.size))))
}

export function parseImageMessage(mes: string): ImageMessageContent | null {
    if (!mes.startsWith(imageMessagePrefix)) return null
    const json = mes.slice(imageMessagePrefix.length)
    if (!json.startsWith('{') || !json.endsWith('}')) return null
    try {
        const content: unknown = JSON.parse(json)
        return isImageContent(content) ? content : null
    } catch {
        return null
    }
}

export function serializeImageMessage(content: ImageMessageContent): ApiResult<string> {
    if (!isImageContent(content)) {
        return { status: 'error', error: { kind: 'parse', message: 'Thông tin ảnh không hợp lệ.' } }
    }
    const { url, publicId, mimeType, bytes, width, height } = content.image
    const runs: TextRun[] = content.runs ?? []
    const json = JSON.stringify({ version: 1, type: 'image', clientMessageId: content.clientMessageId,
        image: { url, publicId, mimeType, bytes, width, height }, ...(runs.length ? { runs } : {}) })
    const mes = imageMessagePrefix + json.replace(/[\u007f-\uffff]/g, unit =>
        '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
    if (new TextEncoder().encode(mes).length > maxImageMessageBytes) {
        return { status: 'error', error: { kind: 'business', message: 'Tin ảnh vượt giới hạn 1.900 byte. Không thể gửi URL này.' } }
    }
    return { status: 'success', data: mes }
}

export function preflightImageMessage(clientMessageId: string, runs: TextRun[]): ApiResult<null> {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME?.trim()
    if (!cloudName) return { status: 'success', data: null }
    const urlPrefix = `https://res.cloudinary.com/${cloudName}/image/upload/`
    const urlPrefixBytes = escapedJsonStringBytes(urlPrefix)
    if (urlPrefixBytes > maxImageUrlJsonBytes) {
        return { status: 'error', error: { kind: 'business', message: 'Cấu hình Cloudinary quá dài để đóng gói tin ảnh.' } }
    }
    const imageUrl = urlPrefix + 'a'.repeat(maxImageUrlJsonBytes - urlPrefixBytes)
    const publicId = 'p'.repeat(maxImagePublicIdJsonBytes - 2)
    const preview = serializeImageMessage({ version: 1, type: 'image', clientMessageId, runs, image: {
        url: imageUrl, publicId, mimeType: 'image/png', bytes: maxImageBytes,
        width: Number.MAX_VALUE, height: Number.MAX_VALUE,
    } })
    return preview.status === 'success' ? { status: 'success', data: null } : preview
}
