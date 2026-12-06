import { describe, it, expect } from 'vitest'
import { queryStaff, staffRow, staffCounts, orderApplications, validateStaffEdit, parsePhone, formatPhone, applicationStatus } from './staffDirectory.js'

const emp = (n, o = {}) => ({ _id: `id${n}`, first_name: o.f, last_name: o.l, status: 'active', specialty: o.s || 'Speech Therapist', hired_at: o.h || null, employee_id: `T-${n}`, ...o.extra })
const rows = [
  staffRow(emp(1, { f: 'Andrew', l: 'Lopez', h: '2026-12-01T00:00:00+08:00' }), { branchName: 'Main' }),
  staffRow(emp(2, { f: 'Ángel', l: 'Briones', h: '2026-01-15T00:00:00+08:00' }), { branchName: 'North' }),
  staffRow(emp(3, { f: 'Alvrine', l: 'Santiago' }), { branchName: 'Main', verified: false }),
  staffRow(emp(4, { f: 'Hanna', l: 'Lea', h: '2026-11-12T00:00:00+08:00', extra: { archived: true } }), { branchName: 'Main' }),
  staffRow(emp(5, { f: 'Zed', l: 'Cruz', h: '2026-06-01T00:00:00+08:00', extra: { status: 'terminated' } }), { branchName: 'Main' }),
]

describe('staffRow', () => {
  it('has no hire date while pending setup, and shows the right chip', () => {
    expect(rows[2].dateHired).toBeNull()
    expect(rows[2].status).toBe('Pending setup')
    expect(rows[3].status).toBe('Archived')
    expect(rows[4].status).toBe('Terminated')
    expect(rows[0].dateHired).toBe('2026-12-01')
  })
})

describe('queryStaff', () => {
  it('"All" hides archived and terminated; tabs pick them', () => {
    expect(queryStaff(rows, {}).total).toBe(3)
    expect(queryStaff(rows, { status: 'Archived' }).items.map((r) => r.firstName)).toEqual(['Hanna'])
    expect(queryStaff(rows, { status: 'Terminated' }).items.map((r) => r.firstName)).toEqual(['Zed'])
    expect(queryStaff(rows, { status: 'Active' }).total).toBe(2)
  })
  it('sorts accent-insensitively by first and last name', () => {
    expect(queryStaff(rows, { sort: 'firstName_asc' }).items.map((r) => r.firstName)).toEqual(['Alvrine', 'Andrew', 'Ángel'])
    expect(queryStaff(rows, { sort: 'firstName_desc' }).items.map((r) => r.firstName)).toEqual(['Ángel', 'Andrew', 'Alvrine'])
    expect(queryStaff(rows, { sort: 'lastName_asc' }).items.map((r) => r.lastName)).toEqual(['Briones', 'Lopez', 'Santiago'])
  })
  it('sorts by date hired with no-date staff last in both directions', () => {
    expect(queryStaff(rows, { sort: 'hired_desc' }).items.map((r) => r.firstName)).toEqual(['Andrew', 'Ángel', 'Alvrine'])
    expect(queryStaff(rows, { sort: 'hired_asc' }).items.map((r) => r.firstName)).toEqual(['Ángel', 'Andrew', 'Alvrine'])
  })
  it('filters by hire date range (inclusive), branch and text', () => {
    expect(queryStaff(rows, { hiredFrom: '2026-12-01', hiredTo: '2026-12-31' }).items.map((r) => r.firstName)).toEqual(['Andrew'])
    expect(queryStaff(rows, { hiredFrom: '2026-01-15', hiredTo: '2026-01-15' }).total).toBe(1)
    expect(queryStaff(rows, { branch: 'North' }).total).toBe(1)
    expect(queryStaff(rows, { q: 'angel' }).total).toBe(1)
    expect(queryStaff(rows, { q: 'speech' }).total).toBe(3)
  })
  it('rejects a backwards or malformed range', () => {
    expect(queryStaff(rows, { hiredFrom: '2026-12-10', hiredTo: '2026-12-01' }).error).toMatch(/cannot be after/)
    expect(queryStaff(rows, { hiredFrom: 'nope' }).error).toMatch(/not a valid/)
  })
  it('pages and clamps', () => {
    const many = Array.from({ length: 17 }, (_, i) => staffRow(emp(i + 10, { f: `N${String(i).padStart(2, '0')}`, l: 'X', h: '2026-01-01T00:00:00+08:00' }), { branchName: 'Main' }))
    const p3 = queryStaff(many, { page: 3, limit: 6 })
    expect(p3).toMatchObject({ total: 17, pages: 3, page: 3 })
    expect(p3.items).toHaveLength(5)
    expect(queryStaff(many, { page: 99, limit: 6 }).page).toBe(3)
  })
})

