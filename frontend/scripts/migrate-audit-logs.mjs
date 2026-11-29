// Moves everything from `audit_logs` and `financial_audit_logs` into `auditlogs`, so the app uses one audit collection.
//   node scripts/migrate-audit-logs.mjs            preview only: shows what would change, writes nothing
//   node scripts/migrate-audit-logs.mjs --apply    does it
// Safe to run more than once. It never deletes or drops the old collections; do that yourself after checking the result.
// Needs MONGO_URI (frontend/.env).
process.loadEnvFile?.(new URL('../.env', import.meta.url))
const { getDb } = await import('../api/_lib/mongo.js')
const { financeSentence } = await import('../api/_lib/finance.js')

const apply = process.argv.includes('--apply')
const say = (m) => console.log(apply ? m : `[preview] ${m}`)
const db = await getDb()
const SOURCES = ['audit_logs', 'financial_audit_logs']
const target = db.collection('auditlogs')

// The one validator for the merged collection: the readable fields are required, the detail fields are optional.
const VALIDATOR = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['user_id', 'action', 'ip_address', 'description', 'created_at'],
    properties: {
      user_id: { bsonType: ['objectId', 'null'] }, // null for actions taken by the system itself
      action: { bsonType: 'string' },
      ip_address: { bsonType: 'string' },
      description: { bsonType: 'string' },
      created_at: { bsonType: 'date' },
      role: { bsonType: 'string' },
      patient_id: { bsonType: ['objectId', 'string', 'null'] },
      note_id: { bsonType: ['objectId', 'null'] },
      meta: { bsonType: 'object' },
      entity: { bsonType: 'string' }, // billing actions: what was changed (invoice, expense, ...)
      entity_id: { bsonType: ['objectId', 'string', 'null'] },
      legacy_id: { bsonType: 'objectId' }, // the _id the row had in its old collection
    },
  },
}

const info = (await db.listCollections({ name: 'auditlogs' }).toArray())[0]
console.log('Current auditlogs validator:', JSON.stringify(info?.options?.validator || null))
say(`auditlogs rows: ${await target.countDocuments()}`)
for (const name of SOURCES) say(`${name} rows: ${await db.collection(name).countDocuments()}`)

// 1. let auditlogs accept the detail fields (must happen BEFORE the new code is deployed)
say('set the merged validator on auditlogs')
if (apply) {
  if (!info) await db.createCollection('auditlogs', { validator: VALIDATOR, validationLevel: 'moderate' })
  else await db.command({ collMod: 'auditlogs', validator: VALIDATOR, validationLevel: 'moderate', validationAction: 'error' })
}

// 2. no automatic deletion: this collection now holds the clinical record
for (const ix of await target.indexes().catch(() => [])) {
  if (ix.expireAfterSeconds == null) continue
  say(`remove the auto-delete index "${ix.name}"`)
  if (apply) await target.dropIndex(ix.name)
}

// 3. copy the rows. An audit_logs row that already has a readable twin is completed in place; the rest are inserted.
const moved = (id) => target.findOne({ $or: [{ _id: id }, { legacy_id: id }] }, { projection: { _id: 1 } })
for (const name of SOURCES) {
  let completed = 0
  let inserted = 0
  let already = 0
  for await (const row of db.collection(name).find().sort({ created_at: 1 })) {
    if (await moved(row._id)) { already += 1; continue }
    const detail = {
      legacy_id: row._id,
      ...(row.role ? { role: row.role } : {}),
      ...(row.patient_id ? { patient_id: row.patient_id } : {}),
      ...(row.note_id ? { note_id: row.note_id } : {}),
      ...(row.entity ? { entity: row.entity } : {}),
      ...(row.entity_id ? { entity_id: row.entity_id } : {}),
      ...(row.meta ? { meta: row.meta } : {}),
    }
    // Only audit_logs rows were written twice: same person, same action, a few seconds apart.
    const twin = name === 'audit_logs' && row.user_id && await target.findOne({
      user_id: row.user_id, action: row.action, legacy_id: { $exists: false }, note_id: { $exists: false },
      created_at: { $gte: new Date(row.created_at.getTime() - 5000), $lte: new Date(row.created_at.getTime() + 5000) },
    }, { sort: { created_at: 1 } })
    if (twin) {
      completed += 1
      if (apply) await target.updateOne({ _id: twin._id }, { $set: detail })
      continue
    }
    inserted += 1
    if (apply) {
      await target.insertOne({
        _id: row._id, user_id: row.user_id || null, action: String(row.action), ip_address: String(row.ip || 'unknown'),
        description: name === 'financial_audit_logs'
          ? financeSentence(row.role, row.action)
          : `${row.role || 'User'} ${String(row.action).replace(/_/g, ' ')}${row.note_id ? ` [note ${String(row.note_id)}]` : ''}`,
        created_at: row.created_at, ...detail,
      })
    }
  }
  say(`${name} -> already moved: ${already}, matched to an existing row: ${completed}, added as new rows: ${inserted}`)
}
if (!apply) console.log('(preview: the matched/added split can differ slightly from the real run, because nothing was linked yet)')

// 4. indexes the note and billing records are looked up by
say('indexes on auditlogs: note_trail, user_note_action, entity_trail')
if (apply) {
  await target.createIndex({ note_id: 1, created_at: -1 }, { name: 'note_trail' })
  await target.createIndex({ user_id: 1, note_id: 1, action: 1, created_at: -1 }, { name: 'user_note_action' })
  await target.createIndex({ entity: 1, entity_id: 1, created_at: -1 }, { name: 'entity_trail' })
  let missing = 0
  for (const name of SOURCES) {
    for await (const row of db.collection(name).find({}, { projection: { _id: 1 } })) if (!(await moved(row._id))) missing += 1
  }
  console.log(missing
    ? `NOT COMPLETE: ${missing} old rows are not in auditlogs. Run again before deleting anything.`
    : `Done: every row from ${SOURCES.join(' and ')} is in auditlogs. After the new code is deployed, run this once more, check the app, then drop them.`)
} else console.log('Nothing was changed. Run again with --apply to do it.')
process.exit(0)
