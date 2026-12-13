import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { validateException, overlapsClosed, hoursText, closedPeriods, closedAt, affectedAppointments, COLL, MORNING, AFTERNOON } from './closures.js'
import { saveClosure, reopenDay, previewClosure } from './closuresApply.js'
import { dayState } from './routes/owner-calendar.js'
import { openSlotsByDay, STATUS, COLL as REQ } from './reschedule.js'

// A tiny in-memory database: only the operators this feature uses.
const same = (a, b) => (a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b)
const test = (v, c) => {
  if (c && typeof c === 'object' && !(c instanceof Date) && !(c instanceof ObjectId) && !(c instanceof RegExp)) {
    return Object.entries(c).every(([op, x]) => op === '$in' ? x.some((y) => same(v, y)) : op === '$nin' ? !x.some((y) => same(v, y)) : op === '$ne' ? (Array.isArray(v) ? !v.includes(x) : !same(v, x)) : op === '$gt' ? v > x : op === '$gte' ? v >= x : op === '$lt' ? v < x : op === '$lte' ? v <= x : false)
  }
  return c === null ? v == null : same(v, c)
}
const match = (d, f) => Object.entries(f).every(([k, c]) => (k === '$or' ? c.some((x) => match(d, x)) : test(d[k], c)))
function fakeDb(seed) {
  const data = { ...seed }
  return {
    data, client: null,
    listCollections: () => ({ toArray: async () => [{ name: COLL }] }),
    collection(name) {
      const rows = (data[name] ||= [])
      const cursor = (list) => ({ sort(s) { const [k, dir] = Object.entries(s)[0]; return cursor([...list].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * dir)) }, limit: (n) => cursor(list.slice(0, n)), toArray: async () => list.map((x) => ({ ...x })) })
      return {
        createIndex: async () => 'ok',
        findOne: async (f) => { const r = rows.find((d) => match(d, f)); return r ? { ...r } : null },
        find: (f = {}) => cursor(rows.filter((d) => match(d, f))),
        insertOne: async (doc) => { const _id = doc._id || new ObjectId(); rows.push({ ...doc, _id }); return { insertedId: _id } },
        updateOne: async (f, u, o = {}) => {
          let r = rows.find((d) => match(d, f))
          if (!r) {
            if (!o.upsert) return { matchedCount: 0, modifiedCount: 0 }
            r = { _id: new ObjectId(), ...Object.fromEntries(Object.entries(f).filter(([, v]) => !(v && typeof v === 'object' && !(v instanceof ObjectId) && !(v instanceof Date)))), ...(u.$setOnInsert || {}) }
            rows.push(r)
          }
          Object.assign(r, u.$set || {}); for (const k of Object.keys(u.$unset || {})) delete r[k]
          return { matchedCount: 1, modifiedCount: 1 }
        },
        deleteMany: async (f) => { const keep = rows.filter((d) => !match(d, f)); const n = rows.length - keep.length; rows.splice(0, rows.length, ...keep); return { deletedCount: n } },
      }
    },
  }
}

const NOW = new Date('2026-12-08T01:00:00Z') // Tue Dec 8, 9 AM Manila
const DAY = '2026-12-24'
const owner = { _id: new ObjectId(), role: 'Owner', email: 'owner@t.ph' }
const b1 = new ObjectId(), b2 = new ObjectId()
const e1 = new ObjectId(), e2 = new ObjectId()
const dayD = new Date(`${DAY}T00:00:00Z`)
const mk = (id, emp, start, end, status = 'Confirmed', extra = {}) => ({ _id: id, employee_id: emp, patient_id: new ObjectId(), patient_name: `Patient ${start}`, contact_email: `g${start.slice(0, 2)}@mail.ph`, session_date: dayD, start_time: start, end_time: end, session_type: 'Cognitive', status, payment_state: 'paid', ...extra })
let db, send, ids
const input = (o = {}) => ({ date: DAY, type: 'half_day', openFrom: MORNING.from, openTo: MORNING.to, branchIds: [String(b1)], reasonCode: 'holiday', reasonText: 'Christmas Eve, we close at noon.', ...o })
const appt = (id) => db.data.appointments.find((a) => String(a._id) === String(id))

beforeEach(() => {
  send = vi.fn().mockResolvedValue({})
  ids = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()]
  db = fakeDb({
    branchs: [{ _id: b1, branch_name: 'Bangkal Main', status: 'Active' }, { _id: b2, branch_name: 'Tacurong', status: 'Active' }],
    employees: [{ _id: e1, branch_id: b1, first_name: 'Edward', last_name: 'Briones', email: 'edward@t.ph' }, { _id: e2, branch_id: b2, first_name: 'Maria', last_name: 'Santos', email: 'maria@t.ph' }],
    appointments: [mk(ids[0], e1, '09:00', '10:00'), mk(ids[1], e1, '13:00', '14:00'), mk(ids[2], e1, '15:00', '16:00', 'Pending'), mk(ids[3], e2, '14:00', '15:00')],
    patients: [], availability_exceptions: [], reschedule_requests: [], notifications: [], slot_holds: [], therapist_availability: [], users: [], auditlogs: [],
  })
})

