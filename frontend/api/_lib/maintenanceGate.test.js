// The maintenance gate: who gets 503, who gets through, read-only test accounts, the failsafe and auto-expiry.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'

const audits = []
let caller = null // what peekSession returns
vi.mock('./mongo.js', () => ({ getDb: async () => fakeDb, getMongo: async () => {} }))
vi.mock('./noteAccess.js', () => ({ audit: async (db, entry) => { audits.push(entry) } }))
vi.mock('./brevo.js', () => ({ sendEmail: async () => {} }))
vi.mock('./session.js', () => ({ peekSession: async () => caller, getClientIp: () => '1.2.3.4' }))
vi.mock('./downtime.js', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, getCurrent: vi.fn(), getBypassMode: vi.fn(async () => 'readonly'), __actual: orig }
})

let fakeDb = {}
const downtime = await import('./downtime.js')
const { maintenanceGate } = await import('./maintenanceGate.js')
const actual = downtime.__actual

const HOUR = 3600000
const activeDt = (over = {}) => ({ _id: new ObjectId(), title: 'Update', message: 'Back soon.', status: 'active', startAt: new Date(Date.now() - HOUR), endAt: new Date(Date.now() + HOUR), audience: { owners: true, therapists: false, patients: false }, ...over })
const who = (role, extra = {}) => ({ session: { _id: new ObjectId() }, user: { _id: new ObjectId(), role, full_name: `${role} Test`, ...extra } })

function call({ method = 'GET', path = '/api/patient/home', query = {}, body = {} } = {}) {
  const res = {
    statusCode: 200, headers: {}, body: null, finish: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v }, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this },
    on(ev, fn) { if (ev === 'finish') this.finish = fn },
  }
  let passed = false
  return maintenanceGate({ method, path, query, body, headers: {} }, res, () => { passed = true }).then(() => ({ res, passed }))
}

