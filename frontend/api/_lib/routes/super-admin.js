// /api/super-admin/*  Open modules (Super Admin only; every other role gets 403). See api/_lib/viewAs.js.
//   GET  overview             maintenance state, test-account count, sandbox state
//   GET  users?role=&q=       people that can be viewed as (never a Super Admin)
//   POST module-open          { module: 'owner'|'therapist'|'patient', data: 'live'|'sandbox' }
//   POST view-as              { userId, reason, mode: 'readonly'|'write', confirmWrite, minorConfirm }
//   GET  access-log           latest Super Admin access + test-account events
//   POST sandbox/reset        restore the sandbox seed
// From INSIDE a view (the scoped token):
//   GET  view-as/current      POST view-as/mode { mode: 'write', confirmWrite, minorConfirm }      POST view-as/exit
import { ObjectId } from 'mongodb'
import { getMongo, getProdDb, getSandboxDb } from '../mongo.js'
import { requireSession } from '../session.js'
import { getCurrent, isDown } from '../downtime.js'
import { startScoped, endScoped, expireStale, accessAudit, SUBJECT_ROLES, MIN_REASON, COL, ensureViewAsIndexes } from '../viewAs.js'
import sandboxSeed from '../sandboxSeed.cjs'

const { resetSandbox, DEMO } = sandboxSeed
const bad = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra })
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MINOR_PHRASE = 'I understand'

const ageOn = (birth, now = new Date()) => {
  if (!birth) return null
  const b = new Date(birth)
  let a = now.getUTCFullYear() - b.getUTCFullYear()
  if (now.getUTCMonth() < b.getUTCMonth() || (now.getUTCMonth() === b.getUTCMonth() && now.getUTCDate() < b.getUTCDate())) a -= 1
  return a
}
async function patientRecordsOf(db, user) {
  return db.collection('patients').find({ $or: [{ user_id: user._id }, { email: String(user.email || '').toLowerCase() }] }, { projection: { birthdate: 1, first_name: 1, last_name: 1 } }).limit(30).toArray()
}
async function isMinorAccount(db, user) {
  if (user.role !== 'Patient') return false
  return (await patientRecordsOf(db, user)).some((p) => { const a = ageOn(p.birthdate); return a != null && a < 18 })
}

const safeUser = (u, extra = {}) => ({ id: String(u._id), name: u.full_name, full_name: u.full_name, username: u.username, email: u.email, role: u.role, is_verified: true, status: u.status, avatar: '/therapy-pro-logo.png', ...extra })
const scopeOut = (s) => ({ kind: s.kind, mode: s.mode, module: s.module, reason: s.reason, subjectRole: s.subjectRole, subjectName: s.subjectName, minor: !!s.minor, expiresAt: s.expiresAt, viewAsId: String(s.viewAsId) })

async function currentDowntimeId(db) {
  const dt = await getCurrent(db).catch(() => null)
  return isDown(dt) ? dt._id : null
}

