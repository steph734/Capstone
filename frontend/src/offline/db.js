// The local database (IndexedDB, through Dexie). This is the device's copy of
// the data a therapist needs during a session, plus the "outbox": the list of
// changes that still have to be sent to the server.
//
// Only data for the signed-in user is kept here, and everything is erased on
// logout (see clearAll below, called from handleLogout in App.jsx).
import Dexie from 'dexie'

export const db = new Dexie('therapypro-offline')

// Only fields we search by are listed ("indexes"); records can hold any other fields.
//   syncStatus: 'pending' (not on the server yet) | 'synced'
//   outbox.seq is an auto-number, so changes are sent in the order they were made.
db.version(1).stores({
  patients: '_id, updated_at',
  appointments: '_id, employee_id, session_date, syncStatus, updated_at',
  soapNotes: '_id, patient_id, syncStatus, updated_at',
  gameSessions: '_id, patient_id, syncStatus',
  speechRecordings: '_id, patient_id, syncStatus',
  outbox: '++seq, collection, docId',
  meta: 'key', // small settings such as { key: 'lastSyncTime', value: '2026-10-22T...' }
})

// Version 2 adds two tables for the patient and owner sides:
//   leaveDecisions: an owner's approve/decline of a therapist leave request, made offline
//   readCache:      the last good answer of read-only pages (dashboards, notes list ...), kept encrypted
db.version(2).stores({
  leaveDecisions: '_id, syncStatus',
  readCache: 'key',
})

// Version 3 adds three more kinds of change made offline:
//   leaveRequests:      a therapist's leave request
//   appointmentChanges: a therapist's reschedule / complete / archive of an appointment (one row per action)
//   attendanceScans:    a staff ID card the owner scanned while the clinic had no internet
db.version(3).stores({
  leaveRequests: '_id, syncStatus',
  appointmentChanges: '_id, appointment_id, syncStatus',
  attendanceScans: '_id, syncStatus',
})

// Tables that hold synced records (everything except outbox, meta and readCache).
export const SYNCED_COLLECTIONS = ['patients', 'appointments', 'soapNotes', 'gameSessions', 'speechRecordings', 'leaveDecisions', 'leaveRequests', 'appointmentChanges', 'attendanceScans']

// Wipes every table. Called on logout so nothing clinical stays on a shared device.
// Other modules (e.g. the encryption key cache) register here to forget what they hold in memory.
const clearHooks = []
export const onClear = (fn) => clearHooks.push(fn)

export async function clearAll() {
  await Promise.all(db.tables.map((t) => t.clear()))
  clearHooks.forEach((fn) => { try { fn() } catch { /* nothing to forget */ } })
}

export async function getMeta(key, fallback = null) {
  const row = await db.meta.get(key)
  return row ? row.value : fallback
}
export const setMeta = (key, value) => db.meta.put({ key, value })
