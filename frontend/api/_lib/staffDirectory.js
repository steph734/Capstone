// Owner > Staff: the Employee list and the "For review" (applications) panel. Pure helpers, so they are easy to test;
// the routes live in routes/staff-directory.js.

export const SORTS = ['firstName_asc', 'firstName_desc', 'lastName_asc', 'lastName_desc', 'hired_desc', 'hired_asc']
export const MAX_LIMIT = 50
export const SPECIALTIES = ['Speech Therapist', 'Occupational Therapist', 'Physical Therapist', 'Behavior Therapist', 'Developmental Therapist', 'Psychologist']
export const EMPLOYMENT = ['Full-time', 'Part-time', 'Contract', 'Locum']
export const DUTY = { 'On duty': 'active', 'On leave': 'on_leave', Inactive: 'inactive' }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Philippine mobile: 0917 555 0142, 09175550142 or +63 917 555 0142.
const PH_PHONE_RE = /^(?:\+?63|0)9\d{9}$/

// Login sent (or owed) but never used: they still have to sign in and set their own password.
export const isInvited = (emp, user) => Boolean(user?.must_change_password && !emp.first_signed_in_at && (emp.invite_sent_at || emp.documents_uploaded_by === 'owner'))

// Lowercase, accent-free text for sorting and searching.
export const fold = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
export const manilaDay = (d) => { const t = new Date(d); return d && !Number.isNaN(t.getTime()) ? t.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : null }
const dayToDate = (day) => new Date(`${day}T00:00:00+08:00`)

// "09175550142" -> "0917 555 0142"; anything else is shown as typed.
export function formatPhone(phone) {
  if (!phone) return ''
  const cc = String(phone.country_code || '').trim()
  const digits = String(phone.number || '').replace(/\D/g, '')
  if (!digits) return ''
  if (cc && cc !== '+63') return `${cc} ${phone.number}`.trim()
  const local = digits.startsWith('63') && digits.length === 12 ? `0${digits.slice(2)}` : digits.startsWith('0') ? digits : `0${digits}`
  return local.length === 11 ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : local
}
export function parsePhone(input) {
  const raw = String(input || '').replace(/[\s-]/g, '')
  if (!PH_PHONE_RE.test(raw)) return null
  const local = raw.replace(/^\+?63/, '0')
  return { country_code: '+63', number: local.slice(1) } // 917 555 0142 stored as 9175550142
}

// Where a hire stands, from the stored fields. Applicants have no approved_at yet.
export function applicationStatus(emp, docs) {
  const s = emp.onboarding_status
  if (s === 'documents_received' || s === 'needs_reupload' || s === 'uploading' || s === 'invited') return s
  // Older hires (documents uploaded by the owner at creation): ready when all four files are on record.
  const legacy = emp.documents || {}
  return ['ptr', 'prc', 'diploma', 'id'].every((k) => legacy[k]) || (docs && docs.every((d) => d.received)) ? 'documents_received' : 'invited'
}

// One row of the Employee list.
export function staffRow(emp, { branchName = '', caseload = 0, verified = true, invited = false } = {}) {
  const first = String(emp.first_name || '').trim()
  const last = [emp.middle_name, emp.last_name].filter(Boolean).join(' ').trim()
  const pending = !verified
  const archived = Boolean(emp.archived)
  const duty = emp.status === 'on_leave' ? 'On leave' : emp.status === 'inactive' ? 'Inactive' : emp.status === 'terminated' ? 'Terminated' : 'On duty'
  return {
    id: String(emp._id),
    employeeId: emp.employee_id || '',
    firstName: first,
    lastName: String(emp.last_name || '').trim(),
    name: [first, last].filter(Boolean).join(' '),
    specialty: emp.specialty || emp.position || '',
    branch: branchName,
    branchId: emp.branch_id ? String(emp.branch_id) : '',
    dateHired: pending ? null : manilaDay(emp.hired_at),
    employment: emp.employment_type || '',
    email: emp.email || '',
    phone: formatPhone(emp.phone),
    duty,
    // What the chip shows: Archived and Terminated win over everything, then Pending setup.
    status: archived ? 'Archived' : emp.status === 'terminated' ? 'Terminated' : invited ? 'Invited' : pending ? 'Pending setup' : duty,
    archived,
    terminated: emp.status === 'terminated',
    caseload,
    avatar: emp.profile_picture?.storage_key ? `/api/employees/${emp._id}/photo` : null,
  }
}

