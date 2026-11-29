// The picture shown for someone without a photo: their initials on a green gradient circle.
export const initialsOf = (name) => String(name || '?').replace(/\(.*?\)/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'

export function initialsAvatar(name) {
  const text = initialsOf(name).replace(/[<>&"']/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f6b58"/><stop offset="1" stop-color="#55a08a"/></linearGradient></defs><rect width="96" height="96" rx="48" fill="url(#g)"/><text x="48" y="60" text-anchor="middle" font-family="Poppins,Arial,sans-serif" font-size="34" font-weight="700" fill="#fff">${text}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
