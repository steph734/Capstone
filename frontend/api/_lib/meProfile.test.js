// Owner / Manager "My Profile": whitelist, forged ids, and the verify-by-link email change.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import bcrypt from 'bcryptjs'
import { ObjectId } from 'mongodb'

const mail = vi.fn()
vi.mock('./brevo.js', () => ({ sendEmail: (...a) => mail(...a) }))
vi.mock('./noteAccess.js', () => ({ audit: async () => {} }))
vi.mock('./session.js', () => ({ requireSession: async () => null, getClientIp: () => 't', revokeSession: async () => {} }))

const P = await import('./profile.js')
const { forged } = await import('./routes/profile.js')
const { validateProfile, imageSize } = await import('./profileRules.js')

let user, others, db
const apply = (d, u) => { Object.assign(d, u.$set || {}); for (const k of Object.keys(u.$unset || {})) delete d[k] }
beforeEach(async () => {
  mail.mockReset().mockResolvedValue({})
  user = { _id: new ObjectId(), role: 'Owner', email: 'owner@x.ph', username: 'owner@x.ph', full_name: 'Ana', password: await bcrypt.hash('digest', 4) }
  others = [{ _id: new ObjectId(), email: 'used@x.ph' }]
  db = { collection: (n) => ({
    findOne: async (q) => {
      if (n !== 'users') return null
      if (q.pending_email_token_hash) return user.pending_email_token_hash === q.pending_email_token_hash ? { ...user } : null
      if (q.$or) return others.find((o) => new RegExp(q.$or[0].email.$regex, 'i').test(o.email)) || null
      return { ...user }
    },
    updateOne: async (q, u) => {
      if (n !== 'users') return { modifiedCount: 1 }
      if (q.pending_email_token_hash && q.pending_email_token_hash !== user.pending_email_token_hash) return { modifiedCount: 0 }
      apply(user, u); return { modifiedCount: 1 }
    },
    updateMany: async () => {},
  }) }
})
const ctx = () => ({ db, user, origin: 'https://app.test' })
const token = () => mail.mock.calls[0][0].plain.match(/token=([\w-]+)/)[1]

describe('email change', () => {
  it('keeps the old email until the link is confirmed, and the link works once', async () => {
    await P.requestEmailChange(ctx(), { email: 'New@X.ph', passwordHash: 'digest' })
    expect(user.email).toBe('owner@x.ph')
    expect(user.pending_email).toBe('new@x.ph')
    const t = token()
    expect(JSON.stringify(user)).not.toContain(t)
    expect(await P.confirmEmailChange(db, t)).toEqual({ email: 'new@x.ph' })
    expect(user).toMatchObject({ email: 'new@x.ph', username: 'new@x.ph', is_verified: true })
    expect(user.pending_email).toBeUndefined()
    await expect(P.confirmEmailChange(db, t)).rejects.toMatchObject({ status: 410 })
  })
  it('refuses an expired link, a used address and a wrong password', async () => {
    await expect(P.requestEmailChange(ctx(), { email: 'used@x.ph', passwordHash: 'digest' })).rejects.toMatchObject({ code: 'EMAIL_IN_USE' })
    await expect(P.requestEmailChange(ctx(), { email: 'n@x.ph', passwordHash: 'wrong' })).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    expect(user.pending_email).toBeUndefined()
    await P.requestEmailChange(ctx(), { email: 'n@x.ph', passwordHash: 'digest' })
    await expect(P.confirmEmailChange(db, token(), { now: new Date(Date.now() + 25 * 3600 * 1000) })).rejects.toMatchObject({ status: 410 })
    expect(user.email).toBe('owner@x.ph')
  })
})

describe('what may be changed', () => {
  it('validates and whitelists by role', () => {
    expect(validateProfile({ full_name: 'A' }, 'Owner').fields.full_name).toBeTruthy()
    expect(validateProfile({ phone: '12345' }, 'Owner').fields.phone).toBeTruthy()
    expect(validateProfile({ phone: '+63 917 555 8888' }, 'Manager').fields).toEqual({})
    expect(validateProfile({ about: 'x'.repeat(301) }, 'Owner').fields.about).toBeTruthy()
    for (const key of ['business_name', 'about', 'email', 'role', 'password', 'branch_id']) expect(validateProfile({ [key]: 'x' }, 'Manager').fields[key]).toBeTruthy()
  })
  it('another user id or branch id is forged', () => {
    const me = { _id: new ObjectId(), branch_id: new ObjectId() }
    expect(forged({ query: {}, body: { user_id: String(new ObjectId()) } }, me)).toBe(true)
    expect(forged({ query: { branchId: String(new ObjectId()) } }, me)).toBe(true)
    expect(forged({ query: {}, body: { full_name: 'x', branch_id: String(me.branch_id) } }, me)).toBe(false)
  })
  it('the profile never carries a password or token hash', async () => {
    user.role = 'Manager'
    const seen = []
    const spy = { collection: (n) => ({ ...db.collection(n), findOne: async (q, o) => { if (n === 'users') seen.push(o?.projection); return n === 'users' ? { full_name: 'B', email: 'b@x.ph', role: 'Manager', _id: user._id } : null } }) }
    await P.getProfile(spy, user).catch(() => {})
    expect(seen[0]).toMatchObject({ password: 0, pending_email_token_hash: 0 })
  })
  it('reads PNG dimensions', () => {
    const png = Buffer.alloc(33); png.set([0x89, 0x50]); png.writeUInt32BE(640, 16); png.writeUInt32BE(480, 20)
    expect(imageSize(png)).toEqual({ width: 640, height: 480 })
  })
})
