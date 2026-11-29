import { ObjectId } from 'mongodb'
import { getMongo } from '../mongo.js'
import { requireSession } from '../session.js'
import { branchScope } from '../branchScope.js'
import { buildOwnerDashboard, branchList } from '../ownerDashboard.js'

const TTL_MS = 30 * 1000
const cache = new Map() // per server instance, per scope

// GET /api/owner/dashboard?branchId=<id|all>        everything on the dashboard (Owner, or a Manager for their branch)
// GET /api/owner/dashboard?view=branches            the branch switcher list (a Manager only gets their own)
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Owner', 'Manager'] })
    if (!ctx) return
    const { db, user } = ctx
    const asked = typeof req.query?.branchId === 'string' ? req.query.branchId : ''
    // The query wins over the switcher header. "all" from a Manager is ignored; another branch's id is refused.
    const scope = branchScope(user, { headers: asked ? { 'x-branch-scope': asked === 'all' ? '' : asked } : req.headers })
    res.setHeader('Cache-Control', 'private, no-store')

    if (req.query?.view === 'branches') {
      const items = await branchList(db)
      return res.json({ branches: user.role === 'Manager' ? items.filter((b) => b.id === String(scope)) : items })
    }
    if (asked && asked !== 'all' && user.role === 'Owner' && !(ObjectId.isValid(asked) && await db.collection('branchs').findOne({ _id: new ObjectId(asked) }, { projection: { _id: 1 } }))) {
      return res.status(404).json({ error: 'Branch not found.', code: 'NOT_FOUND' })
    }
    const key = `${user.role}|${scope || 'all'}`
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < TTL_MS) return res.json(hit.data)
    const data = await buildOwnerDashboard(db, { branchId: scope, includeBranches: user.role === 'Owner' && !scope })
    if (cache.size > 100) cache.clear()
    cache.set(key, { at: Date.now(), data })
    return res.json(data)
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error('owner dashboard error:', err)
    return res.status(500).json({ error: 'Could not load the dashboard.' })
  }
}
