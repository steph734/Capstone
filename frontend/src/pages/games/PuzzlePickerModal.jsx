import { useEffect, useState } from 'react'
import PaoPuzzle from '../../components/puzzle-workshop/PaoPuzzle'
import { SETS, LEVEL_SHAPES, LEVEL_LABEL, SHAPE_PATH } from '../../components/puzzle-workshop/puzzleRules'
import { speakPao } from '../../utils/paoVoice'
import { PUZZLE_LINES, pickLine } from '../../utils/paoLines'
import '../../components/puzzle-workshop/puzzleWorkshop.css'

const LAST_KEY = 'puzzle_pals_last'
const readLast = () => { try { const v = localStorage.getItem(LAST_KEY); return SETS.some((s) => s.id === v) ? v : 'animals' } catch { return 'animals' } }
const saveLast = (id) => { try { localStorage.setItem(LAST_KEY, id) } catch { /* no-op */ } }

// "Pick a puzzle": six picture sets, three shape levels, Surprise me, Start.
export default function PuzzlePickerModal({ lang = 'en', onStart, onBack }) {
  const [setId, setSetId] = useState(readLast)
  const [level, setLevel] = useState('easy')

  useEffect(() => {
    speakPao(pickLine(PUZZLE_LINES.pickPuzzle, lang), { pitch: 1.62, rate: 1.1 })
  }, []) // eslint-disable-line

  return (
    <div className="pzp" role="dialog" aria-modal="true" aria-label="Pick a puzzle">
      <div className="pzp-dialog">
        <div className="pzp-pao" aria-hidden="true"><PaoPuzzle pose="hello" height={110} /></div>
        <h2>Pick a puzzle</h2>
        <p className="pzp-sub">Choose the pictures and the shapes.</p>

        <h3>Pictures</h3>
        <div className="pzp-grid" role="radiogroup" aria-label="Pictures">
          {SETS.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={s.id === setId} className={`pzp-card${s.id === setId ? ' sel' : ''}`} onClick={() => setSetId(s.id)}>
              {s.id === setId && <span className="tick" aria-hidden="true">✓</span>}
              <span className="pzp-icon" aria-hidden="true">{s.icon}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        <h3>Shapes</h3>
        <div className="pzp-grid" role="radiogroup" aria-label="Shapes">
          {Object.keys(LEVEL_SHAPES).map((lv) => (
            <button key={lv} type="button" role="radio" aria-checked={lv === level} className={`pzp-card${lv === level ? ' sel' : ''}`} onClick={() => setLevel(lv)}>
              {lv === level && <span className="tick" aria-hidden="true">✓</span>}
              <span className="pzp-minis" aria-hidden="true">
                {LEVEL_SHAPES[lv].map((sh) => (
                  <svg key={sh} viewBox="0 0 100 100"><path d={SHAPE_PATH[sh]} fill="#5c340c" stroke="#3c2006" strokeWidth="6" strokeLinejoin="round" /></svg>
                ))}
              </span>
              <span>{LEVEL_LABEL[lv]}</span>
              <span className="pzp-sm">{LEVEL_SHAPES[lv].join(', ')}</span>
            </button>
          ))}
        </div>

        <div className="pzp-actions">
          <button type="button" className="pzp-act surprise" onClick={() => onStart({ setId: 'surprise', level: 'surprise' })}>Surprise me</button>
          <button type="button" className="pzp-act start" onClick={() => { saveLast(setId); onStart({ setId, level }) }}>Start</button>
        </div>
        <button type="button" className="pzp-back" onClick={onBack}>← Back</button>
      </div>
    </div>
  )
}
