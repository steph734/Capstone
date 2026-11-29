import { getMongo } from '../mongo.js'
import { Branch } from '../models/branch.js'
import { requireSession } from '../session.js'
import {
  SUBMIT_STATUSES, validateBranchInput, loadPeople, loadBranchStats,
  serializeBranch, branchNameTaken, auditBranch,
} from '../adminBranches.js'
import { checkManagerChoice, applyManagerChoice } from '../branchManagerChoice.js'
import { tinProblem, billingChanges, readableValidatorError, BILLING_API_KEYS } from '../branchBilling.js'

// GET  /api/admin/branches -> every branch with derived stats, for the Super Admin page.
// POST /api/admin/branches -> creates a branch (or a draft). Super Admin only.
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  try {
    await getMongo()
    const ctx = await requireSession(req, res, { roles: ['Super Admin'] })
    if (!ctx) return

    if (req.method === 'GET') {
      const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
      const [rows, stats, therapistsThisMonth] = await Promise.all([
        Branch.find({}).lean(),
        loadBranchStats(ctx.db),
        ctx.db.collection('employees').countDocuments({ branch_id: { $ne: null }, created_at: { $gte: monthStart } }),
      ])
      const people = await loadPeople(ctx.db, rows)
      return res.json({
        branches: rows.map((b) => serializeBranch(b, { stats, people })),
        therapistsThisMonth,
      })
    }

    const body = req.body || {}
    const draft = Boolean(body.draft)
    const { fields, value } = validateBranchInput(body, { draft })
    if (!fields.name && await branchNameTaken(Branch, value.branch_name)) fields.name = 'A branch with this name already exists.'

    const status = draft ? 'Draft' : String(body.status || 'Under review')
    if (!draft && !SUBMIT_STATUSES.includes(status)) fields.status = 'Choose Under review or Active.'

    // A new branch is never the main one: it gets a Manager (an existing account, or an invite).
    const choice = await checkManagerChoice(ctx.db, null, body.manager)
    if (choice.error) fields.manager = choice.error
    if (!draft && status === 'Active' && !choice.userId) {
      fields.manager = 'A branch can only be Active once it has a Manager. Choose one, or save it as a draft.'
    }
    if (Object.keys(fields).length) return res.status(422).json({ error: 'Please fix the highlighted fields.', code: 'VALIDATION_ERROR', fields })

    // The TIN is only REQUIRED to create a branch straight into Active; it must always be unique.
    const tinIssue = await tinProblem(ctx.db, { tin: value.tin, needTin: !draft && status === 'Active' })
    if (tinIssue) return res.status(tinIssue.status).json(tinIssue.body)

    const now = new Date()
    const branch = await Branch.create({
      ...value,
      status,
      submitted_at: draft ? undefined : now,
      created_at: now,
      updated_at: now,
    })

    await auditBranch(ctx, draft ? 'branch_draft_saved' : 'branch_created', branch,
      `${draft ? 'Saved draft of' : 'Created'} branch "${branch.branch_name}" (${status}).`, { status })
    for (const c of billingChanges({}, branch.toObject())) {
      await auditBranch(ctx, 'branch_billing_changed', branch, `Set ${c.field} of branch "${branch.branch_name}".`, c)
    }

    const outcome = await applyManagerChoice({ ...ctx, origin: req.headers.origin }, branch.toObject(), choice)
    const lean = await ctx.db.collection('branchs').findOne({ _id: branch._id })
    return res.status(201).json({ branch: serializeBranch(lean, { stats: null, people: await loadPeople(ctx.db, [lean]) }), ...outcome })
  } catch (err) {
    if (err?.code === 121) return res.status(422).json({ error: readableValidatorError(err), code: 'VALIDATION_ERROR' })
    if (err?.code === 11000 && /tin/.test(String(err.message))) return res.status(409).json({ error: 'This TIN is already used by another branch.', code: 'DUPLICATE_TIN', fields: { tin: 'This TIN is already used by another branch.' } })
    console.error('admin branches error:', err)
    return res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not complete that request.' })
  }
}