describe('maintenance gate', () => {
beforeEach(() => {
  audits.length = 0
  caller = null
  delete process.env.MAINTENANCE_BYPASS_SUPERADMIN
  downtime.getCurrent.mockReset()
  downtime.getBypassMode.mockResolvedValue('readonly')
})

describe('while maintenance is active', () => {
  beforeEach(() => downtime.getCurrent.mockResolvedValue(activeDt()))

  it('answers 503 { maintenance, message, ends_at } to every normal role, even with a valid session and roles outside the audience', async () => {
    for (const role of [null, 'Therapist', 'Patient', 'Owner', 'Manager']) {
      caller = role ? who(role) : null
      const { res, passed } = await call()
      expect(passed).toBe(false)
      expect(res.statusCode).toBe(503)
      expect(res.body).toMatchObject({ maintenance: true, message: 'Back soon.' })
      expect(typeof res.body.ends_at).toBe('string')
    }
  })
  it('never reveals who is exempt in the 503', async () => {
    caller = who('Patient')
    const { res } = await call()
    expect(JSON.stringify(res.body)).not.toMatch(/bypass|exempt|test account/i)
  })
  it('keeps sign in, sign out, session refresh, status and health open for everyone', async () => {
    for (const path of ['/api/auth/login', '/api/auth/logout', '/api/auth/heartbeat', '/api/auth/verify-login-otp', '/api/maintenance/status', '/api/health']) {
      expect((await call({ method: path.includes('status') || path.includes('health') ? 'GET' : 'POST', path })).passed).toBe(true)
    }
    expect((await call({ path: '/api/system', query: { action: 'status' } })).passed).toBe(true)
    expect((await call({ path: '/api/system', query: { action: 'current' } })).res.statusCode).toBe(503)
    expect((await call({ method: 'POST', path: '/api/auth/signup' })).res.statusCode).toBe(503)
  })
  it('keeps public pictures loading (profile, patient, staff and game images are <img> reads with no token), reads only', async () => {
    const id = 'a'.repeat(32)
    for (const path of [`/api/profile-photos/${id}`, `/api/patient-photos/${id}`, `/api/employees/${id}/photo`, '/api/game-assets/abc']) {
      expect((await call({ path })).passed).toBe(true)
      expect((await call({ method: 'POST', path })).res.statusCode).toBe(503)
    }
  })
  it('lets a Super Admin through', async () => {
    caller = who('Super Admin')
    expect((await call({ method: 'POST', path: '/api/system', query: { action: 'end' } })).passed).toBe(true)
  })
  it('lets a test account through, marks it, and audits each write (Can make changes)', async () => {
    downtime.getBypassMode.mockResolvedValue('write')
    caller = who('Therapist', { maintenance_bypass: true })
    const read = await call()
    expect(read.passed).toBe(true)
    expect(read.res.headers['x-maintenance-bypass']).toBe('on')
    const id = new ObjectId().toHexString()
    const write = await call({ method: 'PATCH', path: `/api/notes/${id}` })
    expect(write.passed).toBe(true)
    write.res.finish()
    await new Promise((r) => setTimeout(r, 0))
    expect(audits[0]).toMatchObject({ action: 'maintenance_bypass_write', meta: { route: `PATCH /api/notes/${id}`, record_id: id, tag: 'during maintenance' } })
  })
  it('read-only mode: reads pass, writes get 423 { maintenance_readonly }', async () => {
    caller = who('Patient', { maintenance_bypass: true })
    expect((await call()).passed).toBe(true)
    const w = await call({ method: 'POST', path: '/api/appointments/create' })
    expect(w.passed).toBe(false)
    expect(w.res.statusCode).toBe(423)
    expect(w.res.body.maintenance_readonly).toBe(true)
  })
  it('ignores a forged maintenance_bypass in the request: only the stored flag counts', async () => {
    caller = who('Owner')
    const { res } = await call({ method: 'POST', path: '/api/profile', body: { maintenance_bypass: true }, query: { maintenance_bypass: 'true' } })
    expect(res.statusCode).toBe(503)
  })
  it('lets a view-as / module / sandbox session started by a Super Admin through, and keeps /api/super-admin/* open', async () => {
    caller = who('Patient')
    caller.session.scope = { kind: 'view_as', mode: 'readonly', actor_id: new ObjectId() }
    expect((await call()).passed).toBe(true)
    caller = who('Therapist')
    expect((await call({ path: '/api/super-admin/overview' })).passed).toBe(true)
  })
  it('the flag only works for the allowed roles', async () => {
    caller = who('Guardian', { maintenance_bypass: true })
    expect((await call()).res.statusCode).toBe(503)
  })
  it('honours the 5-minute grace of a session', async () => {
    caller = who('Patient')
    caller.session.downtime_grace_until = new Date(Date.now() + 60000)
    expect((await call()).passed).toBe(true)
  })
})

describe('when maintenance is not blocking', () => {
  it('passes everything when nothing is active, scheduled in the future, or past the auto-expiry', async () => {
    caller = who('Patient')
    for (const dt of [null, activeDt({ status: 'scheduled', startAt: new Date(Date.now() + HOUR) }), activeDt({ startAt: new Date(Date.now() + 60000) }), activeDt({ startAt: new Date(Date.now() - 4 * HOUR), endAt: new Date(Date.now() - 31 * 60000) })]) {
      downtime.getCurrent.mockResolvedValue(dt)
      expect((await call()).passed).toBe(true)
    }
  })
  it('fails open when the maintenance record cannot be read, and the failsafe lets a Super Admin in without reading it', async () => {
    downtime.getCurrent.mockRejectedValue(new Error('broken'))
    caller = who('Patient')
    expect((await call()).passed).toBe(true)
    process.env.MAINTENANCE_BYPASS_SUPERADMIN = 'true'
    caller = who('Super Admin')
    downtime.getCurrent.mockClear()
    expect((await call()).passed).toBe(true)
    expect(downtime.getCurrent).not.toHaveBeenCalled()
  })
})

describe('getCurrent', () => {
  it('auto-expires an active downtime 30 minutes after its planned end and warns in the Audit Logs', async () => {
    const dt = activeDt({ startAt: new Date(Date.now() - 5 * HOUR), endAt: new Date(Date.now() - 31 * 60000), createdBy: new ObjectId() })
    const updates = []
    fakeDb = { collection: () => ({ createIndex: async () => {}, findOne: async () => dt, updateOne: async (q, u) => { updates.push(u); return { modifiedCount: 1 } } }) }
    actual.invalidate()
    expect(await actual.getCurrent(fakeDb, { fresh: true })).toBeNull()
    expect(updates[0].$set).toMatchObject({ status: 'completed', autoExpired: true })
    expect(audits.find((a) => a.action === 'maintenance_auto_expired')).toBeTruthy()
  })
  it('still blocks inside the 30 minutes after the planned end', async () => {
    const dt = activeDt({ endAt: new Date(Date.now() - 10 * 60000) })
    expect(actual.accessFor(dt, { role: 'Therapist' }).access).toBe('blocked')
    expect(actual.accessFor(dt, { role: 'Super Admin' }).access).toBe('super')
  })
  it('the public status carries only active, title, start, end and message', async () => {
    fakeDb = { collection: () => ({ createIndex: async () => {}, findOne: async () => activeDt(), updateOne: async () => ({ modifiedCount: 0 }) }) }
    actual.invalidate()
    expect(Object.keys(await actual.publicMaintenanceStatus(fakeDb)).sort()).toEqual(['active', 'end', 'message', 'start', 'title'])
  })
})
})
