// Seeds the Super Admin sandbox database (therapypro_sandbox by default) with FAKE data only (*.example.test emails,
// no passwords). Production is only READ, for the game / Pao / plan catalogue. Run from the frontend folder:
//   dry run : mongosh "$MONGO_URI" --quiet --file scripts/seed-sandbox.mongosh.js
//   apply   : mongosh "$MONGO_URI" --quiet --eval "var APPLY = true" --file scripts/seed-sandbox.mongosh.js
//             (or --apply where your mongosh forwards it to process.argv)
// Applying REPLACES everything in the sandbox database (same as "Reset sandbox" on the Open modules page).
const path = require('path')
const { buildSandbox, CATALOGUE, SANDBOX_SUFFIX } = require(path.resolve(process.cwd(), 'api/_lib/sandboxSeed.cjs'))

const apply = (typeof APPLY !== 'undefined' && APPLY === true) || (Array.isArray(process.argv) && process.argv.includes('--apply'))
const sandboxName = (typeof process !== 'undefined' && process.env.SANDBOX_DB_NAME) || 'therapypro_sandbox'
const prod = db
const sdb = db.getSiblingDB(sandboxName)
if (sdb.getName() === prod.getName() || !sdb.getName().endsWith(SANDBOX_SUFFIX)) throw new Error('The sandbox must be its own *sandbox database.')

print(`${apply ? 'APPLY' : 'DRY RUN'}: sandbox database "${sdb.getName()}" (production "${prod.getName()}" is only read)`)
const gameIds = prod.getCollection('games').find({}, { _id: 1 }).limit(3).toArray().map((g) => g._id)
const data = buildSandbox({ ObjectId, now: new Date(), gameIds })

const existing = sdb.getCollectionNames().filter((n) => !n.startsWith('system.'))
print(`${apply ? 'Dropping' : 'Would drop'} ${existing.length} sandbox collection(s)${existing.length ? `: ${existing.join(', ')}` : ''}`)
if (apply) existing.forEach((n) => sdb.getCollection(n).drop())

for (const name of CATALOGUE) {
  const docs = prod.getCollection(name).find({}).limit(5000).toArray()
  print(`${apply ? 'Copy' : 'Would copy'} catalogue ${name}: ${docs.length}`)
  if (apply && docs.length) sdb.getCollection(name).insertMany(docs, { ordered: false })
}
for (const [name, docs] of Object.entries(data)) {
  print(`${apply ? 'Insert' : 'Would insert'} ${name}: ${docs.length}`)
  if (apply && docs.length) sdb.getCollection(name).insertMany(docs)
}
if (apply) sdb.getCollection('sandbox_meta').insertOne({ _id: 'seed', seeded_at: new Date(), version: 1 })
print(apply ? 'Done.' : 'Dry run only: nothing was written. Re-run with APPLY to write.')
