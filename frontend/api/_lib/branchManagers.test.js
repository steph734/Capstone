// Owner on the main branch, Manager everywhere else: assigning, inviting, accepting and branch scoping.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'

const mail = vi.fn()
vi.mock('./brevo.js', () => ({ sendEmail: (...a) => mail(...a) }))
vi.mock('./adminBranches.js', () => ({ auditBranch: vi.fn() }))
const created = []
vi.mock('./models/user.js', () => ({ User: { create: async (doc) => { const user = { _id: new ObjectId(), ...doc }; created.push(user); store.users.push(user); return user } } }))

const M = await import('./branchManagers.js')
const { branchScope, scopedDb } = await import('./branchScope.js')
const { managerMayCall } = await import('./guard.js')

let store
const get = (d, path) => path.split('.').reduce((o, k) => o?.[k], d)
const same = (a, b) => String(a) === String(b)
const matches = (d, q) => Object.entries(q || {}).every(([k, v]) => {
  if (k === '$or') return v.some((s) => matches(d, s))
  if (k === '$and') return v.every((s) => matches(d, s))
  const val = get(d, k)
  if (v && typeof v === 'object' && !(v instanceof ObjectId) && !(v instanceof Date)) {
    return Object.entries(v).every(([op, arg]) => (op === '$in' ? arg.some((x) => same(x, val)) : op === '$ne' ? !same(val, arg) : op === '$exists' ? (val !== undefined) === arg : true))
  }
  return same(val, v)
})
function apply(d, u) {
  for (const [path, v] of Object.entries(u.$set || {})) { const ks = path.split('.'); let o = d; for (const k of ks.slice(0, -1)) o = o[k] ??= {}; o[ks.at(-1)] = v }
  for (const path of Object.keys(u.$unset || {})) delete d[path]
}
const db = {
  collection: (n) => {
    const rows = () => (store[n] ??= [])
    return {
      findOne: async (q) => rows().find((d) => matches(d, q)) || null,
      find: (q) => ({ toArray: async () => rows().filter((d) => matches(d, q)), sort() { return this }, limit() { return this } }),
      countDocuments: async (q) => rows().filter((d) => matches(d, q)).length,
      insertOne: async (d) => { rows().push(d) },
      updateOne: async (q, u) => { const d = rows().find((x) => matches(x, q)); if (d) apply(d, u); return { modifiedCount: d ? 1 : 0 } },
      deleteOne: async () => {},
    }
  },
}

const admin = { _id: new ObjectId(), role: 'Super Admin', full_name: 'Admin', email: 'admin@x.ph' }
const ctx = { db, user: admin, ip: 't', origin: 'https://app.test' }
let cebu, manila, main, ben, carla
beforeEach(() => {
  mail.mockReset().mockResolvedValue({})
  created.length = 0
  ben = { _id: new ObjectId(), role: 'Manager', status: 'Active', full_name: 'Ben', email: 'ben@x.ph', username: 'ben' }
  carla = { _id: new ObjectId(), role: 'Manager', status: 'Active', full_name: 'Carla', email: 'carla@x.ph', username: 'carla' }
  main = { _id: new ObjectId(), branch_name: 'Davao Main Branch', is_main: true, status: 'Active' }
  cebu = { _id: new ObjectId(), branch_name: 'Cebu', status: 'Active' }
  manila = { _id: new ObjectId(), branch_name: 'Manila', status: 'Draft' }
  store = { users: [admin, ben, carla], branchs: [main, cebu, manila], notifications: [] }
})
const tokenFromMail = () => mail.mock.calls.at(-1)[0].plain.match(/token=([\w-]+)/)[1]

describe('assigning a Manager', () => {
  it('sets both sides, blocks a second branch and the main branch', async () => {
    await M.assignManager(ctx, cebu, String(ben._id))
    expect(String(cebu.manager_user_id)).toBe(String(ben._id))
    expect(String(ben.branch_id)).toBe(String(cebu._id))
    await expect(M.assignManager(ctx, manila, String(ben._id))).rejects.toMatchObject({ status: 409, code: 'MANAGER_ALREADY_ASSIGNED' })
    await expect(M.assignManager(ctx, main, String(carla._id))).rejects.toMatchObject({ code: 'MAIN_BRANCH' })
  })
  it('replacing takes the old Manager\'s access away', async () => {
    await M.assignManager(ctx, cebu, String(ben._id))
    await M.assignManager(ctx, cebu, String(carla._id))
    expect(ben.branch_id).toBeUndefined()
    expect(String(carla.branch_id)).toBe(String(cebu._id))
  })
  it('removing moves an Active branch to Draft and keeps the account', async () => {
    await M.assignManager(ctx, cebu, String(ben._id))
    const out = await M.removeManager(ctx, cebu)
    expect(out.movedToDraft).toBe(true)
    expect(cebu.status).toBe('Draft')
    expect(ben.branch_id).toBeUndefined()
    expect(store.users).toContain(ben)
  })
})

