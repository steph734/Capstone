// Support tickets, requester side (owner, therapist, patient/guardian). A user only ever sees their OWN tickets (anything
// else is a 404), and internal notes never leave the admin API.
//   POST /api/support/tickets                       new ticket (multipart: `data` JSON + up to 3 `files`, or JSON)
//   GET  /api/support/tickets?status=&q=&branch=&limit=&offset=   my tickets { tickets, total, counts, unread }
//   GET  /api/support/tickets/:id                   one of mine, with its (non-internal) messages; opening it marks replies as read
//   POST /api/support/tickets/:id/messages          reply (JSON { body } or multipart `data` + `files`)
//   POST /api/support/tickets/:id/status            { action: 'resolve' | 'reopen' } (reopen only within 7 days of resolving)
//   GET  /api/support/attachments/:messageId/:index redirect to a 60-second signed URL (or {url} with ?json=1)
// Message text is never logged: only ids, category, status and time.
import multer from 'multer'
import { ObjectId } from 'mongodb'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { employeeFor, audit } from '../noteAccess.js'
import {
  CATEGORIES, MAX_IMAGE_BYTES, MAX_ATTACHMENTS, URGENT_WORDS, branchFor, cleanStr, createTicket, displayNo, httpError, notifyUser, oidOrNull, pick, rateLimit,
  senderRoleOf, signedUrl, superAdmins, ticketRateOk, uploadAttachment, TICKETS_PER_HOUR,
} from '../support.js'
import { ROLE_KEY, TOPIC_TO_CATEGORY, URGENCY, appointmentLabel, myAppointments, myPatients, idOf } from '../supportConfig.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_ATTACHMENTS } }).fields([{ name: 'files', maxCount: MAX_ATTACHMENTS }, { name: 'screenshot', maxCount: 1 }])
const runUpload = (req, res) => new Promise((resolve, reject) => upload(req, res, (err) => {
  if (!err) return resolve()
  reject(httpError(400, err.code === 'LIMIT_FILE_SIZE' ? 'Each file can be up to 5 MB.' : err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT' ? `You can attach up to ${MAX_ATTACHMENTS} files.` : 'Could not read your files.'))
}))
const filesOf = (req) => [...(req.files?.files || []), ...(req.files?.screenshot || [])].slice(0, MAX_ATTACHMENTS)
const DAY = 86400000
const REOPEN_DAYS = 7
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// What the chip says: resolved / in progress / support replied / open.
function displayStatus(t) {
  if (t.status === 'resolved' || t.status === 'closed') return 'resolved'
  if (t.status === 'waiting_on_user' || t.last_reply_by === 'support') return 'replied'
  if (t.status === 'in_progress') return 'in_progress'
  return 'open'
}
const STATUS_FILTER = {
  open: { status: { $in: ['open', 'in_progress'] }, last_reply_by: { $ne: 'support' } },
  replied: { status: { $nin: ['resolved', 'closed'] }, $or: [{ status: 'waiting_on_user' }, { last_reply_by: 'support' }] },
  resolved: { status: { $in: ['resolved', 'closed'] } },
}

const listShape = (t, branchNames) => ({
  id: String(t._id), ticket_no: t.ticket_no, display_no: displayNo(t.ticket_no), subject: t.subject, status: t.status, display_status: displayStatus(t),
  priority: t.priority, category: t.category, topic: t.topic || null, unread: !!t.unread_by_requester, last_message_at: t.last_message_at, created_at: t.ticket_created_at,
  branch_name: t.branch_id ? branchNames?.get(String(t.branch_id)) || null : null,
})

async function branchNamesFor(db, rows) {
  const ids = [...new Set(rows.map((t) => t.branch_id).filter(Boolean).map(String))].map((x) => new ObjectId(x))
  if (!ids.length) return new Map()
  return new Map((await db.collection('branchs').find({ _id: { $in: ids } }, { projection: { branch_name: 1 } }).toArray()).map((b) => [String(b._id), b.branch_name]))
}

// The patient / appointment / branch a ticket points at, checked against what THIS person may see.
async function resolveContext(db, user, body, employee) {
  const out = {}
  if (user.role === 'Owner') {
    const b = idOf(body.branchId)
    if (b) { if (!(await db.collection('branchs').findOne({ _id: b }, { projection: { _id: 1 } }))) throw httpError(400, 'Choose one of your branches.'); out.branchId = b }
    const p = idOf(body.patientId)
    if (p) { if (!(await db.collection('patients').findOne({ _id: p }, { projection: { _id: 1 } }))) throw httpError(400, 'Choose one of your patients.'); out.patientId = p }
  } else if (user.role === 'Therapist') {
    const p = idOf(body.patientId)
    if (p) { if (!(await myPatients(db, user, employee)).some((x) => String(x._id) === String(p))) throw httpError(400, 'Choose one of your own patients.'); out.patientId = p }
  } else {
    const a = idOf(body.appointmentId)
    if (a) { if (!(await myAppointments(db, user)).some((x) => String(x._id) === String(a))) throw httpError(400, 'Choose one of your own appointments.'); out.relatedId = a }
  }
  return out
}

export default async function handler(req, res) {
  try {
    await getMongo()
    if (req.method === 'POST' && req.is('multipart/form-data') && !req.params?.messageId && req.params?.action !== 'status') await runUpload(req, res)
    const ctx = await requireSession(req, res, { roles: ['Owner', 'Therapist', 'Patient'], idle: false })
    if (!ctx) return
    const { db, user } = ctx
    const tickets = db.collection('support_tickets')
    const messages = db.collection('ticket_messages')
    const { id, messageId, index } = req.params || {}
    const isStatus = req.path.endsWith('/status')
    const isMessages = req.path.endsWith('/messages')
    res.setHeader('Cache-Control', 'no-store')

    // ── Attachment ──────────────────────────────────────────────────────
    if (messageId) {
      const mid = oidOrNull(messageId)
      const msg = mid && await messages.findOne({ _id: mid, is_internal: false })
      const t = msg && await tickets.findOne({ _id: msg.ticket_id, requester_id: user._id })
      const file = msg?.attachments?.[Number(index)]
      if (!t || !file) throw httpError(404, 'Attachment not found.')
      const url = await signedUrl(file.file_path)
      if (req.query.json) return res.status(200).json({ url, file_name: file.file_name, file_type: file.file_type })
      return res.redirect(302, url)
    }

    // ── List / create ───────────────────────────────────────────────────
    if (!id) {
      if (req.method === 'GET') {
        const q = cleanStr(req.query.q, 80)
        const and = [{ requester_id: user._id }]
        const f = STATUS_FILTER[String(req.query.status || '')]
        if (f) and.push(f)
        const branch = idOf(String(req.query.branch || ''))
        if (branch) and.push({ branch_id: branch })
        if (q) and.push({ $or: [{ subject: { $regex: escapeRe(q), $options: 'i' } }, { ticket_no: { $regex: escapeRe(q.replace(/^#?(tp|tck)-?/i, 'TCK-')), $options: 'i' } }] })
        const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 100))
        const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0)
        const mine = { requester_id: user._id }
        const [rows, total, openCount, unread] = await Promise.all([
          tickets.find({ $and: and }).sort({ last_message_at: -1 }).skip(offset).limit(limit).toArray(),
          tickets.countDocuments({ $and: and }),
          tickets.countDocuments({ ...mine, status: { $nin: ['resolved', 'closed'] } }),
          tickets.countDocuments({ ...mine, unread_by_requester: true }),
        ])
        const names = await branchNamesFor(db, rows)
        return res.status(200).json({ tickets: rows.map((t) => listShape(t, names)), total, counts: { open: openCount }, unread, hasMore: offset + rows.length < total })
      }
      if (req.method !== 'POST') throw httpError(405, 'Method not allowed')
      let body
      try { body = req.is('multipart/form-data') ? JSON.parse(String(req.body?.data || '{}')) : (req.body || {}) } catch { throw httpError(400, 'Could not read the ticket.') }
      const roleKey = ROLE_KEY[user.role]
      // New form: a role specific topic. Older callers (the Pao panel) send a stored category directly.
      const topic = typeof body.topic === 'string' && Object.hasOwn(TOPIC_TO_CATEGORY[roleKey], body.topic) ? body.topic : null
      const category = topic ? TOPIC_TO_CATEGORY[roleKey][topic] : pick(body.category, CATEGORIES, null)
      const subject = cleanStr(body.subject, topic ? 120 : 150)
      const message = cleanStr(body.message, topic ? 1000 : 5000)
      const fields = {}
      if (!category) fields.category = 'Choose what it is about.'
      if (!subject) fields.subject = 'Add a short subject.'
      if (!message) fields.message = 'Tell us what happened.'
      if (Object.keys(fields).length) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields })
      if (!(await ticketRateOk(db, user._id))) return res.status(429).json({ error: `You have sent ${TICKETS_PER_HOUR} tickets in the last hour. Please wait a bit, or reply on an existing ticket.` })

      const employee = user.role === 'Therapist' ? await employeeFor(db, user) : null
      const link = await resolveContext(db, user, body, employee)
      const c = body.context && typeof body.context === 'object' ? body.context : {}
      const context = { page: cleanStr(c.page, 200).startsWith('/') ? cleanStr(c.page, 200) : '', browser: cleanStr(c.browser, 60), os: cleanStr(c.os, 60), app_version: cleanStr(c.app_version, 30) }
      const type = user.role === 'Owner' && ['game_request', 'branch'].includes(category) ? 'owner_request' : 'concern'
      const urgency = user.role !== 'Patient' && Object.hasOwn(URGENCY, body.urgency) ? body.urgency : null
      const priority = urgency ? URGENCY[urgency] : category === 'bug' && URGENT_WORDS.test(`${subject} ${message}`) ? 'urgent' : ['billing', 'bug'].includes(category) ? 'high' : 'normal'
      const ticketId = new ObjectId()
      const files = filesOf(req)
      const attachments = []
      for (const f of files) attachments.push(await uploadAttachment(String(ticketId), f)) // each file is checked (type, bytes, size) before anything is saved
      const branchId = link.branchId || (await branchFor(db, user))
      const ticket = await createTicket(db, {
        user, category, subject, message, priority, type, source: pick(body.source, ['faq_bot', 'help_page'], 'help_page'),
        context: context.page || context.browser ? context : undefined, branchId, relatedId: link.relatedId || null, attachments, ticketId,
      })
      await tickets.updateOne({ _id: ticket._id }, { $set: { ...(topic ? { topic } : {}), ...(urgency ? { urgency } : {}), ...(link.patientId ? { patient_id: link.patientId } : {}), last_reply_by: 'requester' } })
      await audit(db, { user, action: 'ticket_created', ip: ctx.ip, meta: { ticketNo: ticket.ticket_no, category, topic, files: attachments.length }, description: `Sent support ticket ${displayNo(ticket.ticket_no)} (${category}).` }).catch(() => {})
      return res.status(201).json({ ticket_no: ticket.ticket_no, display_no: displayNo(ticket.ticket_no), _id: String(ticket._id) })
    }

    // ── One of mine ─────────────────────────────────────────────────────
    const tid = oidOrNull(id)
    const t = tid && await tickets.findOne({ _id: tid, requester_id: user._id })
    if (!t) throw httpError(404, 'Ticket not found.')

    if (req.method === 'GET') {
      const rows = await messages.find({ ticket_id: tid, is_internal: false }).sort({ message_created_at: 1 }).toArray()
      const lastRead = t.requester_last_read_at ? new Date(t.requester_last_read_at) : null
      // Support replies written since the last time this person opened the ticket are "new".
      const isNew = (m) => m.sender_role === 'super_admin' && (t.unread_by_requester ? !lastRead || new Date(m.message_created_at) > lastRead : false)
      const payload = rows.map((m) => ({
        id: String(m._id), from: m.sender_role === 'super_admin' ? 'support' : 'me', sender_role: m.sender_role, body: m.body, created_at: m.message_created_at, is_new: isNew(m),
        attachments: (m.attachments || []).map((a, i) => ({ index: i, file_name: a.file_name, file_type: a.file_type, size: a.file_size ? Number(a.file_size) : null })),
      }))
      if (t.unread_by_requester) {
        await tickets.updateOne({ _id: tid }, { $set: { unread_by_requester: false, requester_last_read_at: new Date() } })
        // The bell item for this ticket is read too.
        await db.collection('notifications').updateMany({ recipient_email: String(user.email).toLowerCase(), type: 'support', request_id: tid, read: false }, { $set: { read: true } })
      }
      const names = await branchNamesFor(db, [t])
      const patient = t.patient_id ? await db.collection('patients').findOne({ _id: t.patient_id }, { projection: { first_name: 1, last_name: 1 } }) : null
      const appointment = t.related_id && user.role === 'Patient' ? await db.collection('appointments').findOne({ _id: t.related_id }, { projection: { session_date: 1, start_time: 1 } }) : null
      const resolvedAt = t.resolved_at ? new Date(t.resolved_at) : null
      return res.status(200).json({
        ticket: {
          ...listShape(t, names), unread: false, source: t.source || null, context: t.context || null, urgency: t.urgency || null, resolved_at: t.resolved_at || null,
          patient_name: patient ? [patient.first_name, patient.last_name].filter(Boolean).join(' ') : null, appointment_label: appointment ? appointmentLabel(appointment) : null,
          can_reopen: displayStatus(t) === 'resolved' && t.status !== 'closed' && !!resolvedAt && Date.now() - resolvedAt.getTime() <= REOPEN_DAYS * DAY,
        },
        messages: payload,
      })
    }

    // ── Resolve / reopen ────────────────────────────────────────────────
    if (req.method === 'POST' && isStatus) {
      const action = req.body?.action
      const now = new Date()
      if (action === 'resolve') {
        if (displayStatus(t) === 'resolved') throw httpError(409, 'This ticket is already resolved.')
        await tickets.updateOne({ _id: tid }, { $set: { status: 'resolved', resolved_at: now, ticket_updated_at: now, unread_by_admin: true } })
      } else if (action === 'reopen') {
        if (t.status === 'closed') throw httpError(409, 'This ticket is closed. Please open a new ticket.')
        if (t.status !== 'resolved' || !t.resolved_at || Date.now() - new Date(t.resolved_at).getTime() > REOPEN_DAYS * DAY) throw httpError(409, `A ticket can be reopened within ${REOPEN_DAYS} days of resolving it. Please open a new ticket.`)
        await tickets.updateOne({ _id: tid }, { $set: { status: 'open', resolved_at: null, ticket_updated_at: now, last_message_at: now, unread_by_admin: true, last_reply_by: 'requester' } })
        for (const a of await superAdmins(db)) await notifyUser(db, { email: a.email, name: a.full_name, title: `Ticket ${t.ticket_no} reopened`, body: t.subject, link: `/admin/support-tickets?ticket=${t._id}`, ticketId: tid })
      } else throw httpError(400, 'Unknown action.')
      await audit(db, { user, action: action === 'resolve' ? 'ticket_resolved' : 'ticket_reopened', ip: ctx.ip, meta: { ticketNo: t.ticket_no }, description: `${action === 'resolve' ? 'Marked' : 'Reopened'} support ticket ${displayNo(t.ticket_no)}${action === 'resolve' ? ' as resolved' : ''}.` }).catch(() => {})
      return res.status(200).json({ ok: true })
    }

    // ── Reply ───────────────────────────────────────────────────────────
    if (req.method === 'POST' && isMessages) {
      if (!rateLimit(`support-reply:${user._id}`, 30, 3600000)) throw httpError(429, 'You are replying too quickly. Please wait a moment.')
      let body
      try { body = req.is('multipart/form-data') ? JSON.parse(String(req.body?.data || '{}')) : (req.body || {}) } catch { throw httpError(400, 'Could not read your reply.') }
      const text = cleanStr(body.body, 5000)
      const files = filesOf(req)
      if (!text && !files.length) throw httpError(400, 'Write a message first.')
      if (t.status === 'closed') throw httpError(409, 'This ticket is closed. Please open a new ticket.')
      if (t.status === 'resolved' && (!t.resolved_at || Date.now() - new Date(t.resolved_at).getTime() > REOPEN_DAYS * DAY)) throw httpError(409, 'This ticket was resolved more than 7 days ago. Please open a new ticket.')
      const attachments = []
      for (const f of files) attachments.push(await uploadAttachment(String(tid), f))
      const now = new Date()
      await messages.insertOne({ ticket_id: tid, sender_id: user._id, sender_role: senderRoleOf(user), body: text || '(attachment)', is_internal: false, ...(attachments.length ? { attachments } : {}), message_created_at: now })
      await tickets.updateOne({ _id: tid }, { $set: { unread_by_admin: true, last_message_at: now, ticket_updated_at: now, last_reply_by: 'requester', ...(t.status === 'resolved' ? { status: 'open', resolved_at: null } : {}) } })
      for (const a of await superAdmins(db)) await notifyUser(db, { email: a.email, name: a.full_name, title: `New reply on ${t.ticket_no}`, body: t.subject, link: `/admin/support-tickets?ticket=${t._id}`, ticketId: tid })
      return res.status(201).json({ ok: true })
    }
    throw httpError(405, 'Method not allowed')
  } catch (err) {
    if (!err.status || err.status >= 500) console.error('support error:', err.message)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not complete that request.', code: err.code })
  }
}
