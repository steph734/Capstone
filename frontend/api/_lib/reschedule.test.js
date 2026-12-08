import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ObjectId } from 'mongodb'
import { requestReschedule, guardianOpen, guardianSlots, guardianTherapists, guardianConfirm, cancelRequest, expireDue, sendReminders, validateRequest, canRequest, openSlotsByDay, STATUS, COLL } from './reschedule.js'
import { requestEmail, icsFor, fmtRange } from './rescheduleEmails.js'

// A tiny in-memory database: just the operators this flow uses.
const same = (a, b) => (a instanceof ObjectId || b instanceof ObjectId) ? String(a) === String(b) : a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b
const test = (v, c) => {
  if (c && typeof c === 'object' && !(c instanceof Date) && !(c instanceof ObjectId) && !(c instanceof RegExp)) {
    return Object.entries(c).every(([op, x]) => op === '$in' ? x.some((y) => same(v, y)) : op === '$nin' ? !x.some((y) => same(v, y)) : op === '$ne' ? (Array.isArray(v) ? !v.includes(x) : !same(v, x)) : op === '$gt' ? v > x : op === '$gte' ? v >= x : op === '$lt' ? v < x : op === '$lte' ? v <= x : false)
  }
  return c === null ? v == null : same(v, c)
}
const match = (d, f) => Object.entries(f).every(([k, c]) => (k === '$or' ? c.some((x) => match(d, x)) : test(d[k], c)))
function fakeDb(seed) {
  const data = {}
  for (const [k, v] of Object.entries(seed)) data[k] = v
  return { data, collection(name) {
    const rows = (data[name] ||= [])
    const cursor = (list) => ({ sort(s) { const [k, dir] = Object.entries(s)[0]; return cursor([...list].sort((a, b) => (a[k] > b[k] ? 1 : -1) * dir)) }, limit: (n) => cursor(list.slice(0, n)), toArray: async () => list.map((x) => ({ ...x })) })
    return {
      findOne: async (f) => { const r = rows.find((d) => match(d, f)); return r ? { ...r } : null },
      find: (f = {}) => cursor(rows.filter((d) => match(d, f))),
      insertOne: async (doc) => { if (name === COLL && doc.status === 'open' && rows.some((r) => r.status === 'open' && same(r.appointment_id, doc.appointment_id))) throw Object.assign(new Error('dup'), { code: 11000 }); const _id = doc._id || new ObjectId(); rows.push({ ...doc, _id }); return { insertedId: _id } },
      updateOne: async (f, u, o = {}) => {
        let r = rows.find((d) => match(d, f))
        if (!r) { if (!o.upsert) return { matchedCount: 0, modifiedCount: 0 }; if (rows.some((d) => d._id === f._id)) throw Object.assign(new Error('dup'), { code: 11000 }); r = { _id: f._id }; rows.push(r) }
        Object.assign(r, u.$set || {}); for (const k of Object.keys(u.$unset || {})) delete r[k]
        for (const [k, v] of Object.entries(u.$addToSet || {})) r[k] = [...new Set([...(r[k] || []), v])]
        return { matchedCount: 1, modifiedCount: 1 }
      },
    }
  } }
}

const NOW = new Date('2026-12-08T01:00:00Z') // Tue Dec 8, 9:00 AM Manila
const empId = new ObjectId(), patientId = new ObjectId(), apptId = new ObjectId()
const therapist = { _id: new ObjectId(), role: 'Therapist', email: 'edward@t.ph' }
const guardian = { _id: new ObjectId(), role: 'Patient', email: 'maria@mail.ph' }
let db, send
const appt = () => db.data.appointments.find((a) => String(a._id) === String(apptId))
const request = () => db.data[COLL].at(-1)
const ask = (input = { reasonCode: 'emergency' }, now = NOW) => requestReschedule(db, { appt: { ...appt() }, user: therapist, input, now, send })