describe('staffCounts', () => {
  it('counts tabs and specialties', () => {
    expect(staffCounts(rows, 5)).toMatchObject({ total: 3, active: 2, forReview: 5, terminated: 1, archived: 1, specialties: 1 })
  })
})

describe('orderApplications', () => {
  it('puts ready applicants first, oldest first, then the others newest first', () => {
    const list = [
      { id: 'a', status: 'invited', appliedOn: '2026-12-04' }, { id: 'b', status: 'documents_received', appliedOn: '2026-12-02' },
      { id: 'c', status: 'uploading', appliedOn: '2026-12-05' }, { id: 'd', status: 'documents_received', appliedOn: '2026-12-01' },
    ]
    expect(orderApplications(list).map((a) => a.id)).toEqual(['d', 'b', 'c', 'a'])
  })
})

describe('applicationStatus', () => {
  it('falls back to the stored documents for older hires', () => {
    expect(applicationStatus({ documents: { ptr: '1', prc: '2', diploma: '3', id: '4' } })).toBe('documents_received')
    expect(applicationStatus({ documents: { ptr: '1' } })).toBe('invited')
    expect(applicationStatus({ onboarding_status: 'needs_reupload' })).toBe('needs_reupload')
  })
})

describe('phone', () => {
  it('accepts Philippine mobiles and formats them', () => {
    expect(parsePhone('0917 555 0142')).toEqual({ country_code: '+63', number: '9175550142' })
    expect(parsePhone('+63 917 555 0142')).toEqual({ country_code: '+63', number: '9175550142' })
    expect(parsePhone('12345')).toBeNull()
    expect(formatPhone({ country_code: '+63', number: '9175550142' })).toBe('0917 555 0142')
  })
})

describe('validateStaffEdit', () => {
  const cur = { first_name: 'Andrew', last_name: 'Lopez', email: 'a@x.ph', status: 'active', specialty: 'Speech Therapist', hired_at: new Date('2026-12-01T00:00:00+08:00'), branch_id: 'b1', phone: { country_code: '+63', number: '9175550142' } }
  const ok = { branchIds: ['b1', 'b2'], today: '2026-12-06' }
  it('refuses fields outside the allowlist', () => {
    expect(validateStaffEdit({ documents: {} }, cur, ok)).toMatchObject({ status: 400 })
    expect(validateStaffEdit({ employeeId: 'T-1' }, cur, ok).error).toMatch(/employeeId/)
    expect(validateStaffEdit({ password: 'x' }, cur, ok).status).toBe(400)
  })
  it('reports what changed from and to', () => {
    const r = validateStaffEdit({ firstName: 'Andy', lastName: 'Lopez', specialty: 'Physical Therapist' }, cur, ok)
    expect(r.changes).toEqual([{ field: 'firstName', from: 'Andrew', to: 'Andy' }, { field: 'specialty', from: 'Speech Therapist', to: 'Physical Therapist' }])
    expect(validateStaffEdit({ firstName: 'Andrew' }, cur, ok).changes).toEqual([])
  })
  it('validates required fields, email, phone, dates, branch', () => {
    const r = validateStaffEdit({ firstName: ' ', email: 'nope', phone: '123', dateHired: '2027-01-01', branchId: 'zz', specialty: 'Wizard' }, cur, ok)
    expect(Object.keys(r.fields).sort()).toEqual(['branchId', 'dateHired', 'email', 'firstName', 'phone', 'specialty'])
  })
  it('flags an email change', () => {
    expect(validateStaffEdit({ email: 'NEW@x.ph' }, cur, ok)).toMatchObject({ emailChanged: true, set: { email: 'new@x.ph' } })
  })
  it('does not put terminated staff back on duty', () => {
    expect(validateStaffEdit({ dutyStatus: 'On duty' }, { ...cur, status: 'terminated' }, ok).fields.dutyStatus).toBeTruthy()
  })
})
