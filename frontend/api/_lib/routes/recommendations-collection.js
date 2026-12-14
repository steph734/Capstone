import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { audit, employeeFor } from '../noteAccess.js'
import crypto from 'crypto'
import { sendEmail } from '../brevo.js'
import { recommendationEmail, recommendationSubject } from '../recommendationEmail.js'
import { getStreamServerClient, upsertStreamUser, patientStreamId, therapistStreamId } from '../stream/serverClient.js'
import { canonicalPatientId } from '../stream/identity.js'
import {
  SESSION_TYPES, SESSION_MODES, SEND_VIA, BOOK_WITHIN_DAYS, DEFAULT_BOOK_WITHIN, SERVICE_LABEL, expiryFor, DEFAULT_SESSION_FEE,
  oid, esc, publicBase, notify, hasUpcoming, hasOpenRecommendation, expireStale,
  ensureRecommendationIndexes, serializeRecommendation,
} from '../sessionRecommendations.js'

// GET  /api/recommendations  -> this therapist's recommendations, newest first
// POST /api/recommendations  { appointmentId, sessionType, sessionMode, durationMinutes, message, sendVia }
//
// A therapist recommends another session after completing one. Saved as
// 'Sent' with a 3-day expiry, then delivered to the guardian by chat, email
// and/or an in-app notification.
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    await getMongo()
    ensureRecommendationIndexes()
    const ctx = await requireSession(req, res, { roles: ['Therapist'] })
    if (!ctx) return
    const { db, user, ip } = ctx
    const employee = await employeeFor(db, user)
    if (!employee) return res.status(403).json({ error: 'No staff record is linked to this account.' })

    await expireStale(db).catch((err) => console.error('expireStale:', err.message))

    if (req.method === 'GET') {
      const appt = oid(String(req.query?.appointmentId || ''))
      const rows = await db.collection('session_recommendations').find({ therapist_id: employee._id, ...(appt ? { appointment_id: appt } : {}) }).sort({ created_at: -1 }).limit(200).toArray()
      return res.status(200).json({ recommendations: rows.map((r) => serializeRecommendation(r)) })
    }

    // ── create ──
    const body = req.body || {}
    const appointmentId = oid(String(body.appointmentId || ''))
    const sessionType = String(body.sessionType || '')
    const sessionMode = String(body.sessionMode || '')
    const durationMinutes = Number(body.durationMinutes)
    const message = String(body.message || '').trim()
    const bookWithin = body.bookWithin === undefined ? DEFAULT_BOOK_WITHIN : (body.bookWithin === null || body.bookWithin === 'none' ? null : String(body.bookWithin))
    if (bookWithin !== null && !BOOK_WITHIN_DAYS[bookWithin]) return res.status(400).json({ error: 'Choose how soon the parent should book.' })
    const sendVia = [...new Set((Array.isArray(body.sendVia) ? body.sendVia : []).filter((v) => SEND_VIA.includes(v)))]

    if (!appointmentId) return res.status(400).json({ error: 'Choose the completed session to follow up on.' })
    if (!SESSION_TYPES.includes(sessionType)) return res.status(400).json({ error: 'Choose Cognitive, Speech or Occupational.' })
    if (!SESSION_MODES.includes(sessionMode)) return res.status(400).json({ error: 'Choose In-Person or Online.' })
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 240) {
      return res.status(400).json({ error: 'Choose a valid session duration.' })
    }
    if (!message) return res.status(400).json({ error: 'Write a short message to the parent.' })
    if (message.length > 1000) return res.status(400).json({ error: 'The message can be at most 1000 characters.' })
    if (!sendVia.length) return res.status(400).json({ error: 'Choose at least one way to send it (Chat, Email or In-app).' })

    const appt = await db.collection('appointments').findOne({ _id: appointmentId })
    if (!appt || !appt.employee_id || String(appt.employee_id) !== String(employee._id)) {
      return res.status(403).json({ error: 'You can only recommend a follow-up to your own sessions.' })
    }
    if (appt.status !== 'Completed') return res.status(409).json({ error: 'Mark the session as completed first.' })
    if (!appt.patient_id) return res.status(409).json({ error: 'This session has no patient record to recommend for.' })
    // One open recommendation per appointment: sending again UPDATES it (and tells the parent again).
    const existing = await db.collection('session_recommendations').findOne({ appointment_id: appointmentId, status: 'Sent' })
    if (!existing) {
      if (await hasOpenRecommendation(db, appt.patient_id)) {
        return res.status(409).json({ error: 'This patient already has an open session recommendation.' })
      }
      if (await hasUpcoming(db, appt.patient_id)) {
        return res.status(409).json({ error: 'This patient already has an upcoming appointment.' })
      }
    }

    // The parent's login account (notifications, and the Stream chat identity, hang off it).
    let guardianUser = appt.booked_by ? await db.collection('users').findOne({ _id: appt.booked_by }, { projection: { email: 1, name: 1, full_name: 1 } }) : null
    if (!guardianUser && appt.contact_email) {
      guardianUser = await db.collection('users').findOne({ email: String(appt.contact_email).toLowerCase() }, { projection: { email: 1, name: 1, full_name: 1 } })
    }
    const guardianEmail = guardianUser?.email || appt.contact_email || null
    const therapistName = [employee.first_name, employee.last_name].filter(Boolean).join(' ') || 'Your therapist'
    const therapistRole = employee.specialty || appt.therapist_role || ''
    const sessionFee = DEFAULT_SESSION_FEE

    const now = new Date()
    const expiresAt = expiryFor(bookWithin, now)
    const token = existing?.public_token || crypto.randomBytes(18).toString('base64url')
    const base = {
      guardian_user_id: guardianUser?._id || null, session_type: sessionType, session_mode: sessionMode,
      duration_minutes: durationMinutes, session_fee: sessionFee, message, sent_via: sendVia, expires_at: expiresAt, updated_at: now,
    }
    const extras = { book_within: bookWithin, public_token: token, branch_id: employee.branch_id || null, snoozed_until: null }
    let recId
    if (existing) {
      recId = existing._id
      await db.collection('session_recommendations').updateOne({ _id: recId }, { $set: base }).catch(() => {})
      await db.collection('session_recommendations').updateOne({ _id: recId }, { $set: extras }).catch((e) => console.error('recommendation extras:', e.message))
    } else {
      const doc = { appointment_id: appointmentId, patient_id: appt.patient_id, therapist_id: employee._id, ...base, status: 'Sent', booked_appointment_id: null, created_at: now }
      try {
        recId = (await db.collection('session_recommendations').insertOne({ ...doc, ...extras })).insertedId
      } catch (err) {
        if (err.code !== 121) throw err // an older, stricter collection validator: save without the new fields
        recId = (await db.collection('session_recommendations').insertOne(doc)).insertedId
      }
    }
    const link = `/dashboard?recommendation=${token}`
    const branchDoc = employee.branch_id ? await db.collection('branchs').findOne({ _id: employee.branch_id }, { projection: { branch_name: 1, address: 1, city: 1 } }).catch(() => null) : null
    const branchLine = branchDoc?.branch_name ? `${branchDoc.branch_name}${branchDoc.city ? ` · ${branchDoc.city}` : ''}` : ''
    const firstName = String(appt.patient_name || 'your child').split(/\s+/)[0]
    const pickBy = bookWithin ? expiresAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }) : null

    const delivered = []
    const failed = {}

    if (sendVia.includes('in_app')) {
      if (guardianEmail) {
        await notify(db, {
          email: guardianEmail, type: 'session_recommendation', title: 'Another therapy session recommended',
          body: `${therapistName} recommends another session for ${firstName}.${pickBy ? ` Pick a date by ${pickBy}.` : ''}`, link, requestId: recId,
        })
        delivered.push('in_app')
      } else failed.in_app = 'No parent account found.'
    }

    if (sendVia.includes('email')) {
      try {
        if (!appt.contact_email && !guardianEmail) throw new Error('No parent email on file.')
        const to = appt.contact_email || guardianEmail
        const url = `${publicBase()}${link}`
        const { html, plain } = recommendationEmail({
          guardianName: appt.guardian_name, therapistName, firstName, message, serviceLabel: SERVICE_LABEL[sessionType] || sessionType,
          mode: sessionMode, durationMinutes, bookWithin, branchLine, url,
        })
        await sendEmail({ to, toName: appt.guardian_name || undefined, subject: recommendationSubject({ therapistName, firstName }), html, plain })
        await db.collection('session_recommendations').updateOne({ _id: recId }, { $set: { email_status: 'sent', sent_at: new Date() } }).catch(() => {})
        delivered.push('email')
      } catch (err) {
        console.error('recommendation email failed:', err.message)
        failed.email = err.message
        await db.collection('session_recommendations').updateOne({ _id: recId }, { $set: { email_status: 'failed' } }).catch(() => {})
      }
    }

    if (sendVia.includes('chat')) {
      try {
        const client = getStreamServerClient()
        const therapistId = therapistStreamId(employee._id)
        const guardianId = patientStreamId(await canonicalPatientId(appt.patient_id))
        await upsertStreamUser(client, { id: therapistId, name: therapistName, image: employee.profile_picture?.url || undefined, appRole: 'therapist' })
        await upsertStreamUser(client, { id: guardianId, name: appt.guardian_name || appt.patient_name || 'Guardian', appRole: 'patient' })
        const channel = client.channel('messaging', { members: [therapistId, guardianId].sort(), created_by_id: therapistId })
        await channel.create()
        await channel.sendMessage({
          text: message,
          user_id: therapistId,
          attachments: [{
            type: 'session_recommendation',
            recommendation_id: String(recId),
            title: 'Another therapy session recommended',
            from: `${therapistName}${therapistRole ? `, ${therapistRole}` : ''}`,
            session_type: sessionType, session_mode: sessionMode, duration_minutes: durationMinutes,
            session_fee: sessionFee, expires_at: expiresAt.toISOString(), link,
          }],
        })
        delivered.push('chat')
      } catch (err) {
        console.error('recommendation chat failed:', err.message)
        failed.chat = err.message
      }
    }

    if (!delivered.length) {
      // Nothing reached the parent — don't leave an open recommendation that blocks a retry.
      if (!existing) await db.collection('session_recommendations').updateOne({ _id: recId }, { $set: { status: 'Cancelled', updated_at: new Date() } })
      return res.status(502).json({ error: `Could not send the recommendation: ${Object.values(failed).join(' ')}`, failed })
    }
    await db.collection('session_recommendations').updateOne({ _id: recId }, { $set: { sent_via: delivered, updated_at: new Date() } })

    await audit(db, { user, action: 'session_recommendation_sent', patientId: appt.patient_id, ip, meta: { recommendationId: String(recId), appointmentId: String(appointmentId), sentVia: delivered } })

    const saved = await db.collection('session_recommendations').findOne({ _id: recId })
    return res.status(201).json({ ok: true, recommendation: serializeRecommendation(saved), delivered, failed })
  } catch (err) {
    console.error('recommendations error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not process the recommendation.' })
  }
}
