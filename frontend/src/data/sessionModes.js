// Session mode options for booking an appointment — shared between the
// Appointments calendar page (where the mode is picked) and the booking
// form (where the picked mode is just displayed).
// The booking page calls the Home page's services by these ids. Home links use the service slug (?service=speech-language).
const SLUG_TO_MODE = { cognitive: 'cognitive', 'speech-language': 'speech', physical: 'physical', occupational: 'occupational' }
export const modeForServiceSlug = (slug) => SLUG_TO_MODE[String(slug || '').toLowerCase()] || null

export const SESSION_MODES = [
  { id: 'cognitive',    label: 'Cognitive Therapy' },
  { id: 'speech',       label: 'Speech and Language Therapy' },
  { id: 'physical',     label: 'Physical Therapy' },
  { id: 'occupational', label: 'Occupational Therapy' },
]
