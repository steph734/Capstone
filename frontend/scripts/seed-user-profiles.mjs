// Gives every account in `users` a starting document in `user_profiles` (name and email, taken from the account).
//   node scripts/seed-user-profiles.mjs            preview only: writes nothing
//   node scripts/seed-user-profiles.mjs --apply    adds the missing profiles
// Safe to run again: a user who already has a profile is never changed. Only real account data is copied, nothing is
// made up, and empty values are left out. Prints counts only (no names or emails). Needs MONGO_URI (frontend/.env).
process.loadEnvFile?.(new URL('../.env', import.meta.url))
const { getDb } = await import('../api/_lib/mongo.js')

const apply = process.argv.includes('--apply')
const db = await getDb()
const profiles = db.collection('user_profiles')
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const have = new Set((await profiles.find({}, { projection: { user_id: 1 } }).toArray()).map((p) => String(p.user_id)))
const users = await db.collection('users').find({}, { projection: { full_name: 1, username: 1, email: 1, role: 1 } }).toArray()

const todo = []
let noName = 0
for (const u of users) {
  if (have.has(String(u._id))) continue
  const name = text(u.full_name, 80) || text(u.username, 80)
  if (!name) { noName += 1; continue }
  const email = text(u.email, 120)
  todo.push({ userId: u._id, role: u.role || 'Unknown', profile: { name, ...(email ? { email } : {}) } })
}

const byRole = todo.reduce((m, t) => ({ ...m, [t.role]: (m[t.role] || 0) + 1 }), {})
console.log(`users: ${users.length} | already have a profile: ${users.filter((u) => have.has(String(u._id))).length} | to add: ${todo.length} | skipped (no name): ${noName}`)
console.log('to add by role:', JSON.stringify(byRole))

if (!apply) {
  console.log('Nothing was changed. Run again with --apply to add them.')
  process.exit(0)
}

const now = new Date()
let added = 0
for (const t of todo) {
  // $setOnInsert: if a profile appeared in the meantime, it is left exactly as it is
  const r = await profiles.updateOne({ user_id: t.userId }, { $setOnInsert: { user_id: t.userId, profile: t.profile, created_at: now, updated_at: now } }, { upsert: true })
  added += r.upsertedCount || 0
}
console.log(`Added ${added}. user_profiles now has ${await profiles.countDocuments()} documents.`)
process.exit(0)
