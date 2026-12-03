// One place that turns a `branchs` record into the clinic details patients see: Patient Home ("Your clinic"),
// appointment details and the confirmation emails all use this, so they always match.
//   address_line1 / address_line2 / lat / lng are optional branch fields (the Owner sets them in My Profile).
//   Without them the older street / city / province (or the single `address`) are used. Phone and hours are only
//   shown when the branch has them: nothing is made up.
const str = (v) => (typeof v === 'string' ? v.trim() : '')
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function clinicOf(b) {
  if (!b) return null
  const name = str(b.branch_name)
  let line1 = str(b.address_line1)
  let line2 = str(b.address_line2)
  if (!line1 && !line2) {
    line1 = str(b.street)
    line2 = [str(b.city), str(b.province)].filter(Boolean).join(', ')
    if (!line1 && !line2) line1 = str(b.address)
  }
  const lat = num(b.lat)
  const lng = num(b.lng)
  const addressText = [line1, line2].filter(Boolean).join(', ')
  const full = [name, addressText].filter(Boolean).join(', ')
  const query = lat != null && lng != null ? `${lat},${lng}` : full
  return {
    name, line1, line2, lat, lng, full, addressText,
    phone: str(b.contact_number),
    street: str(b.address_line1) ? str(b.address_line1).split(',')[0].trim() : str(b.street),
    mapsUrl: query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '',
  }
}

// The clinic of the therapist (employee) on an appointment. One small read each; null when unknown.
export async function clinicForEmployee(db, employeeId) {
  if (!employeeId) return null
  const e = await db.collection('employees').findOne({ _id: employeeId }, { projection: { branch_id: 1 } })
  if (!e?.branch_id) return null
  return clinicOf(await db.collection('branchs').findOne({ _id: e.branch_id }))
}
