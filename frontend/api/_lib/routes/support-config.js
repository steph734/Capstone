// GET /api/support/config -> what the Help & Support page needs for the signed-in role (see supportConfig.js):
//   { config: { support: { online, replyHours }, topics, tip, contact?, faq? }, options: { branches?, branch?, patients?, appointments? } }
// PUT /api/support/config (Super Admin) -> saves overrides in `support_settings` { support, contact, tips, topics, faq }.
// Only this person's own patients / appointments are listed in `options`.
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { employeeFor } from '../noteAccess.js'
import { cleanStr } from '../support.js'
import { loadSupportConfig, configForRole, supportOptions } from '../supportConfig.js'

export default async function handler(req, res) {
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: req.method === 'PUT' ? ['Super Admin'] : ['Owner', 'Therapist', 'Patient'], idle: false })
    if (!ctx) return
    const { db, user } = ctx
    res.setHeader('Cache-Control', 'no-store')

    if (req.method === 'PUT') {
      const b = req.body || {}
      const set = { updated_at: new Date() }
      if (b.support && typeof b.support === 'object') {
        const hours = Number(b.support.replyHours)
        if (b.support.online !== undefined) set['support.online'] = b.support.online === true
        if (Number.isFinite(hours) && hours > 0 && hours <= 72) set['support.replyHours'] = hours
      }
      if (b.contact && typeof b.contact === 'object') {
        if (typeof b.contact.phone === 'string') set['contact.phone'] = cleanStr(b.contact.phone, 40)
        if (typeof b.contact.email === 'string') set['contact.email'] = cleanStr(b.contact.email, 120)
      }
      await db.collection('support_settings').updateOne({ _id: 'support' }, { $set: set }, { upsert: true })
      return res.status(200).json({ ok: true })
    }
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET, PUT'); return res.status(405).json({ error: 'Method not allowed' }) }

    const employee = user.role === 'Therapist' ? await employeeFor(db, user) : null
    const [cfg, options] = await Promise.all([loadSupportConfig(db), supportOptions(db, user, employee)])
    return res.status(200).json({ config: configForRole(cfg, user.role), options })
  } catch (err) {
    console.error('support config error:', err.message)
    return res.status(500).json({ error: 'Could not load Help & Support.' })
  }
}
