// ESM port of backend/models/User.js — same `users` collection, same
// $jsonSchema validator. Kept separate from the raw-driver helpers in
// api/_lib/mongo.js because the validator wants a BSON `int` for
// failed_login_attempts, which Mongoose's Int32 schema type handles for us
// (the native driver stores a plain JS number as `double`).
import mongoose from 'mongoose'

const userSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, trim: true },
    password: { type: String }, // bcrypt hash, never plaintext. Absent on Google / Facebook-only accounts.
    full_name: { type: String, required: true, trim: true },
    role: {
      type: String,
      required: true,
      enum: ['Super Admin', 'Owner', 'Manager', 'Therapist', 'Patient'],
    },
    branch_id: { type: mongoose.Schema.Types.ObjectId }, // Managers only; omitted for every other role
    email: { type: String, required: true, trim: true, lowercase: true },

    is_verified: { type: Boolean, required: true, default: false },
    status: { type: String, required: true, default: 'Active' },
    password_change_at: { type: Date, default: null },

    is_locked: { type: Boolean, required: true, default: false },
    is_archived: { type: Boolean, required: true, default: false },
    archived_at: { type: Date, default: null },

    failed_login_attempts: { type: mongoose.Schema.Types.Int32, required: true, default: 0 },
    last_login_attempt: { type: Date, default: null },
    last_login: { type: Date, default: null },
    lock_until: { type: Date, default: null },
    // Maintenance test account: may sign in and use the app during system maintenance. Missing means false.
    // Only the Super Admin's System Maintenance page sets it (routes/system.js); no profile endpoint accepts it.
    maintenance_bypass: { type: Boolean },

    // Google / Facebook sign in (api/_lib/socialAuth.js). Missing on older accounts, which means "password only".
    auth_providers: {
      type: [
        new mongoose.Schema(
          {
            provider: { type: String, enum: ['google', 'facebook'], required: true },
            provider_user_id: { type: String, required: true },
            email: { type: String, default: null },
            email_verified: { type: Boolean, default: false },
            linked_at: { type: Date },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    signup_method: { type: String, enum: ['password', 'google', 'facebook'] },
    email_verified: { type: Boolean },
    terms_accepted_at: { type: Date },
    terms_version: { type: String },
    phone: { type: String },
  },
  {
    collection: 'users',
    versionKey: false,
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  }
)

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    name: this.full_name,
    full_name: this.full_name,
    username: this.username,
    email: this.email,
    role: this.role,
    is_verified: this.is_verified,
    status: this.status,
    avatar: '/therapy-pro-logo.png',
  }
}

// A warm serverless container re-imports this module across invocations but
// keeps the same Node process, so guard against "OverwriteModelError".
export const User = mongoose.models.User || mongoose.model('User', userSchema)
