// One-time database change for "therapist reschedules":
//   1. the appointments validator must allow the status 'Reschedule Requested'
//   2. at most one OPEN reschedule request per appointment (unique index)
// Dry run (shows what would change):   node api/_lib/seeders/addRescheduleStatus.js
// Apply it:                            node api/_lib/seeders/addRescheduleStatus.js --apply
import { readFileSync } from 'node:fs'
import { MongoClient } from 'mongodb'

const STATUS = 'Reschedule Requested'
const apply = process.argv.includes('--apply')
const fromFile = () => { try { return readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('MONGO_URI='))?.slice(10).replace(/^["']|["']$/g, '') } catch { return '' } }
const uri = process.env.MONGO_URI || fromFile()
if (!uri) { console.error('MONGO_URI is not set. Run this from the frontend folder (it reads .env).'); process.exit(1) }

const client = new MongoClient(uri)
try {
  await client.connect()
  const db = client.db()
  console.log(`Database: ${db.databaseName}`)
  const info = (await db.listCollections().toArray()).find((c) => c.name === 'appointments')
  const validator = info?.options?.validator
  const list = validator?.$jsonSchema?.properties?.status?.enum
  if (!list) console.log('appointments has no status list in its validator: nothing to change there.')
  else if (list.includes(STATUS)) console.log('The validator already allows the new status.')
  else {
    console.log(`Statuses now: ${list.join(', ')}\nWill add: ${STATUS}`)
    if (apply) {
      list.push(STATUS)
      await db.command({ collMod: 'appointments', validator }) // level and action stay as they are
      console.log('Validator updated.')
    }
  }
  console.log('Index: reschedule_requests, one open request per appointment.')
  if (apply) {
    await db.collection('reschedule_requests').createIndex({ appointment_id: 1 }, { unique: true, partialFilterExpression: { status: 'open' }, name: 'one_open_request' })
    console.log('Index ready.')
  } else console.log('Dry run only. Add --apply to make these changes.')
} finally { await client.close() }
