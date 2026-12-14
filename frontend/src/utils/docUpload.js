// Uploading one staff document (PTR, PRC, diploma, valid ID) from the browser.
// The server checks type and size again (api/_lib/staffOnboarding.js validateUpload): this is for fast feedback.
import { API_BASE } from './api'
import { getSessionToken } from './session'

export const DOC_MAX_BYTES = 5 * 1024 * 1024
export const DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
const OK_TYPES = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']

export function formatBytes(n) {
  if (!n && n !== 0) return ''
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

// Big phone photos are shrunk before upload (the host refuses request bodies over ~4.5 MB).
async function shrinkImage(file, maxSide = 2000, quality = 0.85) {
  if (!/^image\/(jpe?g|png)$/.test(file.type) || file.size < 1024 * 1024) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch { return file }
}

// POSTs one file as multipart field `file`. Returns the JSON answer or throws an Error with a readable message.
export async function uploadDocument(path, rawFile) {
  if (!rawFile) throw new Error('Choose a file to upload.')
  if (!OK_TYPES.includes(rawFile.type) && !/\.(pdf|jpe?g|png)$/i.test(rawFile.name)) throw new Error('Only PDF, JPG or PNG files can be uploaded.')
  const file = await shrinkImage(rawFile)
  if (file.size > DOC_MAX_BYTES) throw new Error('This file is over 5 MB. Upload a smaller PDF, JPG or PNG.')
  const body = new FormData()
  body.append('file', file)
  const token = getSessionToken()
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 60000)
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body, signal: ctl.signal })
    const data = await res.json().catch(() => ({}))
    if (res.status === 413) throw new Error('This file is too large to send. Upload a smaller PDF, JPG or PNG.')
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status}).`)
    return data
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The upload is taking too long. Check your connection and try again.')
    throw e
  } finally { clearTimeout(timer) }
}

// Same upload, with real progress and a Cancel (XMLHttpRequest: fetch cannot report upload progress).
export async function uploadWithProgress(path, rawFile, { onProgress, signal } = {}) {
  if (!rawFile) throw new Error('Choose a file to upload.')
  if (!OK_TYPES.includes(rawFile.type) && !/\.(pdf|jpe?g|png)$/i.test(rawFile.name)) throw new Error('Wrong type: only PDF, JPG or PNG files can be uploaded.')
  const file = await shrinkImage(rawFile)
  if (file.size > DOC_MAX_BYTES) throw new Error('Too large: this file is over 5 MB.')
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const body = new FormData()
  body.append('file', file)
  const token = getSessionToken()
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_BASE}${path}`)
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.timeout = 60000
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.min(99, Math.round((e.loaded / e.total) * 100))) }
    xhr.onload = () => {
      let data = {}
      try { data = JSON.parse(xhr.responseText) } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else if (xhr.status === 413) reject(new Error('Too large: upload a smaller PDF, JPG or PNG.'))
      else reject(new Error(data.error || `Upload failed (${xhr.status}).`))
    }
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'))
    xhr.ontimeout = () => reject(new Error('Upload failed: it took too long.'))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(body)
  })
}