const inTab = (r, status) => {
  if (status === 'Archived') return r.archived && !r.terminated
  if (status === 'Terminated') return r.terminated
  if (r.archived || r.terminated) return false
  if (status === 'Active') return r.status === 'On duty'
  return true // All
}

export function staffCounts(rows, applicantCount) {
  const live = rows.filter((r) => !r.archived && !r.terminated)
  return {
    total: live.length,
    active: live.filter((r) => r.status === 'On duty').length,
    forReview: applicantCount,
    terminated: rows.filter((r) => r.terminated).length,
    archived: rows.filter((r) => r.archived && !r.terminated).length,
    specialties: new Set(live.map((r) => r.specialty).filter(Boolean)).size,
  }
}

// Filters, sort and paging for GET /api/staff.
export function queryStaff(rows, { page = 1, limit = 6, status = '', branch = '', q = '', hiredFrom = '', hiredTo = '', sort = 'firstName_asc' } = {}) {
  if (hiredFrom && !DATE_RE.test(hiredFrom)) return { error: 'Date hired "from" is not a valid date.' }
  if (hiredTo && !DATE_RE.test(hiredTo)) return { error: 'Date hired "to" is not a valid date.' }
  if (hiredFrom && hiredTo && hiredFrom > hiredTo) return { error: 'The "from" date cannot be after the "to" date.' }
  const needle = fold(q)
  const key = SORTS.includes(sort) ? sort : 'firstName_asc'
  const [primary, dir] = key.split('_')
  const sign = dir === 'desc' ? -1 : 1
  const list = rows.filter((r) => {
    if (!inTab(r, status)) return false
    if (branch && branch !== 'All' && r.branch !== branch) return false
    if (needle && !(fold(r.name).includes(needle) || fold(r.specialty).includes(needle))) return false
    if (hiredFrom || hiredTo) {
      if (!r.dateHired) return false
      if (hiredFrom && r.dateHired < hiredFrom) return false
      if (hiredTo && r.dateHired > hiredTo) return false
    }
    return true
  })
  const byName = (a, b) => {
    const other = primary === 'lastName' ? 'firstName' : 'lastName'
    return fold(a[primary]).localeCompare(fold(b[primary])) || fold(a[other]).localeCompare(fold(b[other]))
  }
  list.sort((a, b) => {
    if (primary === 'hired') {
      // Staff without a hire date (Pending setup) always go last.
      if (!a.dateHired !== !b.dateHired) return a.dateHired ? -1 : 1
      const d = a.dateHired && b.dateHired ? a.dateHired.localeCompare(b.dateHired) : 0
      return sign * d || fold(a.firstName).localeCompare(fold(b.firstName)) || String(a.id).localeCompare(String(b.id))
    }
    return sign * byName(a, b) || String(a.id).localeCompare(String(b.id))
  })
  const size = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(limit, 10) || 6))
  const total = list.length
  const pages = Math.max(1, Math.ceil(total / size))
  const current = Math.min(pages, Math.max(1, Number.parseInt(page, 10) || 1))
  return { items: list.slice((current - 1) * size, current * size), total, page: current, pages }
}

// Applications panel order: ready for a decision first (oldest application first), then the rest by most recent.
export function orderApplications(list) {
  const ready = list.filter((a) => a.status === 'documents_received').sort((a, b) => String(a.appliedOn).localeCompare(String(b.appliedOn)) || String(a.id).localeCompare(String(b.id)))
  const rest = list.filter((a) => a.status !== 'documents_received').sort((a, b) => String(b.appliedOn).localeCompare(String(a.appliedOn)) || String(a.id).localeCompare(String(b.id)))
  return [...ready, ...rest]
}

// The owner may change only these fields. Anything else (documents, employee ID, password, status ...) is refused.
export const EDITABLE = ['firstName', 'lastName', 'specialty', 'branchId', 'dutyStatus', 'dateHired', 'employment', 'email', 'phone']

