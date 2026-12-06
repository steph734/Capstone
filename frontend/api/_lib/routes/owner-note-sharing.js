// GET/PATCH /api/owner/note-sharing -> the clinic setting "Allow clinical content in email" (off by default).
// While it is off, therapists can only send a secure link; "Text in email" is disabled in the Share modal and refused by the server.
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { audit } from '../noteAccess.js'

export default async function handler(req, res) {
  if (!['GET', 'PATCH'].includes(req.method)) { res.setHeader('Allow', 'GET, PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Owner', 'Super Admin'], auditDenied: true })
    if (!ctx) return
    const { db, user, ip } = ctx
    const col = db.collection('clinic_settings')
    const current = async () => (await col.findOne({ _id: 'clinic' }, { projection: { allow_clinical_email: 1 } }))?.allow_clinical_email === true
    if (req.method === 'GET') return res.status(200).json({ allowClinicalEmail: await current() })
    if (typeof req.body?.allowClinicalEmail !== 'boolean') return res.status(400).json({ error: 'Choose on or off.' })
    const next = req.body.allowClinicalEmail
    const before = await current()
    await audit(db, { user, action: 'note_sharing_setting', ip, meta: { before, after: next }, description: `${user.role} turned clinical content in email ${next ? 'on' : 'off'}` })
    await col.updateOne({ _id: 'clinic' }, { $set: { allow_clinical_email: next, updated_at: new Date() } }, { upsert: true })
    return res.status(200).json({ allowClinicalEmail: next })
  } catch (err) {
    console.error('owner/note-sharing error:', err)
    return res.status(err.status || 500).json({ error: 'Could not save that setting.' })
  }
}
