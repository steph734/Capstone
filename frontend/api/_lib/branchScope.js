// Which branch may this request see?
//   Manager               always their own branch (users.branch_id, read on every request). Asking for another one is a 403.
//   Owner / Super Admin   every branch, or the one picked in the branch switcher (header x-branch-scope).
// scopedDb() then wraps the database so that every READ is limited to that branch. Anything it does not know how to limit
// returns nothing, and writes are refused.
import { ObjectId } from 'mongodb'

export const BRANCH_STAFF = ['Owner', 'Super Admin', 'Manager']
const isId = (s) => /^[a-f0-9]{24}$/i.test(String(s || ''))
const forbidden = (message, code = 'FORBIDDEN_BRANCH') => Object.assign(new Error(message), { status: 403, code })

// -> ObjectId of the branch to limit to, or null for "all branches".
export function branchScope(user, req) {
  const asked = String(req?.headers?.['x-branch-scope'] || req?.query?.branchId || '')
  if (user.role === 'Manager') {
    if (!user.branch_id) throw forbidden('You are not assigned to a branch. Ask the clinic Owner.', 'NO_BRANCH')
    if (asked && asked !== String(user.branch_id)) throw forbidden('You can only see your own branch.')
    return new ObjectId(String(user.branch_id))
  }
  if (!['Owner', 'Super Admin'].includes(user.role)) return null
  return isId(asked) ? new ObjectId(asked) : null
}

export async function branchEmployeeIds(db, branchId) {
  return (await db.collection('employees').find({ branch_id: branchId }, { projection: { _id: 1 } }).toArray()).map((e) => e._id)
}

// The filter that limits one collection to a branch.
function filters(db, branchId) {
  const cache = new Map()
  const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key) }
  const employees = () => once('employees', () => branchEmployeeIds(db, branchId))
  const appointments = () => once('appointments', async () => db.collection('appointments').find({ employee_id: { $in: await employees() } }, { projection: { _id: 1, patient_id: 1 } }).toArray())
  const patients = () => once('patients', async () => {
    const booked = (await appointments()).map((a) => a.patient_id)
    const added = (await db.collection('patients').find({ created_by: { $in: await employees() } }, { projection: { _id: 1 } }).toArray()).map((p) => p._id)
    return [...booked, ...added].filter(Boolean)
  })
  return {
    branchs: async () => ({ _id: branchId }),
    employees: async () => ({ branch_id: branchId }),
    appointments: async () => ({ employee_id: { $in: await employees() } }),
    patients: async () => ({ _id: { $in: await patients() } }),
    payments: async () => ({ $or: [{ appointment_id: { $in: (await appointments()).map((a) => a._id) } }, { therapist_id: { $in: await employees() } }] }),
    attendance: async () => ({ employee: { $in: await employees() } }),
    leave_request: async () => ({ employee: { $in: await employees() } }),
    therapist_availability: async () => ({ therapist: { $in: await employees() } }),
  }
}

export function scopedDb(db, branchId) {
  if (!branchId) return db
  const map = filters(db, branchId)
  const nothing = async () => ({ _id: { $in: [] } })
  return {
    collection(name) {
      const real = db.collection(name)
      const limit = async (q) => ({ $and: [await (map[name] || nothing)(), q || {}] })
      const cursor = (q, opts) => {
        const steps = []
        const run = async () => steps.reduce((c, [m, args]) => c[m](...args), real.find(await limit(q), opts))
        const chain = {
          sort: (...a) => (steps.push(['sort', a]), chain), limit: (...a) => (steps.push(['limit', a]), chain),
          skip: (...a) => (steps.push(['skip', a]), chain), project: (...a) => (steps.push(['project', a]), chain),
          toArray: async () => (await run()).toArray(), next: async () => (await run()).next(),
        }
        return chain
      }
      const refuse = async () => { throw forbidden('This view is read only.') }
      return {
        find: cursor,
        findOne: async (q, opts) => real.findOne(await limit(q), opts),
        countDocuments: async (q, opts) => real.countDocuments(await limit(q), opts),
        distinct: async (field, q, opts) => real.distinct(field, await limit(q), opts),
        aggregate: (pipeline = [], opts) => ({ toArray: async () => real.aggregate([{ $match: await limit({}) }, ...pipeline], opts).toArray() }),
        createIndex: async () => {},
        insertOne: refuse, updateOne: refuse, updateMany: refuse, deleteOne: refuse, deleteMany: refuse, findOneAndUpdate: refuse,
      }
    },
  }
}
