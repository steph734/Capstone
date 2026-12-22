// Pao the Panda: the 23 official sprites (public/games/{name}.png), used exactly as drawn.
// Only `height` is ever set; the width follows from the picture, so Pao is never stretched.
// The props (the "ah" bubble, arrows, notes, lamp, stars) are part of each sprite. The ground shadow is not: it is drawn here in CSS.
//
//   <PaoPanda name="encourage" height={300} />
//   PAO_NAMES   the 23 names, as on the sheet
//   PAO_FOR     which sprite to use for which moment (see the moment table in the Pao brief)
export const PAO_NAMES = [
  'look-left', 'look-right', 'look-up', 'look-down', 'point-up', 'point-down', 'point-side', 'spot',
  'cup-ear', 'say-ah', 'say-ee', 'say-oo', 'say-mm', 'slow', 'rhyme', 'build',
  'paint', 'read', 'idea', 'thumbsup', 'encourage', 'star-eyes', 'heart-eyes',
]

export const PAO_FOR = {
  idleRight: 'look-right', idleLeft: 'look-left',
  greeting: 'encourage', welcome: 'encourage', yourTurn: 'encourage', keepGoing: 'encourage',
  pointUp: 'point-up', pointDown: 'point-down', pointSide: 'point-side',
  watch: 'point-side',
  look: 'spot', find: 'spot', hint: 'spot', tryAgain: 'spot',
  listen: 'cup-ear', hearAgain: 'cup-ear',
  slow: 'slow',
  tip: 'idea',
  correct: 'thumbsup', confirmed: 'thumbsup', approved: 'thumbsup',
  bigWin: 'star-eyes', threeStars: 'star-eyes', levelUp: 'star-eyes',
  thanks: 'heart-eyes', favorite: 'heart-eyes', praise: 'heart-eyes', parentMessage: 'heart-eyes',
  rhyme: 'rhyme', song: 'rhyme',
  build: 'build', puzzle: 'build',
  paint: 'paint', draw: 'paint', color: 'paint',
  read: 'read', story: 'read', notes: 'read',
  error: 'look-down', // a real problem that is not the child's fault: calm, with a short message. There is no sad or scolding pose.
}

// The picture's size: all 23 files share one canvas (563 x 752), so the box is the same for every pose.
const RATIO = 563 / 752
// Where the feet end inside that canvas (from the top), and the body's centre, as fractions of the box.
const FEET = 735 / 752
const BODY_X = 0.467
const MIN_HEIGHT = 64
const FALLBACK = '/pao/svg/pao-great.svg' // the old single panda, only used when a name is unknown

export default function PaoPanda({ name = 'look-right', height = 300, label, shadow = true, className, style }) {
  const known = PAO_NAMES.includes(name)
  const h = Math.max(MIN_HEIGHT, Math.round(height))
  const w = Math.round(h * RATIO)
  const alt = label ?? `Pao the Panda, ${name}`
  const drop = Math.round(h * (1 - FEET)) // feet to the bottom edge of the box
  return (
    <span className={className} style={{ position: 'relative', display: 'inline-block', width: w, height: h, lineHeight: 0, flex: 'none', ...style }}>
      {shadow && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute', zIndex: 0, left: `${BODY_X * 100}%`, bottom: drop - 7, transform: 'translateX(-50%)',
            width: Math.round(w * 0.56), height: 14, borderRadius: '50%', background: 'rgba(0,0,0,.14)',
          }}
        />
      )}
      <img
        src={known ? `/games/${name}.png` : FALLBACK}
        alt={alt}
        width={known ? w : h}
        height={h}
        draggable={false}
        style={{ position: 'relative', zIndex: 1, display: 'block', height: h, width: known ? w : 'auto', objectFit: 'contain' }}
      />
    </span>
  )
}
