// Pao for Slow-Motion Echo ("Echo Mountain"): the mountain hiker in a coral beanie and sweater, one pose per moment.
// `pose` is the file name in ECHO_ART/poses (pao-echo-<pose>). No plate, tray or props in any pose.
//
//   Start                  hello      "Let us echo!"
//   Pao says the word      ask        "win... dow..."  (the syllables heard so far)
//   Child's turn (mic on)  your-turn  "Your turn!"
//   Replay / Slower        hint       "One more time"
//   Said well              good       "Great echo!"
//   Not quite              oops       "Let's try slow"   (never "wrong")
//   New word               oh         "A new word!"
//   Level done             all-done   "Level done!"
//   Game done              rest       "See you soon!"
export const ECHO_ART = '/games/pao-echo-sprites-preview'
// The poses are low-resolution previews (png). When the artist's final SVGs are added to the same folder, change this to 'svg'.
export const POSE_EXT = 'png'
export const poseUrl = (pose) => `${ECHO_ART}/poses/pao-echo-${pose}.${POSE_EXT}`

export const ECHO_REACTIONS = {
  ready:     { pose: 'hello',     lines: ['Let us echo!'] },
  asking:    { pose: 'ask',       lines: ['{syllables}'] },
  yourTurn:  { pose: 'your-turn', lines: ['Your turn!'] },
  hint:      { pose: 'hint',      lines: ['One more time'] },
  great:     { pose: 'good',      lines: ['Great echo!'] },
  streak:    { pose: 'good',      lines: ['Wow! {n} in a row!'] },
  slower:    { pose: 'oops',      lines: ["Let's try slow"] },
  encourage: { pose: 'oops',      lines: ['You are so close!'] }, // after 2 slower tries on the same word
  newWord:   { pose: 'oh',        lines: ['A new word!'] },
  levelDone: { pose: 'all-done',  lines: ['Level done!'] },
  finished:  { pose: 'rest',      lines: ['See you soon!'] },
}
// What Pao says out loud on the results screen (the bubble there shows ECHO_REACTIONS.finished).
export const FINISH_SPEECH = 'Slow and steady. You did it, {name}!'

export const POSES = [...new Set(Object.values(ECHO_REACTIONS).map((r) => r.pose))]
export const REACTION_MS = 2200 // how long a one-off reaction stays
export const STREAK_EVERY = 3 // 'streak' on every 3rd first-try echo in a row
