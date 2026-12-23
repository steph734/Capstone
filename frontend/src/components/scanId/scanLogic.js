// ID scanner: what Pao shows and says for each moment. Pure, so it is easy to test. All wording comes from the spec.
export const BRICKPATH_CODE = /^BRICKPATH-[A-Z]-\d{4,10}$/
export const POSE_BASE = '/attendance/poses/'

export const MOMENTS = {
  wait: { pose: 'pao-scan-wait', text: 'Show your ID card to the camera.', frame: 'ok', label: 'Camera preview' },
  not_id: { pose: 'pao-scan-not-id', text: "It's not an ID. Please try again.", frame: 'bad', label: 'Hand detected' },
  wrong_id: { pose: 'pao-scan-wrong-id', text: 'This is not a clinic ID. Please try again.', frame: 'bad', label: 'Not a BrickPath ID' },
}

const shortDay = (k) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
export function dateList(keys = []) {
  const s = keys.map(shortDay)
  return s.length <= 1 ? s.join('') : `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}`
}

const TIMING = {
  early: { pose: 'pao-scan-early', text: 'You are too early. Keep it up!', tone: 'good', chip: 'Early' },
  on_time: { pose: 'pao-scan-on-time', text: 'On time. Good job!', tone: 'good', chip: 'On time' },
  late: { pose: 'pao-scan-late', text: 'You are late. Please be early tomorrow.', tone: 'warn', chip: 'Late' },
  done: { pose: 'pao-scan-timeout', text: 'Great work today! See you tomorrow.', tone: 'good', chip: 'Done' },
  leaving_early: { pose: 'pao-scan-leaving-early', text: 'You are leaving early. Please complete your hours.', tone: 'warn', chip: 'Early' },
}

// The server answer -> what the success view shows.
export function describeResult(data) {
  const t = TIMING[data.timing] || TIMING.on_time
  const alerts = []
  if (data.lateStreak >= 5) alerts.push({ kind: 'late', title: `Late ${data.lateStreak} days in a row`, body: `${dateList(data.lateDates)}. A notice is on your attendance page and in your email.` })
  const n = data.absentDays?.length || 0
  if (n >= 2) alerts.push({ kind: 'absent', title: `Absent ${n} days without a leave request`, body: `${dateList(data.absentDays)}. A notice is on your attendance page and in your email.` })
  let pose = t.pose
  let text = t.text
  if (alerts.length) {
    pose = 'pao-scan-warn'
    text = n >= 2 ? `You were absent ${n} days without leave. Please send a leave request.` : `Late ${data.lateStreak} days in a row. Please be early tomorrow!`
  }
  return { pose, text, tone: alerts.length ? (n >= 2 ? 'bad' : 'warn') : t.tone, chip: t.chip, alerts, label: data.action === 'out' ? 'Time out' : 'Time in' }
}

// How long a success view stays: 5 seconds, or until X when an alert is shown.
export const autoCloseMs = (desc) => (desc.alerts.length ? null : 5000)
export const ERROR_RESET_MS = 3000

// A very small "is a hand or face filling the frame" test: the share of skin-coloured pixels in the middle of the picture.
// rgba = ImageData.data of a small thumbnail. This is a rule of thumb, not a trained model.
export function skinShare(rgba, w, h) {
  let skin = 0, total = 0
  const x0 = Math.floor(w * 0.25), x1 = Math.ceil(w * 0.75), y0 = Math.floor(h * 0.2), y1 = Math.ceil(h * 0.8)
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * w + x) * 4
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
      total += 1
      if (r > 95 && g > 40 && b > 20 && Math.max(r, g, b) - Math.min(r, g, b) > 15 && Math.abs(r - g) > 15 && r > g && r > b) skin += 1
    }
  }
  return total ? skin / total : 0
}
export const HAND_SHARE = 0.4