beforeEach(() => {
  send = vi.fn().mockResolvedValue({})
  db = fakeDb({
    appointments: [
      { _id: apptId, employee_id: empId, patient_id: patientId, patient_name: 'Ejayy Briones', contact_email: 'maria@mail.ph', session_date: new Date('2026-12-10T00:00:00Z'), start_time: '13:00', end_time: '14:00', session_type: 'Cognitive', status: 'Confirmed', payment_state: 'paid' },
      { _id: new ObjectId(), employee_id: empId, session_date: new Date('2026-12-14T00:00:00Z'), start_time: '11:00', end_time: '12:00', status: 'Confirmed' },
    ],
    patients: [{ _id: patientId, email: 'maria@mail.ph', guardian_first_name: 'Maria', guardian_last_name: 'Briones' }],
    employees: [{ _id: empId, first_name: 'Edward', last_name: 'Briones', email: 'edward@t.ph' }],
    slot_holds: [], notifications: [], users: [], auditlogs: [],
  })
})

describe('rules', () => {
  it('needs a reason, and a message for Other', () => {
    expect(validateRequest({}).error).toBeTruthy()
    expect(validateRequest({ reasonCode: 'other' }).error).toBeTruthy()
    expect(validateRequest({ reasonCode: 'other', message: 'x'.repeat(301) }).error).toBeTruthy()
    expect(validateRequest({ reasonCode: 'illness' }).value.message).toBe('')
  })
  it('allows only confirmed, future, unarchived sessions', () => {
    expect(canRequest(appt(), NOW)).toBe(true)
    for (const bad of [{ status: 'Completed' }, { status: 'Cancelled' }, { is_archived: true }, { session_date: new Date('2026-12-01T00:00:00Z') }]) expect(canRequest({ ...appt(), ...bad }, NOW)).toBe(false)
  })
  it('greys past days and Sundays, and marks taken times', () => {
    const out = openSlotsByDay({ days: ['2026-12-07', '2026-12-13', '2026-12-14'], appts: [{ day: '2026-12-14', start_time: '11:00', end_time: '12:00' }], records: new Map(), now: NOW })
    expect(out['2026-12-07']).toEqual([]); expect(out['2026-12-13']).toEqual([])
    expect(out['2026-12-14'].find((s) => s.start === '11:00').taken).toBe(true)
    expect(out['2026-12-14'].find((s) => s.start === '13:00').taken).toBe(false)
  })
  it('writes the email with the booking only, and a calendar file', () => {
    const m = requestEmail({ guardianName: 'Maria Briones', patientName: 'Ejayy Briones', therapistName: 'Edward Briones', service: 'Cognitive', place: 'Main Clinic', original: { date: '2026-12-10', start: '13:00', end: '14:00' }, reasonCode: 'emergency', message: '<b>Sorry</b>', link: 'https://x/y' })
    expect(m.subject).toBe("Please choose a new time for Ejayy's session on Dec 10")
    expect(m.html).toContain('<b>emergency</b>'); expect(m.html).toContain('Choose a new time'); expect(m.html).not.toContain('<b>Sorry</b>')
    expect(fmtRange('13:00', '14:00')).toBe('1:00 to 2:00 PM'); expect(fmtRange('11:00', '12:00')).toBe('11:00 AM to 12:00 PM')
    expect(icsFor({ id: '1', date: '2026-12-14', start: '13:00', end: '14:00', service: 'Cognitive', place: 'Main Clinic', therapistName: 'Edward' })).toContain('DTSTART:20261214T050000Z')
  })
})

