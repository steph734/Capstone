// Tests for the offline leave request, appointment change and badge scan handlers
// (run with:  npx vitest run api/_lib/syncRules.offlineActions.test.js).
// The existing routes are replaced by spies, so we test what the sync layer hands them and how it
// turns their answers into "ok" / "rejected" / "error".
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { ObjectId } from 'mongodb'

const routes = vi.hoisted(() => ({
  leave: vi.fn(), appt: vi.fn(), scan: vi.fn(),
}))
vi.mock('./routes/attendance-leave-requests.js', () => ({ default: (req, res) => routes.leave(req, res) }))
vi.mock('./routes/therapist-appointments.js', () => ({ default: (req, res) => routes.appt(req, res) }))
vi.mock('./routes/attendance-scan.js', () => ({ default: (req, res) => routes.scan(req, res) }))

const { applyEntry } = await import('./syncRules.js')

// Tiny stand-in for the "sync_applied" collection (upsert by _id).
const applied = new Map()
const db = {
  collection: (name) => {
    if (name !== 'sync_applied') throw new Error(`unexpected collection ${name}`)
    return {
      findOne: async (q) => applied.get(String(q._id)) || null,
      updateOne: async (q, u) => { if (!applied.has(String(q._id))) applied.set(String(q._id), { _id: q._id, ...u.$setOnInsert }); return {} },
    }
  },
}
const answer = (status, body = {}) => (req, res) => res.status(status).json(body)
const therapist = { db, role: 'Therapist', user: { email: 'tina@clinic.test' }, employee: { _id: new ObjectId() }, headers: { authorization: 'Bearer x' } }
const owner = { db, role: 'Owner', user: { email: 'olga@clinic.test' }, headers: { authorization: 'Bearer y' } }
const id = () => String(new ObjectId())

beforeEach(() => { applied.clear(); Object.values(routes).forEach((f) => f.mockReset()) })

describe('therapist leave request', () => {
  const entry = (extra = {}) => { const _id = id(); return { collection: 'leaveRequests', op: 'create', docId: _id, doc: { _id, leaveType: 'Sick Leave', startDate: '2026-12-10', endDate: '2026-12-11', reason: 'Flu', ...extra } } }

  it('files the request for the signed-in therapist (email comes from the session, not the device)', async () => {
    routes.leave.mockImplementation(answer(201, { id: 'x' }))
    expect(await applyEntry(therapist, entry({ email: 'someone-else@x.test' }))).toMatchObject({ status: 'ok' })
    expect(routes.leave.mock.calls[0][0]).toMatchObject({ method: 'POST', body: { email: 'tina@clinic.test', leaveType: 'Sick Leave', startDate: '2026-12-10', endDate: '2026-12-11' } })
  })
  it('a retry after a lost answer does not file a second request', async () => {
    routes.leave.mockImplementation(answer(201))
    const e = entry()
    await applyEntry(therapist, e)
    expect(await applyEntry(therapist, e)).toMatchObject({ status: 'ok' })
    expect(routes.leave).toHaveBeenCalledTimes(1)
  })
  it('a refusal (bad dates) is rejected with the server message, and is not remembered as done', async () => {
    routes.leave.mockImplementation(answer(400, { error: 'End date must be on or after the start date.' }))
    expect(await applyEntry(therapist, entry())).toMatchObject({ status: 'rejected', message: 'End date must be on or after the start date.' })
    expect(applied.size).toBe(0)
  })
  it('a server problem is temporary (the device retries)', async () => {
    routes.leave.mockImplementation(answer(500, { error: 'boom' }))
    expect(await applyEntry(therapist, entry())).toMatchObject({ status: 'error' })
  })
})

