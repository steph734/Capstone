import { describe, it, expect } from 'vitest'
import { ObjectId } from 'mongodb'
import { staffDependents, staffDeleteVerdict, dependentsText } from './staffDirectory.js'

// A tiny in-memory database: countDocuments with equality on one field.
const fakeDb = (data) => ({ collection: (n) => ({ countDocuments: async (f) => (data[n] || []).filter((d) => Object.entries(f).every(([k, v]) => String(d[k]) === String(v))).length }) })
const id = new ObjectId()
const none = { appointments: 0, therapy_notes: 0, attendance: 0, leave_request: 0, patient_assign: 0 }
const archived = { _id: id, archived: true, status: 'active' }

describe('what hangs on a staff member', () => {
  it('counts appointments, notes, attendance, leave and assignments', async () => {
    const db = fakeDb({ appointments: [{ employee_id: id }, { employee_id: id }, { employee_id: new ObjectId() }], attendance: [{ employee: id }], therapy_notes: [], leave_request: [], patient_assign: [] })
    expect(await staffDependents(db, id)).toEqual({ ...none, appointments: 2, attendance: 1 })
  })
  it('reads naturally', () => expect(dependentsText({ ...none, appointments: 9, attendance: 1 })).toBe('9 appointments, 1 attendance record'))
})

describe('may a staff member be deleted for good?', () => {
  it('yes: archived and nothing linked', () => expect(staffDeleteVerdict(archived, none)).toMatchObject({ canDelete: true, reason: '' }))
  it('no unless archived first', () => expect(staffDeleteVerdict({ ...archived, archived: false }, none)).toMatchObject({ canDelete: false, reason: expect.stringMatching(/Archive this staff member first/) }))
  it('no while any history exists, whatever kind', () => {
    for (const k of Object.keys(none)) expect(staffDeleteVerdict(archived, { ...none, [k]: 1 }).canDelete).toBe(false)
    expect(staffDeleteVerdict(archived, { ...none, appointments: 9 }).reason).toMatch(/care history/)
  })
  it('never a terminated one', () => expect(staffDeleteVerdict({ ...archived, status: 'terminated' }, none).canDelete).toBe(false))
})
