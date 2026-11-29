// /api/branch-managers?action=...   Super Admin and Owner only.
//   GET  branchManagerCandidates&branchId=     GET checkManagerEmail&email=
//   POST assignBranchManager { branchId, userId }      POST inviteBranchManager { branchId, email }
//   POST resendManagerInvite | cancelManagerInvite | removeBranchManager { branchId }
// /api/manager-invite   public, the emailed token is the proof:
//   GET ?token=  -> what the invite is for        POST { token, full_name, username, password } -> creates the Manager
import { getMongo, getDb } from '../mongo.js'
import { requireSession, getClientIp } from '../session.js'
import { tooManyRequests } from '../rateLimit.js'
import * as M from '../branchManagers.js'

const ACTIONS = {
  branchManagerCandidates: 'GET', checkManagerEmail: 'GET',
  assignBranchManager: 'POST', inviteBranchManager: 'POST', resendManagerInvite: 'POST', cancelManagerInvite: 'POST', removeBranchManager: 'POST',
}

function fail(res, err, label) {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.fields ? { fields: err.fields } : {}) })
  console.error(`${label}:`, err.message)
  return res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

export default async function handler(req, res) {
  const action = String(req.query?.action || '')
  const method = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null
  if (!method) return res.status(404).json({ error: 'Not found.' })
  if (req.method !== method) { res.setHeader('Allow', method); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    const session = await requireSession(req, res, { roles: ['Super Admin', 'Owner'], auditDenied: true })
    if (!session) return
    const ctx = { ...session, origin: req.headers.origin }
    const { db } = ctx
    res.setHeader('Cache-Control', 'no-store')
    if (action === 'branchManagerCandidates') return res.status(200).json({ candidates: await M.candidates(db, req.query.branchId) })
    if (action === 'checkManagerEmail') {
      const email = String(req.query.email || '').trim().toLowerCase()
      const valid = M.isEmail(email)
      const used = valid && Boolean(await db.collection('users').findOne({ $or: [{ email }, { username: email }] }, { projection: { _id: 1 } }))
      return res.status(200).json({ valid, available: valid && !used })
    }
    const branch = await M.findBranch(db, req.body?.branchId)
    if (action === 'resendManagerInvite' && await tooManyRequests(res, `invite-resend:${branch._id}`, { max: 1, windowMs: 60 * 1000, userId: ctx.user._id })) return
    if (await tooManyRequests(res, `branch-manager:${ctx.user._id}`, { max: 40, windowMs: 10 * 60 * 1000, userId: ctx.user._id })) return
    const run = {
      assignBranchManager: () => M.assignManager(ctx, branch, req.body?.userId),
      inviteBranchManager: () => M.inviteManager(ctx, branch, req.body?.email),
      resendManagerInvite: () => M.resendInvite(ctx, branch),
      cancelManagerInvite: () => M.cancelInvite(ctx, branch),
      removeBranchManager: () => M.removeManager(ctx, branch),
    }[action]
    return res.status(200).json({ ok: true, ...(await run()) })
  } catch (err) { return fail(res, err, `branch-managers ${action}`) }
}

export async function managerInvite(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  try {
    await getMongo()
    if (await tooManyRequests(res, `manager-invite:${getClientIp(req)}`, { max: 30, windowMs: 15 * 60 * 1000 })) return
    const db = await getDb()
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET') return res.status(200).json(await M.inviteInfo(db, String(req.query?.token || '')))
    return res.status(201).json({ ok: true, ...(await M.acceptInvite(db, req.body || {}, { ip: getClientIp(req) })) })
  } catch (err) { return fail(res, err, 'manager invite') }
}
