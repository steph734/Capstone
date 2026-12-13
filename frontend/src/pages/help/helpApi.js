import { authFetch, getSessionToken } from '../../utils/session'

// Help & Support API client. Who the person is, which tickets are theirs and which role they have all come from the
// server session; nothing here sends an id for "who". Errors never show raw server text beyond the friendly message.
export const getSupportConfig = () => authFetch('/api/support/config')
export const listTickets = (query) => authFetch('/api/support/tickets', { query })
export const getTicket = (id) => authFetch(`/api/support/tickets/${id}`)
export const setTicketStatus = (id, action) => authFetch(`/api/support/tickets/${id}/status`, { method: 'POST', body: { action } })
export const attachmentUrl = (messageId, index) => authFetch(`/api/support/attachments/${messageId}/${index}`, { query: { json: 1 } })

async function multipart(path, data, files) {
  const fd = new FormData()
  fd.append('data', JSON.stringify(data))
  for (const f of files || []) fd.append('files', f, f.name)
  const res = await fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${getSessionToken()}` }, body: fd })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(body.error || 'Could not send that. Please try again.'), { status: res.status, code: body.code, fields: body.fields })
  return body
}
export const createTicket = (data, files) => multipart('/api/support/tickets', data, files)
export const replyTicket = (id, body, files) => (files?.length ? multipart(`/api/support/tickets/${id}/messages`, { body }, files) : authFetch(`/api/support/tickets/${id}/messages`, { method: 'POST', body: { body } }))

// What was changed here (tickets read, sent, resolved): the bell and Pao look again.
export const announceChange = () => { try { window.dispatchEvent(new Event('support:changed')) } catch { /* no window */ } }

export const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
export const MAX_FILES = 3
export const MAX_FILE_BYTES = 5 * 1024 * 1024
// -> error text or '' for one file about to be added to the current list.
export function fileProblem(file, current = []) {
  if (current.length >= MAX_FILES) return `You can attach up to ${MAX_FILES} files.`
  if (!ALLOWED_TYPES.includes(file.type) && !/\.(png|jpe?g|webp|pdf)$/i.test(file.name)) return `${file.name}: attach a PNG, JPG, WebP or PDF file.`
  if (file.size > MAX_FILE_BYTES) return `${file.name} is over 5 MB. Choose a smaller file.`
  return ''
}
export const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
