// Birthdate typing helpers. The stored value is always 'YYYY-MM-DD' ('' while incomplete or invalid);
// the parent sees and types mm/dd/yyyy.
const pad = (n) => String(n).padStart(2, '0')
export const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`
export const todayIso = (now = new Date()) => isoOf(now.getFullYear(), now.getMonth() + 1, now.getDate())
export const textOf = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[2]}/${m[3]}/${m[1]}` : '' }

// Keeps only digits and slashes and adds the slashes while typing. `prev` is the text before this keystroke,
// so that deleting never puts a slash back.
export function maskDate(raw, prev = '') {
  const iso = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/.exec(raw) // pasted 2019-03-05
  if (iso) return `${pad(iso[2])}/${pad(iso[3])}/${iso[1]}`
  // A slash typed right after an added one is ignored.
  const parts = String(raw).replace(/[.\- ]/g, '/').replace(/[^\d/]/g, '').replace(/\/{2,}/g, '/').split('/')
  const out = []
  let carry = ''
  for (let i = 0; i < 3; i += 1) {
    if (i >= parts.length && !carry) break
    const seg = carry + (parts[i] || '')
    const size = i < 2 ? 2 : 4
    out.push(seg.slice(0, size))
    carry = seg.slice(size)
  }
  let text = out.join('/')
  if (raw.length > prev.length && out.length < 3 && out[out.length - 1]?.length === 2) text += '/'
  return text
}

// 'mm/dd/yyyy' -> { iso } when it is a real date from 1900 up to `max`, else { iso: '', error }.
export function parseDate(text, max = todayIso()) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text || '')
  if (!m) return { iso: '', error: 'Enter the date as mm/dd/yyyy.' }
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return { iso: '', error: 'That date does not exist.' }
  const iso = isoOf(year, month, day)
  if (year < 1900) return { iso: '', error: 'Check the year.' }
  if (iso > max) return { iso: '', error: 'The birthdate cannot be in the future.' }
  return { iso }
}