describe('therapist appointment changes', () => {
  const entry = (doc) => { const _id = id(); return { collection: 'appointmentChanges', op: 'create', docId: _id, doc: { _id, appointment_id: id(), ...doc } } }

  it('reschedule runs the existing route with the date and start', async () => {
    routes.appt.mockImplementation(answer(200, { ok: true }))
    const e = entry({ action: 'reschedule', date: '2026-12-20', start: '10:00' })
    expect(await applyEntry(therapist, e)).toMatchObject({ status: 'ok' })
    expect(routes.appt.mock.calls[0][0]).toMatchObject({ method: 'PATCH', params: { id: e.doc.appointment_id, action: 'reschedule' }, body: { date: '2026-12-20', start: '10:00' } })
  })
  it('a slot taken meanwhile comes back as a rejected change with the reason', async () => {
    routes.appt.mockImplementation(answer(409, { error: 'You already have a session at that time.', code: 'SLOT_TAKEN' }))
    expect(await applyEntry(therapist, entry({ action: 'reschedule', date: '2026-12-20', start: '10:00' }))).toMatchObject({ status: 'rejected', code: 'SLOT_TAKEN', message: 'You already have a session at that time.' })
  })
  it('a reschedule that already landed is not applied twice', async () => {
    routes.appt.mockImplementation(answer(200, { ok: true }))
    const e = entry({ action: 'reschedule', date: '2026-12-20', start: '10:00' })
    await applyEntry(therapist, e)
    routes.appt.mockImplementation(answer(422, { error: 'That is the current time. Choose another.' })) // what a second run would say
    expect(await applyEntry(therapist, e)).toMatchObject({ status: 'ok' })
    expect(routes.appt).toHaveBeenCalledTimes(1)
  })
  it('complete sends the remarks; an unknown action is refused without calling the route', async () => {
    routes.appt.mockImplementation(answer(200, {}))
    await applyEntry(therapist, entry({ action: 'complete', remarks: 'Great session' }))
    expect(routes.appt.mock.calls[0][0].body).toEqual({ remarks: 'Great session' })
    expect(await applyEntry(therapist, entry({ action: 'delete' }))).toMatchObject({ status: 'rejected', code: 'BAD_DATA' })
    expect(routes.appt).toHaveBeenCalledTimes(1)
  })
  it("another therapist's appointment is refused (the route answers 403)", async () => {
    routes.appt.mockImplementation(answer(403, { error: 'This appointment belongs to another therapist.', code: 'NOT_YOUR_APPOINTMENT' }))
    expect(await applyEntry(therapist, entry({ action: 'archive' }))).toMatchObject({ status: 'rejected' })
  })
})

describe('owner badge scans', () => {
  const entry = (doc) => { const _id = id(); return { collection: 'attendanceScans', op: 'create', docId: _id, doc: { _id, code: 'BRICKPATH-T-123456', ...doc } } }
  const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString()

  it('replays the scan with its real time', async () => {
    routes.scan.mockImplementation(answer(200, { type: 'Time In' }))
    const when = minutesAgo(90)
    expect(await applyEntry(owner, entry({ scanned_at: when }))).toMatchObject({ status: 'ok' })
    const req = routes.scan.mock.calls[0][0]
    expect(req.body).toEqual({ employee_id: 'BRICKPATH-T-123456' })
    expect(req._syncReplayAt.toISOString()).toBe(when)
  })
  it('a scan time in the future is clamped to now', async () => {
    routes.scan.mockImplementation(answer(200, {}))
    await applyEntry(owner, entry({ scanned_at: new Date(Date.now() + 3600000).toISOString() }))
    expect(routes.scan.mock.calls[0][0]._syncReplayAt.getTime()).toBeLessThanOrEqual(Date.now())
  })
  it('a scan older than 2 days is not logged automatically', async () => {
    expect(await applyEntry(owner, entry({ scanned_at: minutesAgo(60 * 49) }))).toMatchObject({ status: 'rejected', code: 'TOO_OLD' })
    expect(routes.scan).not.toHaveBeenCalled()
  })
  it('a repeated push logs once; a duplicate-scan refusal is reported, not retried', async () => {
    routes.scan.mockImplementation(answer(200, {}))
    const e = entry({ scanned_at: minutesAgo(5) })
    await applyEntry(owner, e); await applyEntry(owner, e)
    expect(routes.scan).toHaveBeenCalledTimes(1)
    routes.scan.mockImplementation(answer(409, { error: "You've already timed in today at 08:01 AM.", reason: 'duplicate' }))
    expect(await applyEntry(owner, entry({ scanned_at: minutesAgo(4) }))).toMatchObject({ status: 'rejected', message: "You've already timed in today at 08:01 AM." })
  })
  it('garbage input is refused', async () => {
    expect(await applyEntry(owner, entry({ scanned_at: 'not a date' }))).toMatchObject({ status: 'rejected', code: 'BAD_DATA' })
  })
})

describe('who may push what', () => {
  it('a therapist cannot push badge scans, and an owner cannot push appointment changes or leave requests', async () => {
    const scan = { collection: 'attendanceScans', docId: id(), doc: { _id: id(), code: 'BRICKPATH-T-123456', scanned_at: new Date().toISOString() } }
    expect(await applyEntry(therapist, scan)).toMatchObject({ status: 'rejected', code: 'NOT_ALLOWED' })
    const change = { collection: 'appointmentChanges', docId: id(), doc: { _id: id(), appointment_id: id(), action: 'archive' } }
    expect(await applyEntry(owner, change)).toMatchObject({ status: 'rejected', code: 'NOT_ALLOWED' })
    const leave = { collection: 'leaveRequests', docId: id(), doc: { _id: id(), leaveType: 'Sick Leave', startDate: '2026-12-10', endDate: '2026-12-10' } }
    expect(await applyEntry(owner, leave)).toMatchObject({ status: 'rejected', code: 'NOT_ALLOWED' })
    expect(await applyEntry({ ...therapist, role: 'Patient' }, leave)).toMatchObject({ status: 'rejected', code: 'NOT_ALLOWED' })
  })
})
