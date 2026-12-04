// GET /api/employees/:id/documents/:key/file -> { url, expires_at }: a 10-minute signed link to one of a staff
// member's uploaded documents (stored in the private GridFS bucket `staff_documents`). The file itself is only served
// by GET /api/staff-files/:token, so nothing can be opened without a signed URL. Owner of the branch / Super Admin.
import mongoose from 'mongoose'
import { getMongo, getDb } from '../mongo.js'
import { requireSession } from '../session.js'
import { assertCanManage, auditStaff, fullName, signFileUrl } from '../staffOnboarding.js'

const DOC_KEYS = ['ptr', 'prc', 'diploma', 'id']
const LABELS = { ptr: 'PTR license', prc: 'PRC license', diploma: 'diploma', id: 'valid ID' }

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { id, key } = req.params
  if (!DOC_KEYS.includes(key)) return res.status(400).json({ error: 'Unknown document type.' })
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ error: 'Invalid employee id.' })

  const ctx = await requireSession(req, res, { roles: ['Owner', 'Super Admin'] })
  if (!ctx) return

  try {
    await getMongo()
    const db = await getDb()
    const employee = await db.collection('employees').findOne({ _id: new mongoose.Types.ObjectId(id) })
    const fileId = employee?.documents?.[key]
    if (!fileId || !mongoose.isValidObjectId(fileId)) return res.status(404).json({ error: 'No document uploaded for this field.' })
    await assertCanManage(db, ctx.user, employee)
    await auditStaff(db, { user: ctx.user, ip: ctx.ip, action: 'staff_document_viewed', staffId: employee._id, description: `Opened ${fullName(employee)}'s ${LABELS[key]}.`, meta: { type: key } })
    return res.json(signFileUrl(fileId, employee._id))
  } catch (err) {
    if (err?.status === 403) return res.status(403).json({ error: err.message, code: err.code })
    console.error('employee document link error:', err)
    return res.status(500).json({ error: 'Could not open the document.' })
  }
}