describe('rules', () => {
  const ok = input()
  it('accepts a good half day and a close', () => {
    expect(validateException(ok, { today: '2026-12-08' }).value.openTo).toBe('12:00')
    expect(validateException({ ...ok, type: 'closed' }, { today: '2026-12-08' }).value.type).toBe('closed')
  })
  it('rejects past days, Sundays, bad hours, a missing reason or branch, a long note', () => {
    const bad = (o) => validateException({ ...ok, ...o }, { today: '2026-12-08' }).error
    expect(bad({ date: '2026-12-07' })).toMatch(/passed/)
    expect(bad({ date: '2026-12-13' })).toMatch(/Sundays/) // Sunday
    expect(bad({ openFrom: '12:00', openTo: '09:00' })).toBeTruthy()
    expect(bad({ openFrom: '08:00', openTo: '08:30' })).toMatch(/1 hour/)
    expect(bad({ openFrom: '07:00' })).toMatch(/clinic day/)
    expect(bad({ openFrom: '08:15' })).toMatch(/30 minute/)
    expect(bad({ reasonCode: 'nope' })).toBeTruthy()
    expect(bad({ branchIds: [] })).toMatch(/branch/)
    expect(bad({ reasonText: 'x'.repeat(121) })).toMatch(/120/)
  })
  it('knows which times fall in the closed hours', () => {
    const ex = { type: 'half_day', open_from: '08:00', open_to: '12:00' }
    expect(overlapsClosed(ex, '09:00', '10:00')).toBe(false)
    expect(overlapsClosed(ex, '11:00', '12:00')).toBe(false)
    expect(overlapsClosed(ex, '13:00', '14:00')).toBe(true)
    expect(overlapsClosed({ type: 'closed' }, '09:00', '10:00')).toBe(true)
    expect(overlapsClosed(null, '09:00', '10:00')).toBe(false)
    expect(hoursText(ex)).toBe('Open 8:00 AM to 12:00 PM. Closed 12:00 PM to 5:00 PM.')
    expect(closedPeriods({ type: 'half_day', open_from: AFTERNOON.from, open_to: AFTERNOON.to })).toEqual([{ from: '08:00', to: '13:00' }])
  })
  it('draws the dot only when every branch agrees', () => {
    expect(dayState({ weeklyOff: true, exceptions: [], branchCount: 2, booked: false })).toBe('closed')
    expect(dayState({ weeklyOff: false, exceptions: [{ type: 'half_day' }, { type: 'half_day' }], branchCount: 2, booked: true })).toBe('half')
    expect(dayState({ weeklyOff: false, exceptions: [{ type: 'half_day' }], branchCount: 2, booked: true })).toBe('booked')
    expect(dayState({ weeklyOff: false, exceptions: [{ type: 'closed' }, { type: 'half_day' }], branchCount: 2, booked: false })).toBe('available')
    expect(dayState({ weeklyOff: false, exceptions: [{ type: 'closed' }], branchCount: 1, booked: true })).toBe('closed')
  })
})

