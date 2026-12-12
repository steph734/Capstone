import { describe, it, expect } from 'vitest'
import { ObjectId } from 'mongodb'
import { branchDependents, deleteVerdict } from './adminBranches.js'

// A tiny in-memory database: just find / countDocuments with equality and $in.
const matches = (d, f) => Object.entries(f).every(([k, c]) => (c && typeof c === 'object' && '$in' in c ? c.$in.some((x) => String(x) === String(d[k])) : String(d[k]) === String(c)))
const fakeDb = (data) => ({ collection: (n) => ({
  find: (f) => ({ toArray: async () => (data[n] || []).filter((d) => matches(d, f)) }),
  countDocuments: async (f) => (data[n] || []).filter((d) => matches(d, f)).length,
}) })

const branch = new ObjectId(), therapist = new ObjectId()
const archived = { _id: branch, status: 'Archived', branch_name: 'Cebu' }

describe('what depends on a branch', () => {
  it('counts therapists, their appointments, managers and leave requests', async () => {
    const db = fakeDb({
      employees: [{ _id: therapist, branch_id: branch }, { _id: new ObjectId(), branch_id: new ObjectId() }],
      appointments: [{ employee_id: therapist }, { employee_id: therapist }, { employee_id: new ObjectId() }],
      users: [{ branch_id: branch }], leave_request: [],
    })
    expect(await branchDependents(db, branch)).toEqual({ therapists: 1, appointments: 2, managers: 1, leaveRequests: 0 })
  })
  it('is all zeros for an unused branch', async () => {
    expect(await branchDependents(fakeDb({}), branch)).toEqual({ therapists: 0, appointments: 0, managers: 0, leaveRequests: 0 })
  })
})

describe('may it be deleted for good?', () => {
  const none = { therapists: 0, appointments: 0, managers: 0, leaveRequests: 0 }
  it('yes: archived, not main, nothing linked', () => expect(deleteVerdict(archived, none)).toMatchObject({ canDelete: true, reason: '' }))
  it('no while anything is linked, whatever it is', () => {
    for (const k of Object.keys(none)) expect(deleteVerdict(archived, { ...none, [k]: 1 }).canDelete).toBe(false)
    expect(deleteVerdict(archived, { ...none, therapists: 5, appointments: 26 }).reason).toMatch(/history/)
  })
  it('no unless archived, and never the main branch', () => {
    for (const status of ['Active', 'Draft', 'Under review', 'Declined']) expect(deleteVerdict({ ...archived, status }, none).canDelete).toBe(false)
    expect(deleteVerdict({ ...archived, is_main: true }, none)).toMatchObject({ canDelete: false, reason: 'The main branch cannot be deleted.' })
  })
})
