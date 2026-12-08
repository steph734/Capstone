// One-time database change for "the guardian picks a different therapist":
//   adds the optional field appointments.original_employee_id (objectId or null) to the existing validator.
// It reads the CURRENT validator and adds to it; nothing else is changed. Safe to run again.
// Dry run (shows what would change):   node api/_lib/seeders/addOriginalEmployee.js
// Apply it:                            node api/_lib/seeders/addOriginalEmployee.js --apply
import { readFileSync } from 'node:fs'
import { MongoClient } from 'mongodb'

const FIELD = 'original_employee_id'
const apply = process.argv.includes('--apply')
const fromFile = () => { try { return readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('MONGO_URI='))?.slice(10).replace(/^["']|["']$/g, '') } catch { return '' } }
const uri = process.env.MONGO_URI || fromFile()
if (!uri) { console.error('MONGO_URI is not set. Run this from the frontend folder with MONGO_URI set.'); process.exit(1) }

const client = new MongoClient(uri)
try {
  await client.connect()
  const db = client.db()
  console.log(`Database: ${db.databaseName}`)
  const info = (await db.listCollections().toArray()).find((c) => c.name === 'appointments')
  const validator = info?.options?.validator
  const properties = validator?.$jsonSchema?.properties
  if (!properties) console.log('appointments has no field list in its validator: nothing to change.')
  else if (properties[FIELD]) console.log(`The validator already describes ${FIELD}.`)
  else {
    console.log(`Will add the optional field ${FIELD} (objectId or null).`)
    if (apply) {
      properties[FIELD] = { bsonType: ['objectId', 'null'], description: 'Therapist before the guardian picked a new time.' }
      await db.command({ collMod: 'appointments', validator }) // level and action stay as they are
      console.log('Validator updated.')
    } else console.log('Dry run only. Add --apply to make this change.')
  }
} finally { await client.close() }