// -> { error } | { set, changes, emailChanged }.  `current` is the stored employee; `branches` maps id -> true.
export function validateStaffEdit(body, current, { branchIds = [], today = manilaDay(new Date()) } = {}) {
  const extra = Object.keys(body || {}).filter((k) => !EDITABLE.includes(k))
  if (extra.length) return { status: 400, error: `These fields cannot be changed here: ${extra.join(', ')}.` }
  const errors = {}
  const set = {}
  const changes = []
  const track = (field, from, to) => { if (String(from ?? '') !== String(to ?? '')) changes.push({ field, from: from ?? '', to: to ?? '' }) }
  const has = (k) => body[k] !== undefined

  if (has('firstName')) {
    const v = String(body.firstName || '').trim()
    if (!v) errors.firstName = 'First name is required.'
    else if (v.length > 60) errors.firstName = 'First name is too long.'
    else { set.first_name = v; track('firstName', current.first_name, v) }
  }
  if (has('lastName')) {
    const v = String(body.lastName || '').trim()
    if (!v) errors.lastName = 'Last name is required.'
    else if (v.length > 60) errors.lastName = 'Last name is too long.'
    else { set.last_name = v; track('lastName', current.last_name, v) }
  }
  if (has('specialty')) {
    const v = body.specialty ? String(body.specialty).trim() : ''
    if (v && !SPECIALTIES.includes(v)) errors.specialty = 'Choose one of the listed specialties.'
    else { set.specialty = v; track('specialty', current.specialty, v) }
  }
  if (has('branchId')) {
    const v = String(body.branchId || '')
    if (!branchIds.includes(v)) errors.branchId = 'That branch does not exist.'
    else { set.branch_id = v; track('branch', current.branch_id, v) }
  }
  if (has('dutyStatus')) {
    const v = DUTY[body.dutyStatus]
    if (!v) errors.dutyStatus = 'Choose On duty, On leave or Inactive.'
    else if (current.status === 'terminated') errors.dutyStatus = 'Terminated staff cannot be put back on duty here.'
    else { set.status = v; track('dutyStatus', current.status, v) }
  }
  if (has('dateHired')) {
    const v = String(body.dateHired || '')
    if (!DATE_RE.test(v) || Number.isNaN(dayToDate(v).getTime())) errors.dateHired = 'Enter a valid date.'
    else if (v > today) errors.dateHired = 'The hire date cannot be in the future.'
    else { set.hired_at = dayToDate(v); track('dateHired', manilaDay(current.hired_at), v) }
  }
  if (has('employment')) {
    const v = String(body.employment || '')
    if (v && !EMPLOYMENT.includes(v)) errors.employment = 'Choose a listed employment type.'
    else { set.employment_type = v; track('employment', current.employment_type, v) }
  }
  let emailChanged = false
  if (has('email')) {
    const v = String(body.email || '').trim().toLowerCase()
    if (!EMAIL_RE.test(v)) errors.email = 'Enter a valid email address.'
    else { set.email = v; if (v !== String(current.email || '').toLowerCase()) { emailChanged = true; track('email', current.email, v) } }
  }
  if (has('phone')) {
    const raw = String(body.phone || '').trim()
    if (!raw) { set.phone = null; track('phone', formatPhone(current.phone), '') }
    else {
      const p = parsePhone(raw)
      if (!p) errors.phone = 'Use a Philippine mobile number, like 0917 555 0142.'
      else { set.phone = p; track('phone', formatPhone(current.phone), formatPhone(p)) }
    }
  }
  if (Object.keys(errors).length) return { status: 400, error: 'Please fix the highlighted fields.', fields: errors }
  return { set, changes, emailChanged }
}

// ── Permanent delete ─────────────────────────────────────────────────────────
// What still hangs on a staff member. Deleting them for good is refused while any of this exists: appointment history,
// session notes, attendance, leave and patient assignments belong to the clinic's (and the patients') records.
export const STAFF_HISTORY = [
  ['appointments', 'appointments', 'employee_id', 'appointment'],
  ['therapy_notes', 'session notes', 'employee_id', 'session note'],
  ['attendance', 'attendance records', 'employee', 'attendance record'],
  ['leave_request', 'leave requests', 'employee', 'leave request'],
  ['patient_assign', 'patient assignments', 'employee_id', 'patient assignment'],
]
export async function staffDependents(db, employeeId) {
  const out = {}
  await Promise.all(STAFF_HISTORY.map(async ([collection, , field]) => { out[collection] = await db.collection(collection).countDocuments({ [field]: employeeId }) }))
  return out
}
export function staffDeleteVerdict(employee, dependents, { typedName = null } = {}) {
  let reason = ''
  if (!employee.archived) reason = 'Archive this staff member first. Only archived staff can be deleted permanently.'
  else if (employee.status === 'terminated') reason = 'Terminated staff keep their record.'
  else if (Object.values(dependents).some((n) => n > 0)) reason = 'This staff member still has appointment or care history linked to them. Deleting them would erase it, so their record is kept.'
  return { canDelete: !reason, reason, dependents }
}
export const dependentsText = (dependents) => STAFF_HISTORY.filter(([c]) => dependents[c] > 0).map(([c, , , one]) => `${dependents[c]} ${one}${dependents[c] === 1 ? '' : 's'}`).join(', ')
