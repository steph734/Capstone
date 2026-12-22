import { useState } from 'react'
import { Bars, CheckI, Chevron, Clock, Home, Replay, StarI, TurtleIcon, EcModal, WordPic, Speaker } from './echoUi'
import { PaoStage } from './EchoPao'
import BadgeMedal from '../BadgeMedal'
import { ECHO_REACTIONS } from '../../games/echo/paoReactions'

// ─── Setup: title, LEVEL tiles, SPEED segmented control, one-syllable toggle, "Let us go!" ───────────────────────

export function SetupScreen({ levels, paces, onStart }) {
  const [levelId, setLevelId] = useState(1)
  const [paceId, setPaceId] = useState('slow')
  const [scaffold, setScaffold] = useState(true) // same default as before: echo one syllable at a time
  return (
    <section className="ec-card ec-setup" aria-labelledby="ec-title">
      <h1 id="ec-title">Slow-Motion Echo</h1>
      <p className="ec-sub">Listen slowly, then say it back.</p>

      <div className="ec-label" id="ec-lvl-l">LEVEL</div>
      <div className="ec-levels" role="radiogroup" aria-labelledby="ec-lvl-l">
        {levels.map((lvl) => {
          const on = levelId === lvl.id
          return (
            <button key={lvl.id} type="button" role="radio" aria-checked={on} className={`ec-level${on ? ' on' : ''}`} onClick={() => setLevelId(lvl.id)}>
              <span className="ec-num">{lvl.id}</span>
              <span className="ec-level-t"><b>{lvl.label}</b><small>{lvl.sub}</small></span>
              {on && <span className="ec-level-check"><CheckI size={16} /></span>}
            </button>
          )
        })}
      </div>

      <div className="ec-label" id="ec-spd-l">SPEED</div>
      <div className="ec-seg" role="radiogroup" aria-labelledby="ec-spd-l">
        {paces.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={paceId === p.id} className={`ec-segbtn${paceId === p.id ? ' on' : ''}`} onClick={() => setPaceId(p.id)}>{p.label}</button>
        ))}
      </div>

      <div className="ec-toggle-row">
        <b id="ec-scaffold-l">One syllable at a time</b>
        <button type="button" role="switch" aria-checked={scaffold} aria-labelledby="ec-scaffold-l" className={`ec-switch${scaffold ? ' on' : ''}`} onClick={() => setScaffold((v) => !v)}><i /></button>
      </div>

      <button type="button" className="ec-go" onClick={() => onStart({ levelId, paceId, scaffold })} data-autofocus>Let us go! <Chevron size={24} /></button>
    </section>
  )
}

// ─── Results ─────────────────────────────────────────────────────────────────────

export function ResultsScreen({ stats, stars, paceLabel, nextLevel, sayLine, badge, preview, onReplay, onNext, onExit }) {
  const total = stats.words.length
  const recommend = total > 0 && stats.firstTry / total >= 0.8
  return (
    <EcModal onClose={onExit} width={760} label="Results" className="ec-results">
      <div className="ec-res-pao"><PaoStage view="finished" /></div>
      <h2 className="ec-res-title">You echoed all {total} words!</h2>
      <p className="ec-res-says">Pao says: &ldquo;{sayLine || ECHO_REACTIONS.finished.lines[0]}&rdquo;</p>
      <div className="ec-res-stars" role="img" aria-label={`${stars} out of 3 stars`}>
        {[1, 2, 3].map((n) => <StarI key={n} size={n === 2 ? 64 : 48} className={n <= stars ? 'ec-gold' : 'ec-dark'} />)}
      </div>
      <div className="ec-stat-grid">
        <div><span className="ec-tile-i" style={{ background: '#1B5E34' }}><CheckI size={22} /></span><b>{stats.firstTry} of {total}</b><small>First try</small></div>
        <div><span className="ec-tile-i" style={{ background: '#8A4B00' }}><TurtleIcon size={26} /></span><b>{stats.slower}</b><small>Slower tries</small></div>
        <div><span className="ec-tile-i" style={{ background: '#0F5B66' }}><Replay size={20} /></span><b>{stats.replays}</b><small>Replays</small></div>
        <div><span className="ec-tile-i" style={{ background: '#5B3FC4' }}><Clock size={20} /></span><b>{paceLabel}</b><small>Speed</small></div>
      </div>
      <div className="ec-words">
        {stats.words.map((w, i) => (
          <div key={i} className="ec-wordcard">
            <span className={`ec-wbadge ${w.slower ? 'amber' : 'green'}`} aria-label={w.slower ? 'Needed a slower try' : 'Echoed'}>{w.slower ? <TurtleIcon size={16} /> : <CheckI size={14} />}</span>
            <WordPic word={w.word} size={46} />
            <b>{w.syllables.join('·')}</b>
          </div>
        ))}
      </div>
      <div className="ec-suggest">
        <span className="ec-suggest-ico"><Bars size={22} /></span>
        <div className="ec-suggest-t">
          {recommend && nextLevel
            ? <><b>Ready for Level {nextLevel.id}?</b><small>{nextLevel.sub}</small></>
            : <><b>Play again at this level</b><small>A little more practice makes it easier.</small></>}
        </div>
      </div>
      {badge && (
        <div className="ec-badge-row">
          {badge.real ? <BadgeMedal shape={badge.real.shape} colour={badge.real.colour} symbol={badge.real.symbol} size={52} /> : <span className="ec-badge-ico"><Speaker size={24} /></span>}
          <div><b>Badge earned: {badge.real ? badge.real.name : 'Echo Master'}</b><small>Every syllable said clearly across all {badge.totalLevels} levels. Echo Scarf unlocked in Customize Pao!</small></div>
        </div>
      )}
      {!badge && stats.levelsMastered > 0 && stats.levelsMastered < stats.totalLevels && (
        <p className="ec-mastered">{stats.levelsMastered} of {stats.totalLevels} levels said perfectly clear. Keep going for the Echo Master badge!</p>
      )}
      <div className="ec-res-btns">
        <button type="button" className="ec-btn green" onClick={onReplay} data-autofocus><Replay size={20} /> Play again</button>
        {nextLevel && <button type="button" className="ec-btn purple" onClick={onNext}><Bars size={20} /> Try Level {nextLevel.id}</button>}
        <button type="button" className="ec-btn light" onClick={onExit}><Home size={20} /> All games</button>
      </div>
      {preview && <p className="ec-foot">Preview · this score was not saved</p>}
    </EcModal>
  )
}