describe('invites', () => {
  it('stores only the hash, creates no account, and resending kills the old link', async () => {
    await M.inviteManager(ctx, cebu, 'New@X.ph')
    const first = tokenFromMail()
    expect(cebu.manager_invite.email).toBe('new@x.ph')
    expect(JSON.stringify(cebu)).not.toContain(first)
    expect(created).toHaveLength(0)
    await M.resendInvite(ctx, cebu)
    await expect(M.inviteInfo(db, first)).rejects.toMatchObject({ status: 410 })
    expect((await M.inviteInfo(db, tokenFromMail())).branchName).toBe('Cebu')
  })
  it('refuses a used email, a second invite, and a branch with a Manager', async () => {
    await expect(M.inviteManager(ctx, cebu, 'ben@x.ph')).rejects.toMatchObject({ code: 'EMAIL_IN_USE' })
    await M.inviteManager(ctx, cebu, 'a@x.ph')
    await expect(M.inviteManager(ctx, cebu, 'b@x.ph')).rejects.toMatchObject({ code: 'INVITE_PENDING' })
    await M.assignManager(ctx, manila, String(ben._id))
    await expect(M.inviteManager(ctx, manila, 'c@x.ph')).rejects.toMatchObject({ code: 'HAS_MANAGER' })
  })
  it('accepting works once, makes a Manager of that branch; expired links are refused', async () => {
    await M.inviteManager(ctx, cebu, 'dee@x.ph')
    const token = tokenFromMail()
    const body = { token, full_name: 'Dee Cruz', username: 'dee', password: 'a'.repeat(64) }
    await expect(M.acceptInvite(db, body, { now: new Date(Date.now() + 8 * 86400000) })).rejects.toMatchObject({ status: 410 })
    await M.acceptInvite(db, body)
    expect(created[0]).toMatchObject({ role: 'Manager', email: 'dee@x.ph', status: 'Active', is_verified: true, failed_login_attempts: 0 })
    expect(String(created[0].branch_id)).toBe(String(cebu._id))
    expect(created[0].password).not.toBe('a'.repeat(64))
    expect(cebu.manager_invite).toBeUndefined()
    await expect(M.acceptInvite(db, { ...body, username: 'dee2' })).rejects.toMatchObject({ status: 410 })
  })
})

describe('branch scoping', () => {
  it('a Manager is locked to their branch; the Owner may choose', () => {
    const user = { role: 'Manager', branch_id: cebu._id }
    expect(String(branchScope(user, { headers: {} }))).toBe(String(cebu._id))
    expect(() => branchScope(user, { headers: { 'x-branch-scope': String(manila._id) } })).toThrow(/your own branch/)
    expect(() => branchScope({ role: 'Manager' }, { headers: {} })).toThrow(/not assigned/)
    expect(branchScope({ role: 'Owner' }, { headers: {} })).toBeNull()
    expect(String(branchScope({ role: 'Owner' }, { headers: { 'x-branch-scope': String(manila._id) } }))).toBe(String(manila._id))
  })
  it('reads only that branch, nothing from unknown collections, and never writes', async () => {
    const mine = { _id: new ObjectId(), branch_id: cebu._id }
    const other = { _id: new ObjectId(), branch_id: manila._id }
    store.employees = [mine, other]
    store.appointments = [{ _id: new ObjectId(), employee_id: mine._id, patient_id: 'p1' }, { _id: new ObjectId(), employee_id: other._id, patient_id: 'p2' }]
    store.patients = [{ _id: 'p1' }, { _id: 'p2' }]
    store.secrets = [{ _id: 1 }]
    const s = scopedDb(db, cebu._id)
    expect(await s.collection('appointments').find({}).toArray()).toHaveLength(1)
    expect((await s.collection('patients').find({}).toArray()).map((p) => p._id)).toEqual(['p1'])
    expect(await s.collection('appointments').findOne({ employee_id: other._id })).toBeNull()
    expect(await s.collection('secrets').find({}).toArray()).toHaveLength(0)
    await expect(s.collection('appointments').updateOne({}, {})).rejects.toMatchObject({ status: 403 })
  })
  it('a Manager reaches only the allowed routes', () => {
    for (const [m, p] of [['GET', '/api/owner/dashboard'], ['GET', '/api/employees'], ['POST', '/api/booking-flow'], ['GET', '/api/owner/reports/summary']]) expect(managerMayCall(m, p)).toBe(true)
    for (const [m, p] of [['POST', '/api/branch-managers'], ['GET', '/api/admin/branches'], ['POST', '/api/employees'], ['GET', '/api/owner/invoices'], ['GET', '/api/owner/expenses'], ['POST', '/api/owner/subscription/cancel'], ['GET', '/api/patients/therapist-list'], ['DELETE', '/api/employees/abc']]) expect(managerMayCall(m, p)).toBe(false)
  })
})
