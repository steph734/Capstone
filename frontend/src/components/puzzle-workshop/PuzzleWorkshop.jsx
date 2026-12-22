import { useEffect, useRef, useState } from "react";
import GameFinishScreen from "../GameFinishScreen";
import PaoPuzzle from "./PaoPuzzle";
import { useSpeech } from "../picture-word-game/ui";
import { fetchGameBadge } from "../../utils/gameProgress";
import {
  ORDER, ROUNDS, MISSES_FOR_HINT, SHAPE_PATH, POS_WORD, buildRound, judge, refOf,
  pieceSrc, holeSrc, itemName, promptText, hintText,
} from "./puzzleRules";
import "./puzzleWorkshop.css";

// Puzzle Pals "Workshop": 3 holes (on top / next to / under), 3 pieces in the tray, 3 rounds.
// Drag a piece or tap it then tap the hole. Wrong never costs anything: the piece goes back and Pao says "Try again".
const GOOD_MS = 1500;
const OOPS_MS = 1300;
const HOLE_LABEL = { top: "On top", under: "Under", nextTo: "Next to" };

function Pic({ src, alt = "", className, style }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return <img src={src} alt={alt} className={className} style={style} draggable={false} onError={() => setBad(true)} />;
}

// A painted wooden piece: the shape in the piece colour, with its picture on top.
export function Piece({ item, className = "" }) {
  return (
    <span className={`pz-piece ${className}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <path d={SHAPE_PATH[item.shape]} fill={item.dark} transform="translate(0 4)" />
        <path d={SHAPE_PATH[item.shape]} fill={item.color} stroke={item.dark} strokeWidth="3" strokeLinejoin="round" />
        <path d={SHAPE_PATH[item.shape]} fill="none" stroke="rgba(255,255,255,.5)" strokeWidth="3" strokeLinejoin="round" transform="translate(50 50) scale(.84) translate(-50 -50)" />
      </svg>
      <Pic src={pieceSrc(item)} alt={`${item.colorName} ${itemName(item)}`} className="pz-pic" />
    </span>
  );
}

const chipText = (item) => `${item.colorName} ${item.shape}`;

export default function PuzzleWorkshop({ setId = "animals", level = "easy", onExit, onFinish, onEvent, preview = false }) {
  const { speak, cancel } = useSpeech(true);
  const [roundNo, setRoundNo] = useState(0);
  const [round, setRound] = useState(() => buildRound(setId, level));
  const [step, setStep] = useState(0);
  const [placed, setPlaced] = useState([]); // hole keys that are filled
  const [selectedId, setSelectedId] = useState(null);
  const [drag, setDrag] = useState(null); // { id, x, y, hole }
  const [pose, setPose] = useState("hello");
  const [said, setSaid] = useState(null); // null = show the prompt; else a short line (Yes!, Try again...)
  const [stars, setStars] = useState(0);
  const [misses, setMisses] = useState(0);
  const [hintOn, setHintOn] = useState(false);
  const [wrongHole, setWrongHole] = useState(null);
  const [shakeId, setShakeId] = useState(null);
  const [okHole, setOkHole] = useState(null);
  const [locked, setLocked] = useState(false);
  const [screen, setScreen] = useState("play"); // play | rewards
  const [badge, setBadge] = useState(null);
  const timers = useRef([]);
  const dragRef = useRef(null);
  const holeRefs = useRef({});
  const pieceRefs = useRef({});
  const totals = useRef({ right: 0, wrong: 0, hints: 0 });
  const askedAt = useRef(Date.now());
  const reported = useRef(false);

  const stepKey = ORDER[Math.min(step, 2)];
  const roundDone = placed.length === 3;
  const target = round.board[stepKey];
  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  const ask = (r, k, first) => {
    setSaid(null);
    setPose(first ? "hello" : "oh");
    askedAt.current = Date.now();
    onEvent?.("prompt_shown", {});
    speak(promptText(r, k));
    if (!first) later(() => setPose("your-turn"), 1200);
    else later(() => setPose("ask"), 1800);
  };

  useEffect(() => { ask(round, "top", true); return () => { clearTimers(); cancel(); onEvent?.("exit", {}); }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const holeAt = (x, y, pad) => {
    for (const k of ORDER) {
      const el = holeRefs.current[k];
      if (!el || placed.includes(k)) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return k;
    }
    return null;
  };

  const place = (item, holeKey, method) => {
    if (locked || roundDone || !item || !holeKey) return;
    clearTimers();
    const verdict = judge(round, step, item.id, holeKey);
    onEvent?.("response_given", { isCorrect: verdict === "right", inputMethod: method, responseTimeMs: Date.now() - askedAt.current });
    setSelectedId(null);
    if (verdict === "right") {
      totals.current.right += 1;
      setPlaced((p) => [...p, holeKey]);
      setStars((n) => n + 1);
      setOkHole(holeKey);
      setMisses(0); setHintOn(false); setWrongHole(null);
      setPose("good"); setSaid(`Yes! ${HOLE_LABEL[holeKey]}!`);
      speak("Yes!");
      const next = step + 1;
      setStep(next);
      if (next >= 3) {
        setLocked(true);
        later(() => { setPose("all-done"); setSaid("Puzzle done!"); setLocked(false); speak("Puzzle done!"); }, GOOD_MS);
      } else {
        setLocked(true);
        later(() => { setLocked(false); setOkHole(null); ask(round, ORDER[next], false); }, GOOD_MS);
      }
      return;
    }
    // wrong: red outline + X on the hole, the piece returns, gentle words
    totals.current.wrong += 1;
    const n = misses + 1;
    setMisses(n);
    const key = Date.now();
    setWrongHole({ key: holeKey, ts: key });
    later(() => setWrongHole((w) => (w && w.ts === key ? null : w)), OOPS_MS);
    setShakeId(item.id);
    later(() => setShakeId(null), 500);
    if (n >= MISSES_FOR_HINT) {
      totals.current.hints += 1;
      setHintOn(true); setPose("hint"); setSaid("Look over here!");
      speak(hintText(round, stepKey));
    } else {
      setPose("oops"); setSaid("Try again");
      speak("Try again!");
      later(() => { setPose("your-turn"); setSaid(null); }, OOPS_MS);
    }
  };

  // Pointer: a move of 10px or less is a tap (select), more is a drag (drop on a hole)
  const onDown = (e, item) => {
    if (locked || roundDone) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { id: item.id, x0: e.clientX, y0: e.clientY, moved: false };
  };
  const onMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 10) d.moved = true;
    if (d.moved) setDrag({ id: d.id, x: e.clientX, y: e.clientY, hole: holeAt(e.clientX, e.clientY, 28) });
  };
  const onUp = (e, item) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    if (d.moved) { const k = holeAt(e.clientX, e.clientY, 12); if (k) place(item, k, "drag"); return; }
    setSelectedId((cur) => (cur === item.id ? null : item.id));
    if (selectedId !== item.id) { setPose("your-turn"); }
  };
  const onCancel = () => { dragRef.current = null; setDrag(null); };

  const onHoleClick = (k) => {
    if (placed.includes(k) || locked) return;
    const item = Object.values(round.board).find((p) => p.id === selectedId);
    if (item) place(item, k, "tap");
  };
  const onHoleKey = (e, k) => {
    const empty = ORDER.filter((x) => !placed.includes(x));
    const i = empty.indexOf(k);
    const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (move && empty.length) {
      e.preventDefault();
      holeRefs.current[empty[(i + move + empty.length) % empty.length]]?.focus();
    }
  };

  const startNextRound = () => {
    clearTimers();
    if (roundNo + 1 >= ROUNDS) { finish(); return; }
    const r = buildRound(setId, level);
    setRoundNo((n) => n + 1);
    setRound(r); setStep(0); setPlaced([]); setSelectedId(null); setMisses(0); setHintOn(false); setOkHole(null); setLocked(false);
    ask(r, "top", false);
  };

  const finish = () => {
    if (!reported.current) {
      reported.current = true;
      const t = totals.current;
      onFinish?.({ correct: t.right, attempts: t.right + t.wrong, hints_used: t.hints, stars: t.right, detail: { setId, level, rounds: ROUNDS } });
    }
    fetchGameBadge("Puzzle Pals").then(setBadge).catch(() => {});
    cancel();
    setScreen("rewards");
  };

  const playAgain = () => {
    reported.current = false;
    totals.current = { right: 0, wrong: 0, hints: 0 };
    const r = buildRound(setId, level);
    setScreen("play"); setRoundNo(0); setRound(r); setStep(0); setPlaced([]); setStars(0); setSelectedId(null); setMisses(0); setHintOn(false); setOkHole(null); setLocked(false);
    ask(r, "top", true);
  };
  const leave = () => { clearTimers(); cancel(); onExit?.(); };

  if (screen === "rewards") {
    return (
      <GameFinishScreen
        title="Great building!"
        subtitle={`You finished ${ROUNDS} puzzles with Pao.`}
        badge={badge ? { name: badge.name, shape: badge.shape, colour: badge.colour, symbol: badge.symbol } : null}
        badgeFallback={{ emoji: "🧩", name: "Puzzle Pro" }}
        xp={100}
        replayLabel="Play again"
        onReplay={playAgain}
        onExit={leave}
      />
    );
  }

  const ref = refOf(stepKey);
  const dragItem = drag ? Object.values(round.board).find((p) => p.id === drag.id) : null;
  const ghostSize = drag?.hole ? "var(--hole)" : "calc(var(--piece) * 1.25)";

  return (
    <div className="pz">
      <div className="pz-wall" aria-hidden="true">
        <svg className="pz-tool hammer" viewBox="0 0 100 100"><g fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><rect x="14" y="14" width="46" height="20" rx="4" /><path d="M37 34 L37 90" /><path d="M60 24 H78" /></g></svg>
        <svg className="pz-tool saw" viewBox="0 0 100 100"><g fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M10 30 H90 L80 60 H10Z" /><path d="M14 60 l4 8 l4 -8 l4 8 l4 -8 l4 8 l4 -8 l4 8 l4 -8 l4 8 l4 -8 l4 8 l4 -8 l4 8" /></g></svg>
      </div>
      <div className="pz-bench" aria-hidden="true" />
      {preview && <div className="pz-preview" role="status">Preview · scores are not saved</div>}

      <div className="pz-top">
        <button type="button" className="pz-pill" onClick={leave} aria-label="Games"><span aria-hidden="true">←</span><span className="pz-games-text">Games</span></button>
        <div className="pz-dots" role="img" aria-label={`Puzzle ${roundNo + 1} of ${ROUNDS}`}>
          {Array.from({ length: ROUNDS }, (_, i) => <i key={i} className={i < roundNo || (i === roundNo && roundDone) ? "done" : i === roundNo ? "now" : ""} />)}
        </div>
        <div className="pz-pill pz-stars" role="img" aria-label={`${stars} stars`}><span aria-hidden="true">★</span> {stars}</div>
      </div>

      <div className="pz-main">
        <div className="pz-left">
          <div className="pz-bubble" aria-live="polite">
            <button type="button" className="pz-say" onClick={() => speak(said || promptText(round, stepKey))} aria-label="Hear Pao">🔊</button>
            <span className="pz-line">
              {said ? said : roundDone ? "Puzzle done!" : (
                <>
                  <Pic src={pieceSrc(target)} alt={`${target.colorName} ${itemName(target)}`} className="pz-inline" />
                  <span>goes <b className="pz-gold">{POS_WORD[stepKey]}</b></span>
                  {ref && <><span>the</span><Pic src={pieceSrc(round.board[ref])} alt={`${round.board[ref].colorName} ${itemName(round.board[ref])}`} className="pz-inline" /></>}
                </>
              )}
            </span>
          </div>
          <div className="pz-pao"><PaoPuzzle pose={roundDone && !locked ? "all-done" : pose} height="var(--pao)" /></div>
        </div>

        <div className="pz-board" role="group" aria-label="Puzzle board">
          {ORDER.map((k) => {
            const item = round.board[k];
            const filled = placed.includes(k);
            const over = drag?.hole === k;
            const bad = wrongHole?.key === k;
            const glow = !filled && !roundDone && k === stepKey && (hintOn || Boolean(selectedId) || Boolean(drag));
            return (
              <div key={k} className={`pz-cell ${k}`}>
                <button
                  type="button"
                  ref={(el) => { holeRefs.current[k] = el; }}
                  className={`pz-hole${over ? " over" : ""}${bad ? " bad" : ""}${glow && hintOn ? " hint" : ""}${okHole === k ? " ok" : ""}`}
                  aria-label={`${HOLE_LABEL[k]} hole, ${filled ? "filled" : item.shape}`}
                  tabIndex={selectedId && !filled ? 0 : -1}
                  disabled={filled}
                  onClick={() => onHoleClick(k)}
                  onKeyDown={(e) => onHoleKey(e, k)}
                >
                  {!filled && <Pic src={holeSrc(item.shape)} className="pz-holeimg" />}
                  {filled && <Piece item={item} className="in" />}
                  {filled && <span className="pz-mark pz-check" aria-hidden="true">✓</span>}
                  {bad && <span className="pz-mark pz-x" aria-hidden="true">✕</span>}
                </button>
                <span className={`pz-poslabel${k === stepKey && !roundDone ? " now" : ""}`}>{HOLE_LABEL[k]}</span>
              </div>
            );
          })}
        </div>

        <div className="pz-right">
          {roundDone ? (
            <div className="pz-nextbox">
              <div className="pz-bigstars" aria-hidden="true">★ ★ ★</div>
              <button type="button" className="pz-btn" onClick={startNextRound} disabled={locked}>{roundNo + 1 >= ROUNDS ? "Finish" : "Next puzzle"}</button>
            </div>
          ) : (
            <section className="pz-tray" aria-label="Pieces">
              {round.tray.map((it) => {
                const filled = placed.some((k) => round.board[k].id === it.id);
                return (
                  <button
                    key={it.id}
                    type="button"
                    ref={(el) => { pieceRefs.current[it.id] = el; }}
                    disabled={filled}
                    aria-pressed={selectedId === it.id}
                    aria-label={`${it.colorName} ${itemName(it)}, ${it.shape} piece`}
                    className={`pz-slot${selectedId === it.id ? " sel" : ""}${shakeId === it.id ? " shake" : ""}${drag?.id === it.id ? " lifted" : ""}${filled ? " used" : ""}`}
                    onPointerDown={(e) => onDown(e, it)}
                    onPointerMove={onMove}
                    onPointerUp={(e) => onUp(e, it)}
                    onPointerCancel={onCancel}
                    onClick={(e) => { if (e.detail === 0 && !filled) { setSelectedId((c) => (c === it.id ? null : it.id)); setPose("your-turn"); } }}
                  >
                    <Piece item={it} />
                    <span className="pz-chip"><i style={{ background: it.color }} />{chipText(it)}</span>
                  </button>
                );
              })}
            </section>
          )}
        </div>
      </div>

      {dragItem && (
        <div className="pz-ghost" style={{ left: drag.x, top: drag.y, width: ghostSize, height: ghostSize }} aria-hidden="true">
          <Piece item={dragItem} />
        </div>
      )}
    </div>
  );
}