export default async function handler(req, res) {
  const sub = [req.params.a, req.params.b].filter(Boolean).join('/')
  try {
    await getMongo()
    const db = await getProdDb()
    await ensureViewAsIndexes(db)
    res.setHeader('Cache-Control', 'no-store')

    // ── from inside a view: the scoped token (scopeGuard already checked that a Super Admin started it) ──
    if (sub.startsWith('view-as/')) {
      const ctx = await requireSession(req, res, { idle: false, touch: false })
      if (!ctx) return
      const scope = ctx.session.scope
      if (!scope?.actor_id) return bad(res, 403, 'You are not in a view.', { code: 'FORBIDDEN' })
      const row = await db.collection(COL).findOne({ _id: scope.view_as_id })
      if (!row || row.ended_at) return bad(res, 410, 'This view has ended.', { code: 'VIEW_ENDED' })
      const actor = await db.collection('users').findOne({ _id: scope.actor_id }, { projection: { full_name: 1, role: 1 } })

      if (sub === 'view-as/current') {
        if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
        return res.status(200).json({ scope: scopeOut({ ...scope, viewAsId: row._id, expiresAt: row.expires_at, subjectName: ctx.user.full_name, subjectRole: scope.subject_role }) })
      }
      if (sub === 'view-as/exit') {
        if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
        await endScoped(db, { _id: row._id }, 'exit', req)
        return res.status(200).json({ ok: true })
      }
      if (sub === 'view-as/mode') {
        if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
        if (scope.kind !== 'view_as') return bad(res, 409, 'Only a view-as session can allow changes. Live module data is always read-only.')
        const mode = req.body?.mode === 'write' ? 'write' : 'readonly'
        if (mode === 'write') {
          if (req.body?.confirmWrite !== true) return bad(res, 422, 'Confirm that you want to make changes as this person.', { code: 'CONFIRM_WRITE' })
          if (scope.minor && String(req.body?.minorConfirm || '').trim() !== MINOR_PHRASE) return bad(res, 422, `This account belongs to a minor. Type "${MINOR_PHRASE}" to allow changes.`, { code: 'CONFIRM_MINOR' })
        }
        await db.collection('sessions').updateOne({ _id: ctx.session._id }, { $set: { 'scope.mode': mode } })
        await db.collection(COL).updateOne({ _id: row._id }, { $set: { mode } })
        await accessAudit(db, req, {
          kind: 'view_as_mode', actor, subjectId: ctx.session.user_id, subjectRole: scope.subject_role, mode, reason: scope.reason, sessionId: row._id,
          description: `${mode === 'write' ? 'Allowed changes (FLAGGED: write access)' : 'Switched back to read-only'} while viewing as ${ctx.user.full_name} (${scope.subject_role}).`, extra: { flagged: mode === 'write' },
        })
        return res.status(200).json({ scope: scopeOut({ ...scope, mode, viewAsId: row._id, expiresAt: row.expires_at, subjectName: ctx.user.full_name, subjectRole: scope.subject_role }) })
      }
      return bad(res, 404, 'Unknown action.')
    }

    // ── everything else: a real Super Admin session (a module session shows up as role 'Owner' and is refused) ──
    const ctx = await requireSession(req, res, { idle: false, touch: false, roles: ['Super Admin'], auditDenied: true })
    if (!ctx) return
    if (ctx.session.scope) return bad(res, 403, 'Exit the view first.', { code: 'FORBIDDEN' })
    const actor = ctx.user
    await expireStale(db).catch(() => {})

    if (sub === 'overview') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const dt = await getCurrent(db).catch(() => null)
      const [bypass, seeded] = await Promise.all([
        db.collection('users').countDocuments({ maintenance_bypass: true }),
        (await getSandboxDb()).collection('sandbox_meta').findOne({ _id: 'seed' }).catch(() => null),
      ])
      return res.status(200).json({
        maintenance: { active: isDown(dt), title: dt?.title || null, start: dt?.startAt || null, endsAt: dt?.endAt || null, scheduled: !!dt && !isDown(dt) },
        testAccounts: bypass, sandbox: { seededAt: seeded?.seeded_at || null },
      })
    }

    if (sub === 'users') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const role = SUBJECT_ROLES.includes(req.query.role) ? req.query.role : 'Patient'
      const q = String(req.query.q || '').trim().slice(0, 60)
      const filter = { role, is_archived: { $ne: true } }
      if (q) { const re = new RegExp(escapeRe(q), 'i'); filter.$or = [{ full_name: re }, { email: re }, { username: re }] }
      const rows = await db.collection('users').find(filter, { projection: { full_name: 1, email: 1, role: 1, branch_id: 1 } }).sort({ full_name: 1 }).limit(20).toArray()
      const branches = new Map((await db.collection('branchs').find({}, { projection: { branch_name: 1 } }).toArray()).map((b) => [String(b._id), b.branch_name]))
      const out = []
      for (const u of rows) {
        let branch = null
        let minor = false
        if (u.role === 'Manager') branch = branches.get(String(u.branch_id)) || null
        else if (u.role === 'Owner') branch = 'All branches'
        else if (u.role === 'Therapist') {
          const e = await db.collection('employees').findOne({ $or: [{ user_id: u._id }, { email: String(u.email || '').toLowerCase() }] }, { projection: { branch_id: 1 } })
          branch = branches.get(String(e?.branch_id)) || null
        } else {
          const recs = await patientRecordsOf(db, u)
          minor = recs.some((p) => { const a = ageOn(p.birthdate); return a != null && a < 18 })
          const asg = recs.length ? await db.collection('patient_assign').findOne({ patient_id: { $in: recs.map((r) => r._id) }, status: 'active' }, { projection: { branch_id: 1 } }) : null
          branch = branches.get(String(asg?.branch_id)) || null
        }
        out.push({ id: String(u._id), name: u.full_name, email: u.email, role: u.role, branch, minor })
      }
      return res.status(200).json({ users: out })
    }

    if (sub === 'module-open') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const module = ['owner', 'therapist', 'patient'].includes(req.body?.module) ? req.body.module : null
      const data = req.body?.data === 'sandbox' ? 'sandbox' : 'live'
      if (!module) return bad(res, 422, 'Choose a module.')
      const downtimeId = await currentDowntimeId(db)
      if (data === 'sandbox') {
        const sdb = await getSandboxDb()
        const email = module === 'owner' ? DEMO.owner.email : module === 'therapist' ? DEMO.therapists[0].email : DEMO.patients[0].email
        const demo = await sdb.collection('users').findOne({ email })
        if (!demo) return bad(res, 409, 'The sandbox has no demo data yet. Press "Reset sandbox" first.', { code: 'SANDBOX_EMPTY' })
        const out = await startScoped(req, { actor, kind: 'sandbox', user: demo, role: demo.role, mode: 'sandbox', module, downtimeId })
        return res.status(200).json({ token: out.token, user: safeUser(demo, { scope: scopeOut({ kind: 'sandbox', mode: 'sandbox', module, subjectRole: demo.role, subjectName: demo.full_name, expiresAt: out.expiresAt, viewAsId: out.viewAsId }) }) })
      }
      if (module !== 'owner') return bad(res, 422, `Pick a ${module} to open live data (View as a ${module} user).`, { code: 'PICK_SUBJECT' })
      // Owner module, live data: the Super Admin's own session, shown to the routes as role 'Owner' (all branches), read-only.
      const out = await startScoped(req, { actor, kind: 'module', user: actor, role: 'Owner', mode: 'live_readonly', module: 'owner', downtimeId })
      return res.status(200).json({ token: out.token, user: safeUser(actor, { role: 'Owner', scope: scopeOut({ kind: 'module', mode: 'live_readonly', module: 'owner', subjectRole: 'Owner', subjectName: 'All branches', expiresAt: out.expiresAt, viewAsId: out.viewAsId }) }) })
    }

    if (sub === 'view-as') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      const userId = String(req.body?.userId || '')
      const reason = String(req.body?.reason || '').trim().slice(0, 300)
      const mode = req.body?.mode === 'write' ? 'write' : 'readonly'
      if (!ObjectId.isValid(userId)) return bad(res, 422, 'Choose a person.', { fields: { userId: 'Choose a person.' } })
      if (reason.length < MIN_REASON) return bad(res, 422, `Give a reason of at least ${MIN_REASON} characters.`, { fields: { reason: `At least ${MIN_REASON} characters.` } })
      const subject = await db.collection('users').findOne({ _id: new ObjectId(userId) })
      if (!subject || subject.is_archived) return bad(res, 404, 'That account was not found.')
      if (subject.role === 'Super Admin') {
        await accessAudit(db, req, { kind: 'view_as_denied', actor, subjectId: subject._id, subjectRole: subject.role, reason, description: 'Tried to view as a Super Admin (refused).' })
        return bad(res, 403, 'A Super Admin account can never be viewed as another user.', { code: 'FORBIDDEN' })
      }
      if (!SUBJECT_ROLES.includes(subject.role)) return bad(res, 422, 'That account cannot be viewed.')
      const minor = await isMinorAccount(db, subject)
      if (mode === 'write') {
        if (req.body?.confirmWrite !== true) return bad(res, 422, 'Confirm that you want to make changes as this person.', { code: 'CONFIRM_WRITE' })
        if (minor && String(req.body?.minorConfirm || '').trim() !== MINOR_PHRASE) return bad(res, 422, `This account belongs to a minor. Type "${MINOR_PHRASE}" to allow changes.`, { code: 'CONFIRM_MINOR' })
      }
      const out = await startScoped(req, { actor, kind: 'view_as', user: subject, role: subject.role, mode, reason, downtimeId: await currentDowntimeId(db), minor })
      return res.status(200).json({ token: out.token, user: safeUser(subject, { scope: scopeOut({ kind: 'view_as', mode, reason, subjectRole: subject.role, subjectName: subject.full_name, minor, expiresAt: out.expiresAt, viewAsId: out.viewAsId }) }) })
    }

    if (sub === 'access-log') {
      if (req.method !== 'GET') return bad(res, 405, 'Method not allowed')
      const kinds = ['module_open', 'view_as_start', 'view_as_end', 'view_as_write', 'view_as_mode', 'sandbox_open', 'sandbox_write', 'sandbox_reset', 'maintenance_signin', 'maintenance_bypass_write']
      const rows = await db.collection('auditlogs').find({ action: { $in: kinds } }).sort({ created_at: -1 }).limit(15).toArray()
      const ids = [...new Set(rows.flatMap((r) => [r.actor_id || r.user_id, r.subject_id]).filter(Boolean).map(String))].filter((x) => ObjectId.isValid(x))
      const names = new Map((await db.collection('users').find({ _id: { $in: ids.map((x) => new ObjectId(x)) } }, { projection: { full_name: 1, role: 1 } }).toArray()).map((u) => [String(u._id), u]))
      const WHAT = { module_open: 'Opened module', view_as_start: 'Viewed as', view_as_end: 'Ended view', view_as_write: 'Change while viewing', view_as_mode: 'Changed access', sandbox_open: 'Opened sandbox', sandbox_write: 'Sandbox change', sandbox_reset: 'Reset sandbox', maintenance_signin: 'Signed in', maintenance_bypass_write: 'Change during maintenance' }
      const events = rows.map((r) => {
        const who = names.get(String(r.actor_id || r.user_id))
        const subj = r.subject_id ? names.get(String(r.subject_id)) : null
        const test = r.action.startsWith('maintenance_') && who?.role !== 'Super Admin'
        let what = WHAT[r.action] || r.action
        if (r.action === 'view_as_start' && subj) what = `Viewed as ${subj.full_name} (${subj.role})`
        else if (r.action === 'module_open') what = `Opened ${r.module ? `${r.module[0].toUpperCase()}${r.module.slice(1)}` : ''} module`
        else if (r.action === 'sandbox_open') what = `Opened ${r.module || ''} module (sandbox)`
        else if (test && r.action === 'maintenance_signin') what = `Signed in as ${who?.role || 'test account'}`
        const detail = r.reason ? `Reason: ${r.reason}` : test ? 'Bypass account' : r.mode === 'live_readonly' ? 'Live, read-only' : r.mode === 'write' ? 'Can make changes (flagged)' : r.mode === 'readonly' ? 'Read-only' : r.mode === 'sandbox' ? 'Demo data' : (r.meta?.route || '')
        return { id: String(r._id), at: r.created_at, who: test ? 'Test account' : who?.role === 'Super Admin' ? 'Super Admin' : (who?.full_name || 'Unknown'), what, detail }
      })
      return res.status(200).json({ events })
    }

    if (sub === 'sandbox/reset') {
      if (req.method !== 'POST') return bad(res, 405, 'Method not allowed')
      // Anyone still inside the sandbox is sent out first (their demo account is about to be replaced).
      const open = await db.collection(COL).find({ kind: 'sandbox', ended_at: { $exists: false } }, { projection: { _id: 1 } }).toArray()
      for (const r of open) await endScoped(db, { _id: r._id }, 'revoked', req)
      const out = await resetSandbox(db, await getSandboxDb(), { ObjectId })
      await accessAudit(db, req, { kind: 'sandbox_reset', actor, description: 'Reset the sandbox to its demo seed.', extra: { inserted: out.inserted } })
      return res.status(200).json({ ok: true, ...out })
    }

    return bad(res, 404, 'Unknown action.')
  } catch (err) {
    console.error('super-admin error:', err.message)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not complete that request.' })
  }
}