describe('saving', () => {
  it('moves only the appointments in the closed hours to Reschedule Requested', async () => {
    const out = await saveClosure(db, { user: owner, input: input(), requestId: 'r1', send, now: NOW })
    expect(out.affected).toBe(2)
    expect(appt(ids[0]).status).toBe('Confirmed') // 9 AM is open
    expect(appt(ids[1]).status).toBe(STATUS)
    expect(appt(ids[2]).status).toBe(STATUS)
    expect(appt(ids[3]).status).toBe('Confirmed') // another branch
    expect(appt(ids[1]).reschedule_reason_code).toBe('clinic_closed')
    expect(appt(ids[1]).reschedule_requested_by).toBe('owner')
    expect(db.data[REQ]).toHaveLength(2)
    expect(db.data[REQ][0]).toMatchObject({ reason_code: 'clinic_closed', source: 'clinic_closure', status: 'open', previous_status: 'Confirmed' })
    expect(db.data[REQ][1].previous_status).toBe('Pending')
    expect(db.data[COLL]).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0][0].subject).toBe('Your appointment on Thu, Dec 24 needs a new time')
    expect(send.mock.calls[0][0].plain).not.toMatch(/diagnosis|condition/i)
    expect(db.data.notifications.some((n) => n.recipient_email === 'edward@t.ph')).toBe(true) // therapist notice
  })
  it('saving the same request twice emails nobody twice', async () => {
    await saveClosure(db, { user: owner, input: input(), requestId: 'same', send, now: NOW })
    const again = await saveClosure(db, { user: owner, input: input(), requestId: 'same', send, now: NOW })
    expect(again.duplicate).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    expect(db.data[REQ]).toHaveLength(2)
    expect(db.data[COLL]).toHaveLength(1)
  })
  it('closes a whole day for several branches', async () => {
    const out = await saveClosure(db, { user: owner, input: input({ type: 'closed', openFrom: null, openTo: null, branchIds: [String(b1), String(b2)] }), requestId: 'c', send, now: NOW })
    expect(out.affected).toBe(4)
    expect(db.data[COLL]).toHaveLength(2)
    expect(db.data.appointments.every((a) => a.status === STATUS)).toBe(true)
  })
  it('leaves appointments alone when the owner turns the switch off', async () => {
    const out = await saveClosure(db, { user: owner, input: input({ notify: false }), requestId: 'n', send, now: NOW })
    expect(out.affected).toBe(0)
    expect(send).not.toHaveBeenCalled()
    expect(appt(ids[1]).status).toBe('Confirmed')
  })
  it('refuses a branch that is not theirs, and past days', async () => {
    await expect(saveClosure(db, { user: owner, input: input({ branchIds: [String(new ObjectId())] }), send, now: NOW })).rejects.toMatchObject({ status: 403 })
    await expect(saveClosure(db, { user: owner, input: input({ date: '2026-12-01' }), send, now: NOW })).rejects.toMatchObject({ status: 422 })
    expect(db.data[COLL]).toHaveLength(0)
  })
  it('previews who is affected without changing anything', async () => {
    const out = await previewClosure(db, { ...input(), preview: true }, { user: owner })
    expect(out.affected.map((a) => a.time)).toEqual(['13:00', '15:00'])
    expect(appt(ids[1]).status).toBe('Confirmed')
  })
  it('editing the hours so a period opens again puts unanswered requests back', async () => {
    await saveClosure(db, { user: owner, input: input(), requestId: 'a', send, now: NOW })
    await saveClosure(db, { user: owner, input: input({ openFrom: '08:00', openTo: '16:00' }), requestId: 'b', send, now: NOW })
    expect(appt(ids[1]).status).toBe('Confirmed') // 1 PM is open again
    expect(appt(ids[2]).status).toBe('Pending') // 3 to 4 PM is open again, and it keeps the status it had
  })
})

describe('reopening', () => {
  it('restores unanswered requests and removes the exception', async () => {
    await saveClosure(db, { user: owner, input: input(), requestId: 'r', send, now: NOW })
    const out = await reopenDay(db, { user: owner, date: DAY, branchIds: [String(b1)], now: NOW })
    expect(out.restored).toBe(2)
    expect(appt(ids[1]).status).toBe('Confirmed')
    expect(appt(ids[2]).status).toBe('Pending')
    expect(db.data[COLL]).toHaveLength(0)
    expect(db.data[REQ].every((r) => r.status === 'cancelled')).toBe(true)
  })
  it('keeps appointments the patient already moved', async () => {
    await saveClosure(db, { user: owner, input: input(), requestId: 'r', send, now: NOW })
    db.data[REQ][0].status = 'completed' // the guardian already picked a new time
    Object.assign(appt(ids[1]), { status: 'Confirmed', start_time: '09:00' })
    const out = await reopenDay(db, { user: owner, date: DAY, branchIds: [String(b1)], now: NOW })
    expect(out.restored).toBe(1)
    expect(appt(ids[1]).start_time).toBe('09:00')
  })
})

describe('booking rules', () => {
  it('blocks closed times and allows open ones', async () => {
    await saveClosure(db, { user: owner, input: input(), requestId: 'r', send, now: NOW })
    expect(await closedAt(db, e1, dayD, '13:00', '14:00')).toBeTruthy()
    expect(await closedAt(db, e1, dayD, '09:00', '10:00')).toBeNull()
    expect(await closedAt(db, e2, dayD, '13:00', '14:00')).toBeNull() // another branch
  })
  it('slot lists for the reschedule picker skip closed hours', () => {
    const exceptions = new Map([[DAY, { type: 'half_day', open_from: '08:00', open_to: '12:00' }]])
    const out = openSlotsByDay({ days: [DAY], appts: [], records: new Map(), now: NOW, exceptions })
    expect(out[DAY].map((s) => s.start)).toEqual(['08:00', '09:00', '10:00', '11:00'])
    expect(openSlotsByDay({ days: [DAY], appts: [], records: new Map(), now: NOW, exceptions: new Map([[DAY, { type: 'closed' }]]) })[DAY]).toEqual([])
  })
  it('affected list ignores unpaid holds and archived rows', async () => {
    Object.assign(appt(ids[1]), { is_archived: true })
    Object.assign(appt(ids[2]), { payment_state: 'awaiting_payment' })
    const rows = await affectedAppointments(db, { employeeIds: [e1], date: DAY, ex: { type: 'closed' } })
    expect(rows.map((r) => r.start_time)).toEqual(['09:00'])
  })
})