describe('flow', () => {
  it('request, then the guardian picks a free time', async () => {
    const out = await ask()
    expect(out.email).toBe('sent'); expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0][0].to).toBe('maria@mail.ph')
    expect(appt().status).toBe(STATUS); expect(appt().payment_state).toBe('paid'); expect(request().token_hash).toHaveLength(64)
    await expect(ask()).rejects.toMatchObject({ code: 'ALREADY_OPEN' })

    const open = await guardianOpen(db, guardian, { now: NOW })
    expect(open.items[0].reason).toBe('Emergency'); expect(open.items[0].original.date).toBe('2026-12-10')
    expect((await guardianOpen(db, { _id: new ObjectId(), email: 'other@mail.ph' }, { now: NOW })).items).toEqual([])
    const id = open.items[0].id
    const slots = await guardianSlots(db, guardian, id, '2026-12', NOW)
    expect(slots.days['2026-12-14'].find((s) => s.start === '11:00').taken).toBe(true)

    await expect(guardianConfirm(db, guardian, id, { date: '2026-12-14', start: '11:00' }, { now: NOW, send })).rejects.toMatchObject({ code: 'SLOT_TAKEN' })
    const done = await guardianConfirm(db, guardian, id, { date: '2026-12-14', start: '13:00' }, { now: NOW, send })
    expect(done.next.date).toBe('2026-12-14')
    expect(appt()).toMatchObject({ status: 'Confirmed', start_time: '13:00', payment_state: 'paid' })
    expect(request()).toMatchObject({ status: 'completed', new_start: '13:00' }); expect(request().token_hash).toBeUndefined()
    expect(send.mock.calls.at(-1)[0].attachments[0].name).toBe('appointment.ics')
    await expect(guardianConfirm(db, guardian, id, { date: '2026-12-15', start: '13:00' }, { now: NOW, send })).rejects.toMatchObject({ code: 'CLOSED' })
  })
  it('fails safely when someone else holds the slot lock', async () => {
    await ask()
    db.data.slot_holds.push({ _id: `${empId}|2026-12-15|09:00`, appointment_id: new ObjectId(), expires_at: new Date('2027-01-01'), released: false })
    await expect(guardianConfirm(db, guardian, String(request()._id), { date: '2026-12-15', start: '09:00' }, { now: NOW, send })).rejects.toMatchObject({ code: 'SLOT_TAKEN' })
    expect(appt().status).toBe(STATUS)
  })
  it('cancel returns the session to its original time', async () => {
    await ask()
    await cancelRequest(db, { appt: { ...appt() }, user: therapist, now: NOW })
    expect(appt().status).toBe('Confirmed'); expect(request().status).toBe('cancelled')
  })
  it('reminds, expires, and allows a new request afterwards', async () => {
    await ask()
    const at = (days) => new Date(NOW.getTime() + days * 86400000)
    expect(await sendReminders(db, at(4.5), send)).toBe(1)
    expect(await sendReminders(db, at(4.6), send)).toBe(0)
    expect(await sendReminders(db, at(6.5), send)).toBe(1)
    expect(await expireDue(db, at(8), send)).toBe(1)
    expect(request().status).toBe('expired'); expect(appt().status).toBe(STATUS)
    await ask({ reasonCode: 'illness' }, at(1.5))
    expect(db.data[COLL].map((r) => r.status)).toEqual(['expired', 'open'])
  })
})

