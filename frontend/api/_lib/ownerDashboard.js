// Owner / Manager dashboard, computed with aggregations (no collection is loaded whole).
// Scope: `branchId` (an ObjectId) limits everything to one branch; null means all branches.
//
// A record belongs to a branch through its THERAPIST: appointments.employee_id, payments -> appointment -> employee
// (or payments.therapist_id). A patient has ONE home branch: the therapist of their latest booking, else whoever added
// them. So "All branches" always equals the sum of the rows (rows that belong to no branch are listed as such).
// Days are Asia/Manila days. Money leaves here as integer centavos (`payments.amount` is stored in pesos).
const DAY = 24 * 60 * 60 * 1000
const TZ = 'Asia/Manila'
const PAID = ['completed', 'Paid', 'paid']
const CANCELLED = ['Cancelled', 'No Show', 'Declined', 'Rejected']
export const ACTIVE_WINDOW_DAYS = 60 // the same "Active patient" rule as the Owner Patients page

export const manilaDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
export const dayStart = (ymd) => new Date(`${ymd}T00:00:00+08:00`)
export const addDays = (ymd, n) => manilaDay(new Date(dayStart(ymd).getTime() + n * DAY + 12 * 3600 * 1000))
export const monthKeys = (today, n) => {
  const [y, m] = today.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)).toISOString().slice(0, 7))
}
export const weekStartOf = (today) => addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)) // Monday

// "Down 54%", "Up 12%", "New", or nothing when both months are zero.
export function salesDelta(current, previous) {
  if (!current && !previous) return null
  if (!previous) return { text: 'New', tone: 'up' }
  const pct = Math.round(((current - previous) / previous) * 100)
  if (!pct) return { text: 'No change', tone: 'flat' }
  return { text: `${pct > 0 ? 'Up' : 'Down'} ${Math.abs(pct)}%`, tone: pct > 0 ? 'up' : 'down', pct }
}
const weekDelta = (n) => (n > 0 ? { text: `+${n} this week`, tone: 'up' } : { text: 'No change', tone: 'flat' })
// Running total at the end of each of the last 7 weeks.
const trend = (total, perDay, today) => Array.from({ length: 7 }, (_, i) => {
  const end = addDays(today, -7 * (6 - i))
  return total - perDay.reduce((n, r) => n + (r.day > end ? r.n : 0), 0)
})
const sum = (rows, f = (r) => r.n) => rows.reduce((n, r) => n + f(r), 0)
const dayOf = (field) => ({ $dateToString: { format: '%Y-%m-%d', date: field, timezone: TZ } })
const fullName = (...p) => p.filter(Boolean).join(' ').trim()

let indexed = false
function ensureIndexes(db) {
  if (indexed) return
  indexed = true
  const ix = (c, key) => Promise.resolve(db.collection(c).createIndex?.(key)).catch((e) => console.error(`dashboard index ${c}:`, e.message))
  ix('appointments', { employee_id: 1, session_date: 1 }); ix('appointments', { created_at: -1 }); ix('appointments', { patient_id: 1, session_date: -1 })
  ix('employees', { branch_id: 1 }); ix('patients', { created_at: -1 }); ix('payments', { payment_date: -1, status: 1 })
}

