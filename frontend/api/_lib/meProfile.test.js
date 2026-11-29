// The Owner's profile save: a new email moves the sign-in email in `users`, and only with the password.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import bcrypt from 'bcryptjs'
import { ObjectId } from 'mongodb'

const state = {}
vi.mock('./mongo.js', () => ({ getMongo: async () => {}, getDb: async () => state.db }))
vi.mock('./session.js', () => ({ requireSession: async () => ({ db: state.db, user: state.user }), getClientIp: () => 'test', revokeSession: async () => {} }))
vi.mock('./rateLimit.js', () => ({ tooManyRequests: async () => false }))
vi.mock('./noteAccess.js', () => ({ audit: async () => {} }))

const { default: handler } = await import('./routes/me-profile.js')

let writes
const call = async (body) => {
  const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } }
  await handler({ method: 'PUT', body, headers: {} }, res)
  return res
}

beforeEach(async () => {
  writes = []
  state.user = { _id: new ObjectId(), email: 'owner@gmail.com', username: 'owner@gmail.com', role: 'Owner', full_name: 'Owner', password: await bcrypt.hash('digest', 4) }
  state.taken = false
  state.db = {
    collection: (name) => ({
      findOne: async () => (name === 'users' && state.taken ? { _id: new ObjectId() } : null),
      updateOne: async (q, u) => { writes.push([name, u.$set]) },
      updateMany: async (q, u) => { writes.push([name, u.$set]) },
    }),
  }
})
const userWrites = () => writes.filter(([n]) => n === 'users').map(([, s]) => s)

describe('PUT /api/me/profile (Owner email)', () => {
  it('changes users.email (and the matching username) when the password is right', async () => {
    const res = await call({ name: 'Owner', email: 'New@Clinic.com', passwordHash: 'digest' })
    expect(res.code).toBe(200)
    expect(res.body.profile.email).toBe('new@clinic.com')
    expect(userWrites()).toContainEqual(expect.objectContaining({ email: 'new@clinic.com', username: 'new@clinic.com' }))
    expect(writes).toContainEqual(['sessions', { email: 'new@clinic.com' }])
  })
  it('refuses a wrong or missing password and leaves the email alone', async () => {
    for (const passwordHash of ['wrong', undefined]) {
      const res = await call({ name: 'Owner', email: 'new@clinic.com', passwordHash })
      expect(res.code).toBe(422)
    }
    expect(userWrites().some((s) => s.email)).toBe(false)
  })
  it('refuses an email another account uses', async () => {
    state.taken = true
    const res = await call({ name: 'Owner', email: 'someone@clinic.com', passwordHash: 'digest' })
    expect(res.code).toBe(422)
    expect(userWrites().some((s) => s.email)).toBe(false)
  })
  it('saves the other details without asking for a password', async () => {
    const res = await call({ name: 'Stephen', email: 'owner@gmail.com', address: 'Davao', businessName: 'TherapyPro' })
    expect(res.code).toBe(200)
    expect(res.body.profile).toMatchObject({ address: 'Davao', businessName: 'TherapyPro' })
    expect(userWrites()).toContainEqual(expect.objectContaining({ full_name: 'Stephen' }))
  })
})