describe('same or different therapist', () => {
  const branch = new ObjectId(), otherBranch = new ObjectId()
  const maria = new ObjectId(), faraway = new ObjectId(), speech = new ObjectId()
  const person = (_id, first_name, extra = {}) => ({ _id, first_name, last_name: 'Santos', email: `${first_name.toLowerCase()}@t.ph`, position: 'Psychologist', status: 'active', branch_id: branch, ...extra })
  let id
  beforeEach(async () => {
    Object.assign(db.data.employees[0], { position: 'Occupational Therapist', branch_id: branch })
    db.data.employees.push(person(maria, 'Maria'), person(faraway, 'Faraway', { branch_id: otherBranch }), person(speech, 'Speech', { position: 'Speech Language Pathologist' }))
    appt().condition = 'SECRET-DIAGNOSIS'
    await ask()
    id = String(request()._id)
    send.mockClear()
  })
  const confirm = (body, extra = {}) => guardianConfirm(db, guardian, id, { date: '2026-12-14', start: '13:00', ...body }, { now: NOW, send, waitMs: 0, ...extra })
  const bells = (email) => db.data.notifications.filter((n) => n.recipient_email === email).map((n) => n.type)

  it('lists only other eligible therapists of the same branch, with nothing private', async () => {
    const { items } = await guardianTherapists(db, guardian, id, NOW)
    expect(items.map((t) => t.name)).toEqual(['Maria Santos'])
    expect(Object.keys(items[0]).sort()).toEqual(['id', 'name', 'nextOpen', 'photo', 'role'])
    for (const bad of [faraway, speech]) await expect(confirm({ therapistId: String(bad) })).rejects.toMatchObject({ code: 'THERAPIST_UNAVAILABLE' })
    expect(appt().status).toBe(STATUS)
  })
  it('shows that therapist\'s own open times, and approved leave closes the day', async () => {
    db.data.leave_request = [{ _id: new ObjectId(), employee: maria, status: 'approved', start_date: new Date('2026-12-15T00:00:00Z'), end_date: new Date('2026-12-16T00:00:00Z') }]
    const mine = await guardianSlots(db, guardian, id, '2026-12', NOW, String(maria))
    expect(mine.days['2026-12-14'].find((s) => s.start === '11:00').taken).toBe(false) // taken for Edward, free for Maria
    expect(mine.days['2026-12-15']).toEqual([]); expect(mine.days['2026-12-16']).toEqual([])
  })
  it('reassigns, keeps the original, and tells the new therapist without clinical details', async () => {
    const out = await confirm({ therapistId: String(maria) })
    expect(out).toMatchObject({ reassigned: true, therapistName: 'Maria Santos', originalTherapistName: 'Edward Santos'.replace('Santos', 'Briones') })
    expect(appt()).toMatchObject({ status: 'Confirmed', employee_id: maria, start_time: '13:00', original_employee_id: empId, original_start_time: '13:00', original_end_time: '14:00', payment_state: 'paid', reassigned_from: 'Edward Briones', reschedule_token_hash: null, reassign_email_status: 'sent' })
    expect(bells('maria@t.ph')).toEqual(['appointment_assigned', 'appointment_reassigned_note'])
    expect(bells('edward@t.ph')).toContain('reschedule_reassigned')
    const mail = send.mock.calls.map((c) => c[0]).find((m) => m.to === 'maria@t.ph')
    expect(mail.subject).toBe('New appointment assigned to you: Ejayy Briones, Mon Dec 14')
    expect(mail.plain).toContain('The original therapist, Edward Briones, was not available.')
    expect(mail.html + mail.plain).not.toContain('SECRET-DIAGNOSIS')
  })
  it('keeping the same therapist sends no assignment', async () => {
    const out = await confirm({})
    expect(out.reassigned).toBe(false)
    expect(appt()).toMatchObject({ employee_id: empId, original_employee_id: empId, reassigned_from: null })
    expect(db.data.notifications.some((n) => n.type === 'appointment_assigned')).toBe(false)
  })
  it('a failed email is recorded, and the in-app notification still shows', async () => {
    send.mockImplementation(async (m) => { if (m.to === 'maria@t.ph') throw new Error('smtp down') })
    await confirm({ therapistId: String(maria) })
    expect(appt().reassign_email_status).toBe('failed'); expect(appt().reassign_email_attempts).toBe(3)
    expect(bells('maria@t.ph')).toContain('appointment_assigned')
  })
  it('a slot taken in the meantime fails clearly and changes nothing', async () => {
    db.data.slot_holds.push({ _id: `${maria}|2026-12-14|13:00`, appointment_id: new ObjectId(), expires_at: new Date('2027-01-01'), released: false })
    await expect(confirm({ therapistId: String(maria) })).rejects.toMatchObject({ code: 'SLOT_TAKEN', message: 'That time was just taken, please pick another.' })
    expect(appt().status).toBe(STATUS); expect(String(appt().employee_id)).toBe(String(empId))
  })
})