export async function buildOwnerDashboard(db, { branchId = null, includeBranches = false, now = new Date() } = {}) {
  ensureIndexes(db)
  const today = manilaDay(now)
  const months = monthKeys(today, 7)
  const monthKey = months[6]
  const weekStart = weekStartOf(today)
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const activeFrom = addDays(today, -ACTIVE_WINDOW_DAYS)
  const nowHm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(now)

  const [employees, branches] = await Promise.all([
    db.collection('employees').find({}, { projection: { branch_id: 1, status: 1, approved_at: 1, created_at: 1 } }).toArray(),
    db.collection('branchs').find({}, { projection: { branch_name: 1, status: 1, is_main: 1, owner_user_id: 1, owner_id: 1, manager_user_id: 1, manager_invite: 1 } }).toArray(),
  ])
  const branchOf = new Map(employees.map((e) => [String(e._id), e.branch_id ? String(e.branch_id) : '']))
  const scope = branchId ? String(branchId) : null
  const staffRows = scope ? employees.filter((e) => String(e.branch_id) === scope) : employees
  const staffIds = staffRows.map((e) => e._id)
  const mine = scope ? { employee_id: { $in: staffIds } } : {}
  const live = { is_archived: { $ne: true }, ...mine }

  const appts = db.collection('appointments')
  const [facet, patientRows, payRows, attendance, leaveToday, pendingLeave, verifyRows] = await Promise.all([
    appts.aggregate([
      { $match: { is_archived: { $ne: true } } },
      { $addFields: { day: dayOf('$session_date'), made: dayOf('$created_at') } },
      { $facet: {
        byEmployee: [{ $group: { _id: { e: '$employee_id', s: '$status' }, n: { $sum: 1 }, month: { $sum: { $cond: [{ $and: [{ $eq: [{ $substrBytes: ['$day', 0, 7] }, monthKey] }, { $not: [{ $in: ['$status', CANCELLED] }] }] }, 1, 0] } } } }],
        created: [{ $match: { ...mine, made: { $gt: addDays(today, -49) } } }, { $group: { _id: '$made', n: { $sum: 1 } } }],
        week: [{ $match: { ...mine, day: { $gte: weekDays[0], $lte: weekDays[6] }, status: { $nin: CANCELLED } } }, { $group: { _id: { d: '$day', s: '$status' }, n: { $sum: 1 } } }],
      } },
    ]).toArray(),
    // one row per patient: home branch inputs and activity
    db.collection('patients').aggregate([
      { $lookup: { from: 'appointments', let: { id: '$_id' }, pipeline: [
        { $match: { $expr: { $eq: ['$patient_id', '$$id'] }, is_archived: { $ne: true }, status: { $nin: CANCELLED } } },
        { $sort: { session_date: -1 } }, { $limit: 1 }, { $project: { _id: 0, employee_id: 1, day: dayOf('$session_date') } },
      ], as: 'last' } },
      { $project: { created_by: 1, made: dayOf('$created_at'), last: { $arrayElemAt: ['$last', 0] } } },
    ]).toArray(),
    db.collection('payments').aggregate([
      { $match: { status: { $in: PAID }, payment_for: { $ne: 'subscription' }, payment_date: { $gte: dayStart(`${months[0]}-01`) } } },
      { $lookup: { from: 'appointments', localField: 'appointment_id', foreignField: '_id', as: 'a' } },
      { $group: { _id: { m: { $dateToString: { format: '%Y-%m', date: '$payment_date', timezone: TZ } }, e: { $ifNull: [{ $arrayElemAt: ['$a.employee_id', 0] }, '$therapist_id'] } }, centavos: { $sum: { $toLong: { $round: [{ $multiply: ['$amount', 100] }, 0] } } } } },
    ]).toArray(),
    db.collection('attendance').find({ attendance_date: today, type: 'time_in', is_archived: { $ne: true } }, { projection: { employee: 1 } }).toArray(),
    db.collection('leave_request').find({ status: 'approved', is_archived: { $ne: true }, start_date: { $lt: dayStart(addDays(today, 1)) }, end_date: { $gte: dayStart(today) } }, { projection: { employee: 1 } }).toArray(),
    db.collection('leave_request').countDocuments({ status: 'pending', is_archived: { $ne: true }, ...(scope ? { employee: { $in: staffIds } } : {}) }),
    // the same bookings the Appointments page lists under "Payments to verify"
    appts.aggregate([
      { $match: { ...live, status: 'Pending', payment_state: 'pending_verification' } },
      { $lookup: { from: 'payment_attempts', let: { id: '$_id' }, pipeline: [{ $match: { $expr: { $eq: ['$appointment_id', '$$id'] }, status: 'pending_verification' } }, { $sort: { created_at: -1 } }, { $limit: 1 }, { $project: { amount_centavos: 1, amount: 1 } }], as: 'p' } },
      { $group: { _id: null, n: { $sum: 1 }, centavos: { $sum: { $ifNull: [{ $arrayElemAt: ['$p.amount_centavos', 0] }, { $multiply: [{ $ifNull: [{ $arrayElemAt: ['$p.amount', 0] }, 0] }, 100] }] } } } },
    ]).toArray(),
  ])

  const inScope = (employeeId) => !scope || branchOf.get(String(employeeId)) === scope
  const f = facet[0] || { byEmployee: [], created: [], week: [] }

  /* appointments */
  const statusRows = f.byEmployee.filter((r) => inScope(r._id.e))
  const apptTotal = sum(statusRows)
  const byStatus = (s) => sum(statusRows.filter((r) => r._id.s === s))
  const created = f.created.map((r) => ({ day: r._id, n: r.n }))
  const createdThisWeek = sum(created.filter((r) => r.day >= weekStart && r.day <= today))
  const weekly = weekDays.map((d, i) => {
    const rows = f.week.filter((r) => r._id.d === d)
    const confirmed = sum(rows.filter((r) => r._id.s === 'Confirmed' || r._id.s === 'Completed'))
    const pending = sum(rows.filter((r) => r._id.s === 'Pending'))
    return { label: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i], date: d, confirmed, pending, isToday: d === today }
  })
  const booked = weekly.reduce((n, d) => n + d.confirmed + d.pending, 0)
  const busiest = booked ? weekly.reduce((b, d) => (d.confirmed + d.pending > b.confirmed + b.pending ? d : b)).label : null

  /* patients */
  const patients = patientRows.map((p) => {
    const home = (p.last && branchOf.get(String(p.last.employee_id))) || branchOf.get(String(p.created_by)) || ''
    const state = !p.last ? 'new' : p.last.day >= activeFrom ? 'active' : 'inactive' // a booking ahead counts as active
    return { home, state, made: p.made }
  })
  const myPatients = scope ? patients.filter((p) => p.home === scope) : patients
  const countOf = (state) => myPatients.filter((p) => p.state === state).length
  const madePerDay = myPatients.filter((p) => p.made).map((p) => ({ day: p.made, n: 1 }))

  /* staff */
  const hired = staffRows.filter((e) => e.approved_at && e.status !== 'terminated')
  const onLeave = new Set(leaveToday.map((l) => String(l.employee)))
  const expected = staffRows.filter((e) => e.status === 'active' && !onLeave.has(String(e._id)))
  const arrived = new Set(attendance.map((a) => String(a.employee)))
  const clockedIn = expected.filter((e) => arrived.has(String(e._id))).length
  const hiredPerDay = hired.map((e) => ({ day: manilaDay(new Date(e.approved_at)), n: 1 }))

  /* sales */
  const monthSales = (m, branch) => sum(payRows.filter((r) => r._id.m === m && (branch === null || (branchOf.get(String(r._id.e)) || '') === branch)), (r) => Number(r.centavos))
  const revenue = months.map((m) => ({ month: m, label: new Date(`${m}-15T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short' }), centavos: monthSales(m, scope), current: m === monthKey }))
  const sales = revenue[6].centavos
  const lastSales = revenue[5].centavos

  /* today, next session, recent activity */
  const dayExpr = (op, value) => ({ $expr: { [op]: [dayOf('$session_date'), value] } })
  const sessionFields = { patient_name: 1, session_type: 1, session_mode: 1, session_date: 1, start_time: 1, end_time: 1, status: 1, employee_id: 1 }
  const view = (a) => ({ id: String(a._id), patient: a.patient_name || 'Patient', service: a.session_type || a.session_mode || 'Session', date: manilaDay(new Date(a.session_date)), start: a.start_time || '', status: a.status })
  const todays = await appts.find({ ...live, status: { $nin: CANCELLED }, ...dayExpr('$eq', today) }, { projection: sessionFields }).sort({ start_time: 1 }).toArray()
  const inSession = new Set(todays.filter((a) => a.start_time <= nowHm && nowHm < a.end_time).map((a) => String(a.employee_id))).size
  const next = todays.length ? null : (await appts.find({ ...live, status: 'Confirmed', ...dayExpr('$gt', today) }, { projection: sessionFields }).sort({ session_date: 1, start_time: 1 }).limit(1).toArray())[0]

  const [payments, newPatients, newBookings] = await Promise.all([
    db.collection('payments').aggregate([
      { $match: { status: { $in: PAID }, payment_for: { $ne: 'subscription' } } },
      ...(scope ? [{ $lookup: { from: 'appointments', localField: 'appointment_id', foreignField: '_id', as: 'a' } }, { $match: { $or: [{ 'a.employee_id': { $in: staffIds } }, { therapist_id: { $in: staffIds } }] } }] : []),
      { $sort: { payment_date: -1 } }, { $limit: 5 }, { $project: { amount: 1, method: 1, payment_date: 1 } },
    ]).toArray(),
    db.collection('patients').aggregate([
      ...(scope ? [{ $lookup: { from: 'appointments', localField: '_id', foreignField: 'patient_id', as: 'a' } }, { $match: { $or: [{ 'a.employee_id': { $in: staffIds } }, { created_by: { $in: staffIds } }] } }] : []),
      { $sort: { created_at: -1 } }, { $limit: 5 }, { $project: { first_name: 1, last_name: 1, created_at: 1 } },
    ]).toArray(),
    appts.find(live, { projection: { patient_name: 1, created_at: 1 } }).sort({ created_at: -1 }).limit(5).toArray(),
  ])
  const method = { gcash: 'GCash', cash: 'Cash', card: 'Card', paymaya: 'Maya', gotyme: 'GoTyme', bank_transfer: 'Bank transfer' }
  const activity = [
    ...payments.map((p) => ({ type: 'payment', at: p.payment_date, title: 'Payment received', centavos: Math.round((Number(p.amount) || 0) * 100), detail: method[String(p.method || '').toLowerCase()] || '' })),
    ...newPatients.map((p) => ({ type: 'patient', at: p.created_at, title: 'New patient registered', detail: fullName(p.first_name, p.last_name) || 'Unknown' })),
    ...newBookings.map((a) => ({ type: 'booking', at: a.created_at, title: 'Appointment booked', detail: a.patient_name || 'A patient' })),
  ].filter((a) => a.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 5)

  const open = branches.filter((b) => b.status !== 'Archived')
  const scopeBranch = scope ? branches.find((b) => String(b._id) === scope) : null
  const data = {
    generatedAt: now,
    today,
    scope: { branchId: scope, branchName: scopeBranch?.branch_name || null, branchCount: open.length },
    attention: {
      payments: { count: verifyRows[0]?.n || 0, centavos: Math.round(verifyRows[0]?.centavos || 0) },
      leave: { count: pendingLeave },
      attendance: { notClockedIn: expected.length - clockedIn, expected: expected.length },
    },
    kpis: {
      appointments: { value: apptTotal, today: todays.length, confirmed: byStatus('Confirmed'), pending: byStatus('Pending'), delta: weekDelta(createdThisWeek), trend: trend(apptTotal, created, today) },
      patients: { value: myPatients.length, active: countOf('active'), newThisMonth: myPatients.filter((p) => p.made?.startsWith(monthKey)).length, delta: weekDelta(sum(madePerDay.filter((r) => r.day >= weekStart))), trend: trend(myPatients.length, madePerDay, today) },
      staff: { value: hired.length, inSession, clockedIn, delta: weekDelta(sum(hiredPerDay.filter((r) => r.day >= weekStart))), trend: trend(hired.length, hiredPerDay, today) },
      sales: { centavos: sales, lastCentavos: lastSales, delta: salesDelta(sales, lastSales), trend: revenue.map((r) => r.centavos) },
    },
    revenue: revenue.slice(1),
    patientMix: { total: myPatients.length, active: countOf('active'), new: countOf('new'), inactive: countOf('inactive') },
    weekly: { days: weekly, booked, busiest },
    operations: { sessions: todays.map(view), next: next ? view(next) : null, clockedIn, expected: expected.length },
    activity,
  }

  if (includeBranches) {
    const ids = open.flatMap((b) => [b.owner_user_id, b.owner_id, b.manager_user_id]).filter(Boolean)
    const people = new Map((await db.collection('users').find({ _id: { $in: ids } }, { projection: { full_name: 1 } }).toArray()).map((u) => [String(u._id), u.full_name]))
    const apptsOf = (id) => sum(f.byEmployee.filter((r) => (branchOf.get(String(r._id.e)) || '') === id), (r) => r.month)
    const row = (id) => ({ appointments: apptsOf(id), patients: patients.filter((p) => p.home === id).length, centavos: monthSales(monthKey, id) })
    const rows = open.map((b) => {
      const main = b.is_main === true
      const name = people.get(String(main ? b.owner_user_id || b.owner_id : b.manager_user_id)) || null
      return { id: String(b._id), name: b.branch_name, isMain: main, person: name, state: name ? 'ok' : main ? 'no_owner' : b.manager_invite && new Date(b.manager_invite.expires_at) > now ? 'invited' : 'none', ...row(String(b._id)) }
    }).sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name))
    // Anything that belongs to no listed branch, so the table still adds up to the totals.
    const listed = new Set(rows.map((r) => r.id))
    const rest = {
      appointments: sum(f.byEmployee.filter((r) => !listed.has(branchOf.get(String(r._id.e)) || '')), (r) => r.month),
      patients: patients.filter((p) => !listed.has(p.home)).length,
      centavos: sum(payRows.filter((r) => r._id.m === monthKey && !listed.has(branchOf.get(String(r._id.e)) || '')), (r) => Number(r.centavos)),
    }
    if (rest.appointments || rest.patients || rest.centavos) rows.push({ id: null, name: 'Not linked to a branch', isMain: false, person: null, state: 'unlinked', ...rest })
    data.branches = rows
  }
  return data
}

// The branch switcher: every open branch with who runs it.
export async function branchList(db, now = new Date()) {
  const branches = (await db.collection('branchs').find({}, { projection: { branch_name: 1, status: 1, is_main: 1, owner_user_id: 1, owner_id: 1, manager_user_id: 1, manager_invite: 1 } }).toArray()).filter((b) => b.status !== 'Archived')
  const ids = branches.flatMap((b) => [b.owner_user_id, b.owner_id, b.manager_user_id]).filter(Boolean)
  const people = new Map((await db.collection('users').find({ _id: { $in: ids } }, { projection: { full_name: 1 } }).toArray()).map((u) => [String(u._id), u.full_name]))
  return branches.map((b) => {
    const main = b.is_main === true
    const name = people.get(String(main ? b.owner_user_id || b.owner_id : b.manager_user_id))
    const invited = !main && b.manager_invite && new Date(b.manager_invite.expires_at) > now
    return {
      id: String(b._id), name: b.branch_name, isMain: main,
      subtitle: main ? `Main · ${name ? `Owner ${name}` : 'No owner yet'}` : name ? `Manager ${name}` : invited ? 'Invite pending' : 'No manager yet',
      needsManager: !main && !name,
    }
  }).sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name))
}
