// /api/branches/:id/secretary   Owner and Super Admin only (the role is read from the session).
//   GET  -> { secretary, paymentVerification, candidates }     who is secretary now, and who can be picked
//   PUT  { employeeId: string | null, paymentVerification? }   assign, change or remove (null) the secretary
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { tooManyRequests } from '../rateLimit.js'
import * as S from '../branchSecretary.js'

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'PUT') { res.setHeader('Allow', 'GET, PUT'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Super Admin', 'Owner'], auditDenied: true })
    if (!ctx) return
    res.setHeader('Cache-Control', 'no-store')
    const branch = await S.findBranch(ctx.db, req.params?.id)
    if (req.method === 'GET') {
      return res.status(200).json({
        secretary: await S.secretaryView(ctx.db, branch), paymentVerification: S.modeOf(branch),
        candidates: await S.candidates(ctx.db, branch),
      })
    }
    if (await tooManyRequests(res, `branch-secretary:${ctx.user._id}`, { max: 40, windowMs: 10 * 60 * 1000, userId: ctx.user._id })) return
    const body = req.body || {}
    // Only these two fields are read. Branch, role and ids of the person never come from anywhere else.
    const out = await S.saveSecretary(ctx, branch, {
      employeeId: body.employeeId === undefined ? undefined : body.employeeId,
      mode: body.paymentVerification,
    })
    return res.status(200).json({ ok: true, ...out, paymentVerification: body.paymentVerification || S.modeOf(branch) })
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error('branches secretary:', err.message)
    return res.status(500).json({ error: 'Something went wrong. Please try again.' })
  }
}
