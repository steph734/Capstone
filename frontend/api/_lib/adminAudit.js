import { audit } from './noteAccess.js'

// Writes a Super Admin action to `auditlogs` (insert-only; throws if it cannot be recorded), with a sentence that says
// exactly what changed. Feeds the Audit Logs page and the dashboard's recent activity.
export async function auditAdmin(ctx, action, description, meta = {}) {
  await audit(ctx.db, { user: ctx.user, action, ip: ctx.ip, meta, description })
}
