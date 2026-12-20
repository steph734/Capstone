// ESM port of backend/models/Branch.js — same `branchs` collection (the
// name is a pre-existing typo baked into Atlas, not ours to fix here).
import mongoose from 'mongoose'

const branchSchema = new mongoose.Schema(
  {
    branch_name: { type: String, required: true, trim: true },
    address: { type: String, trim: true },
    contact_number: { type: String, trim: true },
    // 'Active' | 'Under review' | 'Draft' | 'Declined' | 'Archived' (legacy rows may say 'Inactive').
    status: { type: String, default: 'Active' },

    // Added by the Super Admin Branches page. All optional so older rows still load.
    city: { type: String, trim: true },
    province: { type: String, trim: true },
    street: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    // Assigned therapists are never stored: they are counted from `employees`.
    therapist_capacity: { type: Number, min: 0 },
    owner_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Main branch: is_main + owner_user_id. Every other branch: manager_user_id or manager_invite. No defaults: omitted until set.
    is_main: { type: Boolean },
    owner_user_id: { type: mongoose.Schema.Types.ObjectId },
    manager_user_id: { type: mongoose.Schema.Types.ObjectId },
    manager_invite: { type: mongoose.Schema.Types.Mixed },
    // Branch secretary (see branchSecretary.js): who checks payments. Written only through that module.
    secretary: { type: mongoose.Schema.Types.Mixed },
    payment_verification: { type: String, enum: ['secretary_only', 'secretary_and_owner'] },

    // Tax & invoice details of THIS branch. All optional; never stored as '' (the collection validator rejects it).
    tin: { type: String, trim: true },
    billing_email: { type: String, trim: true, lowercase: true },
    website: { type: String, trim: true },
    payment_instructions: { type: String, trim: true },
    default_invoice_terms: { type: String, trim: true },
    owner_invite_email: { type: String, trim: true, lowercase: true },
    services: [{ type: String }],
    hours: { type: mongoose.Schema.Types.Mixed },

    submitted_at: { type: Date },
    decline_reason: { type: String },
    archived_at: { type: Date, default: null },
    status_before_archive: { type: String },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date },
  },
  { collection: 'branchs', versionKey: false }
)

// A warm serverless container re-imports this module across invocations but
// keeps the same Node process, so guard against "OverwriteModelError".
export const Branch = mongoose.models.Branch || mongoose.model('Branch', branchSchema)
