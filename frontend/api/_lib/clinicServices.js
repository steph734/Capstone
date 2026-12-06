// The services a clinic offers, shown on Patient Home ("Our services") and used to preselect the booking page.
// Collection `services`: { slug, name, description, therapy_key, order, enabled }. The Owner can add, edit or hide one
// (enabled: false) later; nothing about the list is written into the page. The four below are only the seed data, saved
// once when the collection is empty.
// A service is shown only while at least one therapist who works here offers it (matched by position or specialty).
// A therapist on leave still counts: they come back, and hiding the service for a few weeks would only confuse patients.
// Inactive, terminated and for-review staff do not count.
import { therapyKey } from './profileClinical.js'

export const SERVICE_SEED = [
  { slug: 'cognitive', name: 'Cognitive Therapy', description: 'Memory, focus and thinking skills.', therapy_key: 'cognitive', order: 1 },
  { slug: 'speech-language', name: 'Speech and Language', description: 'Speaking, listening and understanding.', therapy_key: 'speech', order: 2 },
  { slug: 'physical', name: 'Physical Therapy', description: 'Movement, strength and recovery.', therapy_key: 'physical', order: 3 },
  { slug: 'occupational', name: 'Occupational Therapy', description: 'Daily skills, play and independence.', therapy_key: 'occupational', order: 4 },
]
// The booking page's own ids for the same services (src/data/sessionModes.js).
export const SLUG_TO_MODE = { cognitive: 'cognitive', 'speech-language': 'speech', physical: 'physical', occupational: 'occupational' }

async function seedIfEmpty(db) {
  const col = db.collection('services')
  if (await col.countDocuments({}, { limit: 1 })) return
  const now = new Date()
  // Upsert by slug: two first visits at the same time cannot create the services twice.
  await col.bulkWrite(SERVICE_SEED.map((s) => ({ updateOne: { filter: { slug: s.slug }, update: { $setOnInsert: { ...s, enabled: true, created_at: now, updated_at: now } }, upsert: true } })))
}

export async function listClinicServices(db) {
  await seedIfEmpty(db)
  const [rows, therapists] = await Promise.all([
    db.collection('services').find({ enabled: { $ne: false } }).sort({ order: 1 }).toArray(),
    db.collection('employees').find({ status: { $in: ['active', 'on_leave'] } }, { projection: { position: 1, specialty: 1 } }).toArray(),
  ])
  const offered = new Set(therapists.flatMap((t) => [therapyKey(t.position), therapyKey(t.specialty)]).filter(Boolean))
  return rows.filter((s) => offered.has(s.therapy_key)).map((s) => ({ slug: s.slug, name: s.name, description: s.description || '', key: s.therapy_key }))
}
