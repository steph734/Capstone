// Help & Support: everything that differs between the Owner, Therapist and Patient pages lives here (section 2 of the
// brief). The page itself is ONE component (HelpSupportPage). Popular topics, the FAQ, reply time, online status and the
// contact details come from the server (GET /api/support/config), so the clinic can change them without a code change.
import { Building2, Bug, CalendarDays, CircleDollarSign, FileText, Gamepad2, HelpCircle, UserRound, Users } from 'lucide-react'

const OWNER_CATEGORIES = [
  { id: 'billing', label: 'Billing' }, { id: 'appointments', label: 'Appointments' }, { id: 'account', label: 'Account' },
  { id: 'staff', label: 'Staff' }, { id: 'bug', label: 'Bug report' }, { id: 'other', label: 'Other' },
]
const THERAPIST_CATEGORIES = [
  { id: 'schedule', label: 'Schedule' }, { id: 'patients', label: 'Patients' }, { id: 'soap', label: 'Notes & SOAP' },
  { id: 'account', label: 'Account' }, { id: 'bug', label: 'Bug report' }, { id: 'other', label: 'Other' },
]
const PATIENT_CATEGORIES = [
  { id: 'booking', label: 'Booking' }, { id: 'payment', label: 'Payment' }, { id: 'account', label: 'Account' },
  { id: 'technical', label: 'Technical problem' }, { id: 'other', label: 'Other' },
]

export const ROLE_CONFIG = {
  Owner: {
    subtitle: 'Ask Pao, or send a ticket to our support team',
    paoText: 'How to verify a payment, add a branch, invite staff or reschedule a session.',
    ticketText: 'For payments, accounts or anything Pao cannot fix.',
    categories: OWNER_CATEGORIES, urgency: true, fields: ['branch', 'patient'], showBranch: true,
    info: 'Do not include passwords or full card numbers in your message.',
    topicsTitle: 'Popular help topics', topicsSub: 'Quick guides, no ticket needed',
  },
  Therapist: {
    subtitle: 'Ask Pao, or send a ticket to our support team',
    paoText: 'How to sign a SOAP note, share it with a guardian, or change a session time.',
    ticketText: 'For schedule, notes or account problems Pao cannot fix.',
    categories: THERAPIST_CATEGORIES, urgency: true, fields: ['branch', 'patient'], showBranch: true,
    info: 'Do not include patient names with clinical details, passwords or card numbers.',
    topicsTitle: 'Popular help topics', topicsSub: 'Quick guides, no ticket needed',
  },
  Patient: {
    subtitle: 'Get help with using Therapy Pro',
    paoText: 'How to book a session, pay, message your therapist or read your notes.',
    ticketText: 'For payments, bookings or anything Pao cannot fix.',
    categories: PATIENT_CATEGORIES, urgency: false, fields: ['appointment'], showBranch: false, faq: true, contact: true,
    info: 'Do not include your password or full card number in your message.',
    topicsTitle: 'Popular topics', topicsSub: 'Quick guides, no ticket needed',
  },
}

export const URGENCY_OPTIONS = [
  { id: 'can_wait', title: 'Can wait', sub: 'A question or small issue' },
  { id: 'soon', title: 'Soon', sub: 'Slowing down my work' },
  { id: 'blocks_work', title: 'Blocks my work', sub: 'Cannot see patients' },
]

// Category icon in a soft coloured square (never red). Tickets saved before the new categories use the stored category.
const ICONS = {
  billing: [CircleDollarSign, 'orange'], payment: [CircleDollarSign, 'orange'],
  appointments: [CalendarDays, 'blue'], schedule: [CalendarDays, 'blue'], booking: [CalendarDays, 'blue'],
  soap: [FileText, 'orange'], patients: [Users, 'green'], staff: [Users, 'green'],
  account: [UserRound, 'green'], bug: [FileText, 'green'], technical: [Bug, 'violet'], other: [HelpCircle, 'grey'], question: [HelpCircle, 'blue'],
  game_request: [Gamepad2, 'violet'], branch: [Building2, 'green'],
}
export const iconFor = (t) => ICONS[t.topic] || ICONS[t.category] || ICONS.other

const ALL_LABELS = Object.fromEntries([...OWNER_CATEGORIES, ...THERAPIST_CATEGORIES, ...PATIENT_CATEGORIES].map((c) => [c.id, c.label]))
const LEGACY = { bug: 'Bug report', billing: 'Billing', account: 'Account', question: 'Question', other: 'Other', game_request: 'Game request', branch: 'Branch' }
export const categoryLabel = (t) => ALL_LABELS[t.topic] || LEGACY[t.category] || 'Other'

export const STATUS_CHIP = {
  open: { label: 'Open', tone: 'blue' }, in_progress: { label: 'In progress', tone: 'blue' },
  replied: { label: 'Support replied', tone: 'orange' }, resolved: { label: 'Resolved', tone: 'green' },
}
export const FILTERS = [['', 'All'], ['open', 'Open'], ['replied', 'Replied'], ['resolved', 'Resolved']]

// Dates in the clinic timezone.
const MANILA = { timeZone: 'Asia/Manila' }
const dayKey = (d) => new Date(d).toLocaleDateString('en-CA', MANILA)
export function timeAgo(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs} ${hrs === 1 ? 'hour' : 'hours'} ago`
  const days = Math.floor(hrs / 24)
  return days < 14 ? `${days} ${days === 1 ? 'day' : 'days'} ago` : new Date(iso).toLocaleDateString('en-US', { ...MANILA, month: 'short', day: 'numeric' })
}
export function stamp(iso) {
  const t = new Date(iso).toLocaleTimeString('en-US', { ...MANILA, hour: 'numeric', minute: '2-digit' })
  const today = dayKey(new Date()), that = dayKey(iso)
  if (that === today) return `Today, ${t}`
  if (that === dayKey(new Date(Date.now() - 86400000))) return `Yesterday, ${t}`
  return `${new Date(iso).toLocaleDateString('en-US', { ...MANILA, month: 'short', day: 'numeric' })}, ${t}`
}
export const fullStamp = (iso) => new Date(iso).toLocaleString('en-US', { ...MANILA, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// Suggestions while typing a subject: simple keyword matching against the topics (and the patient FAQ). 2 to 3 results.
const STOP = new Set(['the', 'and', 'for', 'with', 'not', 'cannot', 'cant', 'can', 'my', 'does', 'did', 'how', 'why', 'what', 'when', 'where', 'this', 'that', 'from', 'have', 'has', 'are', 'was', 'you', 'your'])
const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w))
export function relatedHelp(subject, topics = [], faq = []) {
  const ws = words(subject)
  if (!ws.length) return []
  const pool = [
    ...topics.map((t) => ({ kind: 'topic', title: t.title, text: t.title, ref: t })),
    ...faq.map((f) => ({ kind: 'faq', title: f.q, text: `${f.q} ${f.a}`, ref: f })),
  ]
  return pool
    .map((p) => { const hay = words(p.text); const hits = ws.filter((w) => hay.some((h) => h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5)))).length; return { ...p, score: hits } })
    .filter((p) => p.score > 0).sort((a, b) => b.score - a.score).slice(0, 3)
}
