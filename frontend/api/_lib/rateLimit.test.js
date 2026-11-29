// Rate-limit counters share `login_attempts` with the sign-in attempts (npx vitest run api/_lib/rateLimit.test.js).
// In-memory stand-in for MongoDB, so nothing touches the real database.
import { describe, expect, it, vi } from 'vitest'

const calls = { collections: [], docs: new Map() }
vi.mock('./mongo.js', () => ({
  getDb: async () => ({
    collection: (name) => {
      calls.collections.push(name)
      return {
        createIndex: async () => {},
        findOneAndUpdate: async ({ _id }, u) => {
          const doc = calls.docs.get(_id) || { _id, count: 0, ...u.$setOnInsert }
          doc.count += u.$inc.count
          calls.docs.set(_id, doc)
          return doc
        },
      }
    },
  }),
}))
const { tooManyRequests } = await import('./rateLimit.js')

const response = () => {
  const res = { code: 0, setHeader() {}, status(c) { res.code = c; return { json() {} } } }
  return res
}

describe('rate limit counters in login_attempts', () => {
  it('uses the shared collection, marks the row, links the user and never sets `success`', async () => {
    await tooManyRequests(response(), 'sign:u1', { max: 2, windowMs: 60000, userId: 'u1' })
    const doc = [...calls.docs.values()].at(-1)
    expect(calls.collections.at(-1)).toBe('login_attempts')
    expect(doc).toMatchObject({ kind: 'rate_limit', userId: 'u1', count: 1 })
    expect(doc.expires_at).toBeInstanceOf(Date)
    expect(doc).not.toHaveProperty('success')
    expect(doc).not.toHaveProperty('createdAt') // so the 7-day sign-in expiry does not apply to counters
  })
  it('adds no user link when there is no user, and still blocks past the limit', async () => {
    const res = response()
    expect(await tooManyRequests(res, 'login-ip:1.2.3.4', { max: 1, windowMs: 60000 })).toBe(false)
    expect(await tooManyRequests(res, 'login-ip:1.2.3.4', { max: 1, windowMs: 60000 })).toBe(true)
    expect(res.code).toBe(429)
    expect([...calls.docs.values()].at(-1)).not.toHaveProperty('userId')
  })
})
