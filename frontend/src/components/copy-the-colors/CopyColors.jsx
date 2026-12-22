import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Eye, Info, Star, X } from "lucide-react";
import PaoPanda from "../PaoPanda";
import GameFinishScreen from "../GameFinishScreen";
import { SkyBackground, PressableButton, GhostButton, ModalShell, CloseButton, useSpeech } from "../picture-word-game/ui";
import { buildConfig, fullName, startGame, showFinished, replay, tapPad, hintPad, initGame, SPEEDS } from "./copyColors";

// Copy the Colors: Pao lights up a pattern of pads, the patient taps the same
// pads in the same order, and the pattern grows by one each time.
// Rules live in copyColors.js; this file only draws, times and speaks.
const HEADING = { fontFamily: "'Baloo 2', system-ui, sans-serif" };
const BODY = { fontFamily: "'Atkinson Hyperlegible', system-ui, sans-serif" };
const FLASH_MS = 250;

// White shape drawn in code, so every pad has a shape as well as a colour.
function ShapeIcon({ shape, size = 52 }) {
  const common = { fill: "#fff", stroke: "none" };
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {shape === "circle" && <circle cx="32" cy="32" r="22" {...common} />}
      {shape === "square" && <rect x="12" y="12" width="40" height="40" rx="4" {...common} />}
      {shape === "triangle" && <polygon points="32,10 56,52 8,52" {...common} />}
      {shape === "star" && <polygon points="32,6 39,25 60,25 43,37 49,58 32,46 15,58 21,37 4,25 25,25" {...common} />}
    </svg>
  );
}

export default function CopyColors({ game, onExit, onComplete }) {
  const cfg = useMemo(() => buildConfig(game), [game]);
  const [started, setStarted] = useState(false);
  const [levelIdx, setLevelIdx] = useState(0);
  const [speed, setSpeed] = useState(cfg.speed);
  const [s, setS] = useState(initGame);
  const [lit, setLit] = useState(-1);
  const [shown, setShown] = useState(0); // how many shapes of the pattern have lit up so far (the slot that is "on")
  const [flash, setFlash] = useState(-1);
  const [wrong, setWrong] = useState(null); // { slot, pad } the tap that was not right
  const [thumb, setThumb] = useState(false); // Pao's thumbs-up for 600 ms after a right tap
  const [score, setScore] = useState(0); // stars shown at the top: 3 for a round, 2 after two mistakes, 1 after more (the first mistake costs nothing)
  const [roundStars, setRoundStars] = useState(3);
  const [finished, setFinished] = useState(false);
  const [help, setHelp] = useState(false);
  const [paoH, setPaoH] = useState(() => paoHeight());
  const reportedRef = useRef(false);
  const missesRef = useRef(0); // mistakes in this round
  const scoredRef = useRef(-1); // the attempt count a round was last scored at (so it is scored once)
  const timers = useRef([]);
  const { speak, cancel } = useSpeech(game?.support?.read_aloud !== false);

  const level = cfg.levels[levelIdx];
  const padCount = cfg.pads.length;
  const hint = hintPad(s, level);
  const timing = SPEEDS[speed];
  const totalRounds = Math.max(1, level.goal - level.start + 1);
  const round = Math.min(totalRounds, Math.max(1, s.seq.length - level.start + (s.phase === "feedback" && s.event === "grow" ? 0 : 1)));
  const copied = s.phase === "done" ? s.seq : s.phase === "feedback" && s.event === "grow" ? s.seq.slice(0, -1) : s.seq;
  const success = s.phase === "done" || (s.phase === "feedback" && s.event === "grow");
  const miss = s.phase === "feedback" && s.event === "miss";

  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  useEffect(() => () => { clearTimers(); cancel(); }, [cancel]);
  useEffect(() => {
    const onResize = () => setPaoH(paoHeight());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Watch: each shape lights up in turn (one answer button glows) and Pao says its name.
  useEffect(() => {
    if (!started || s.phase !== "show") return undefined;
    let t = 600;
    setShown(0);
    s.seq.forEach((p, i) => {
      later(() => { setLit(p); setShown(i); speak(fullName(cfg.pads[p])); }, t);
      t += timing.on;
      later(() => setLit(-1), t);
      t += timing.off;
    });
    later(() => { setLit(-1); setS((prev) => showFinished(prev)); }, t);
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, s.phase, s.seq, speed]);

  // A copied pattern: score the round once, then wait for "Next round" (nothing moves on by itself).
  useEffect(() => {
    if (!started || !success || scoredRef.current === s.attempts) return;
    scoredRef.current = s.attempts;
    const stars = missesRef.current <= 1 ? 3 : missesRef.current === 2 ? 2 : 1;
    setRoundStars(stars);
    setScore((v) => v + stars);
    speak(s.phase === "done" ? `Super memory! You copied ${s.seq.length} shapes.` : "Yes! You copied it!");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [success, s.attempts, started]);

  // Report the finished goal once, through the game session.
  useEffect(() => {
    if (!finished || reportedRef.current) return;
    reportedRef.current = true;
    onComplete?.({
      correct: s.stars,
      attempts: s.attempts,
      hints_used: s.hints,
      stars: s.stars,
      detail: { longest_pattern: s.longest, level_order: level.order, speed },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const beginLevel = (idx) => {
    clearTimers();
    cancel();
    reportedRef.current = false;
    scoredRef.current = -1;
    missesRef.current = 0;
    setFinished(false);
    setWrong(null);
    setLevelIdx(idx);
    const next = cfg.levels[idx];
    setS(startGame(initGame(), next, padCount, Math.random));
  };
  const start = () => { setStarted(true); setScore(0); beginLevel(levelIdx); };

  const tap = (p) => {
    if (s.phase !== "input") return;
    const next = tapPad(s, level, p, padCount, Math.random);
    if (next === s) return;
    setFlash(p);
    later(() => setFlash(-1), FLASH_MS);
    speak(fullName(cfg.pads[p]));
    if (next.event === "miss") {
      missesRef.current += 1;
      setWrong({ slot: s.pos, pad: p });
    } else {
      setThumb(true);
      later(() => setThumb(false), 600);
    }
    setS(next);
  };

  const watchAgain = () => { clearTimers(); cancel(); setWrong(null); setS((prev) => replay(prev)); };
  const undo = () => {
    if (s.phase === "input" && s.pos > 0) setS({ ...s, pos: s.pos - 1 });
    else if (miss) { setS({ ...s, phase: "input", pos: wrong?.slot ?? 0, event: null }); setWrong(null); }
  };
  const clear = () => {
    if (s.phase === "input" || miss) { setS({ ...s, phase: "input", pos: 0, event: null }); setWrong(null); }
  };
  const nextRound = () => {
    if (s.phase === "done") { setFinished(true); return; }
    missesRef.current = 0;
    setWrong(null);
    setS((prev) => replay(prev));
  };
  const playAgain = () => { setScore(0); beginLevel(levelIdx); };
  const leave = () => { clearTimers(); cancel(); onExit?.(); };

  if (!started) return <StartModal game={game} cfg={cfg} onStart={start} onCancel={leave} />;

  // Phase badge, speech bubble (22px bold, at most 8 words) and Pao's pose for each moment.
  const look = success
    ? { badge: "GREAT JOB", color: "#2E9E4F", say: `Wow, you remembered ${copied.length === 2 ? "both" : "all " + copied.length}!`, pao: "star-eyes" }
    : miss
      ? { badge: "TRY AGAIN", color: "#E5484D", say: "Oops! Let's look again together.", pao: "spot" }
      : s.phase === "input"
        ? { badge: "YOUR TURN", color: "#7C3AED", say: "Now you! Tap the next shape.", pao: thumb ? "thumbsup" : "encourage" }
        : { badge: "WATCH ME", color: "#FF8A1F", say: "Watch the shapes light up!", pao: "point-side" };
  const heading = success ? "Your pattern" : s.phase === "input" || miss ? "Copy the pattern" : "Watch the pattern";
  const count = success ? `${copied.length} of ${copied.length} done`
    : miss ? `${wrong?.slot ?? 0} of ${s.seq.length} done · try again`
      : s.phase === "input" ? `${s.pos} of ${s.seq.length} done`
        : `Shape ${Math.min(shown + 1, s.seq.length)} of ${s.seq.length}`;
  const watching = s.phase === "show";

  return (
    <div className="cc-screen fixed inset-0 z-[9999] overflow-y-auto" style={BODY}>
      <style>{CSS}</style>
      <SkyBackground />

      <div className="cc-wrap relative z-10 mx-auto flex min-h-full w-full max-w-[1400px] flex-col gap-3 px-3 pb-4 pt-3 md:px-7">
        <header className="cc-top">
          <button type="button" onClick={leave} className="cc-pill cc-back"><ChevronLeft size={18} aria-hidden="true" /> Games</button>
          <h1 className="cc-pill cc-title" style={HEADING}>
            Copy the Colors
            <span className="cc-dots" aria-hidden="true">
              {Array.from({ length: totalRounds }, (_, i) => <i key={i} className={i < round - 1 || (success && i === round - 1) ? "done" : i === round - 1 ? "now" : ""} />)}
            </span>
            <small>Round {round} of {totalRounds}</small>
          </h1>
          <div className="cc-tools">
            <label className="cc-pill cc-speed" style={HEADING}>
              <span>Speed: </span>
              <select value={speed} onChange={(e) => setSpeed(e.target.value)} aria-label="Speed">
                <option value="slow">slow</option><option value="normal">normal</option>
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </label>
            <button type="button" className="cc-pill cc-icon" onClick={watchAgain} disabled={watching} aria-label="Watch the pattern again"><Eye size={20} aria-hidden="true" /></button>
            <div className="cc-pill cc-stars" style={HEADING} aria-label={`${score} stars`}><Star size={22} fill="#FFC21A" color="#FFC21A" aria-hidden="true" /> {score}</div>
          </div>
        </header>

        <div className="cc-grid">
          {/* Left: phase badge, speech bubble, Pao standing on a CSS shadow */}
          <aside className="cc-left">
            <span className="cc-badge" style={{ ...HEADING, background: look.color }}>{look.badge}</span>
            <p className="cc-bubble" aria-live="polite" style={HEADING}>{look.say}</p>
            <PaoPanda name={look.pao} height={paoH} label={`Pao the Panda, ${look.pao}`} />
          </aside>

          {/* Right: the pattern, then the answer buttons (or the result) */}
          <main className="cc-right">
            {success && <Confetti />}
            <section className="cc-card cc-pattern">
              <div className="cc-card-head"><h2 style={HEADING}>{heading}</h2><span>{count}</span></div>
              <div className="cc-slots" aria-label="Pattern">
                {s.seq.slice(0, success ? copied.length : s.seq.length).map((p, i) => {
                  const pad = cfg.pads[p];
                  const filled = success ? true : (s.phase === "input" && i < s.pos) || (miss && i < (wrong?.slot ?? 0));
                  const bad = miss && wrong && i === wrong.slot;
                  const badPad = bad ? cfg.pads[wrong.pad] : null;
                  const on = watching ? i === shown : s.phase === "input" ? i === s.pos : false;
                  const tile = filled ? pad : badPad;
                  return (
                    <span key={i} className={`cc-slot${tile ? " filled" : ""}${on ? " on" : ""}${bad ? " bad" : ""}${watching && i > shown ? " later" : ""}`} style={tile ? { background: tile.color, boxShadow: `0 8px 0 ${tile.ring}` } : undefined}>
                      <b className="cc-num" style={HEADING}>{i + 1}</b>
                      {tile ? <ShapeIcon shape={tile.shape} size={64} /> : <span className="cc-q" style={HEADING}>?</span>}
                      {bad && <span className="cc-x" aria-label="Not this one"><X size={18} aria-hidden="true" /></span>}
                    </span>
                  );
                })}
              </div>
            </section>

            {success ? (
              <section className="cc-card cc-result">
                <div className="cc-big-stars" aria-label={`${roundStars} stars`}>
                  {[0, 1, 2].map((i) => <Star key={i} size={54} fill={i < roundStars ? "#FFC21A" : "#E5E7EB"} color={i < roundStars ? "#FFC21A" : "#E5E7EB"} aria-hidden="true" />)}
                </div>
                <h2 style={HEADING}>{roundStars === 3 ? "You copied it perfectly!" : "You copied it!"}</h2>
                <p style={HEADING}>+{roundStars} stars · Round {round} complete</p>
                <div className="cc-result-btns">
                  <button type="button" className="cc-btn ghost" onClick={playAgain} style={HEADING}>Play again</button>
                  <button type="button" className="cc-btn purple" onClick={nextRound} style={HEADING}>{s.phase === "done" ? "Finish" : "Next round"} <ChevronRight size={18} aria-hidden="true" /></button>
                </div>
              </section>
            ) : (
              <>
                <div className={`cc-pads${watching ? " watching" : ""}`}>
                  {cfg.pads.map((p, i) => {
                    const isLit = lit === i || flash === i;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        aria-label={fullName(p)}
                        disabled={s.phase !== "input"}
                        onClick={() => tap(i)}
                        className={`cc-pad${isLit ? " lit" : ""}${watching && !isLit ? " dim" : ""}`}
                        style={{ background: isLit ? p.lit : p.color, boxShadow: isLit ? `0 0 0 6px #fff, 0 0 0 11px ${p.color}, 0 0 28px ${p.lit}` : `0 9px 0 ${p.ring}`, "--ring": p.ring }}
                      >
                        {hint === i && <span className="cc-next">Next one</span>}
                        <ShapeIcon shape={p.shape} size={84} />
                        <b style={HEADING}>{p.label}</b>
                        <small>{p.shape}</small>
                      </button>
                    );
                  })}
                </div>

                {watching ? (
                  <p className="cc-caption" style={HEADING}>
                    Look and listen. Say it out loud{lit >= 0 ? <>: <span style={{ color: cfg.pads[lit].color }}>{fullName(cfg.pads[lit]).toLowerCase()}</span></> : "."}
                  </p>
                ) : (
                  <div className="cc-actions">
                    <button type="button" className="cc-pill cc-act" onClick={undo} style={HEADING}><ChevronLeft size={18} aria-hidden="true" /> Undo</button>
                    <button type="button" className="cc-pill cc-act" onClick={clear} style={HEADING}><X size={18} aria-hidden="true" /> Clear</button>
                    {miss
                      ? <button type="button" className="cc-pill cc-act orange" onClick={watchAgain} style={HEADING}><Eye size={18} aria-hidden="true" /> Watch again</button>
                      : <button type="button" className="cc-pill cc-act" onClick={watchAgain} style={HEADING}><Eye size={18} aria-hidden="true" /> Hear it again</button>}
                    <span className="cc-grow" />
                    <button type="button" className="cc-pill cc-act" onClick={() => setHelp(true)} style={HEADING}><Info size={18} aria-hidden="true" /> How to play</button>
                  </div>
                )}
              </>
            )}
          </main>
        </div>
      </div>

      {help && (
        <ModalShell onClose={() => setHelp(false)} label="How to play">
          <CloseButton onClose={() => setHelp(false)} />
          <div className="flex flex-col gap-3">
            <h2 className="text-[26px] font-extrabold text-[#2B2366]" style={HEADING}>How to play</h2>
            <ol className="list-decimal space-y-1 pl-6 text-[17px] text-[#2B2A4C]">
              <li>Watch the shapes light up.</li>
              <li>Say each one out loud: “red circle, blue square”.</li>
              <li>Tap the same shapes in the same order.</li>
            </ol>
            <div className="flex flex-wrap gap-2">
              {cfg.pads.map((p) => (
                <span key={p.key} className="flex items-center gap-1.5 rounded-full border-2 px-3 py-1 text-[14px] font-extrabold text-[#2B2A4C]" style={{ borderColor: p.color, ...HEADING }}>
                  <span className="inline-block h-3 w-3 rounded-full" style={{ background: p.color }} aria-hidden="true" />{fullName(p)}
                </span>
              ))}
            </div>
            <PressableButton color="#7C3AED" shadow="#5b21b6" className="h-12 text-[17px]" onClick={() => setHelp(false)}>Got it</PressableButton>
          </div>
        </ModalShell>
      )}

      {finished && (
        <GameFinishScreen
          title="Super memory!"
          subtitle={`You copied a pattern of ${s.seq.length} shapes.`}
          badgeFallback={{ emoji: "🧠", name: "Memory Master" }}
          xp={game?.points_per_play ?? 100}
          chips={Object.entries(game?.stat_gains || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} +${v}`)}
          stars={s.stars}
          replayLabel={levelIdx < cfg.levels.length - 1 ? "Next level" : "Play again"}
          onReplay={() => { setFinished(false); levelIdx < cfg.levels.length - 1 ? beginLevel(levelIdx + 1) : beginLevel(levelIdx) }}
          onExit={leave}
        />
      )}
    </div>
  );
}

// Pao is about 1.45x the old sprite size (about 330px tall) on a big screen, and shrinks with the window so the screen never scrolls.
function paoHeight() {
  if (typeof window === "undefined") return 330;
  if (window.innerWidth < 768) return 210;
  return Math.round(Math.min(330, Math.max(220, window.innerHeight * 0.4)));
}

// Confetti sits behind the result card (z-index 0 under the cards), so it never covers text.
function Confetti() {
  const bits = [[8, 4, "#E5484D", 0], [24, 62, "#FFC21A", .2], [70, 2, "#FFC21A", .4], [90, 40, "#7C3AED", .1], [48, 90, "#2E9E4F", .3], [82, 78, "#2E9E4F", .5], [12, 48, "#E5484D", .6], [60, 30, "#7C3AED", .7], [36, 8, "#FF8A1F", .35], [96, 12, "#E5484D", .15]];
  return (
    <div className="cc-confetti" aria-hidden="true">
      {bits.map(([x, y, c, d], i) => <i key={i} style={{ left: x + "%", top: y + "%", background: c, animationDelay: d + "s", borderRadius: i % 2 ? "50%" : "3px" }} />)}
    </div>
  );
}

const CSS = `
.cc-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.cc-pill { display: inline-flex; align-items: center; gap: 8px; background: #fff; color: #1F1B5C; border: 0; border-radius: 999px; min-height: 52px; padding: 0 22px; font-weight: 800; font-size: 18px; box-shadow: 0 4px 0 rgba(40,80,140,.25); }
button.cc-pill { cursor: pointer; } button.cc-pill:disabled { opacity: .6; cursor: default; }
.cc-pill:focus-visible, .cc-pad:focus-visible, .cc-btn:focus-visible { outline: 4px solid #3B82F6; outline-offset: 2px; }
.cc-title { gap: 14px; padding: 0 28px; font-size: 26px; }
.cc-title small { font-size: 16px; color: #5C6190; font-weight: 800; }
.cc-dots { display: inline-flex; gap: 6px; }
.cc-dots i { width: 18px; height: 18px; border-radius: 50%; background: #D7DCF0; }
.cc-dots i.done { background: #FFC21A; } .cc-dots i.now { background: #7C3AED; box-shadow: 0 0 0 4px #E4DCFB; }
.cc-tools { display: flex; align-items: center; gap: 10px; }
.cc-speed { position: relative; padding-right: 36px; font-size: 17px; }
.cc-speed select { appearance: none; border: 0; background: transparent; font: inherit; color: inherit; outline: 0; cursor: pointer; padding: 0 14px 0 0; }
.cc-speed svg { position: absolute; right: 14px; pointer-events: none; }
.cc-icon { width: 52px; padding: 0; justify-content: center; }
.cc-stars { color: #C97A00; font-size: 22px; padding: 0 22px; }
.cc-grid { display: grid; grid-template-columns: minmax(300px, 380px) minmax(0, 1fr); gap: 22px; align-items: start; flex: 1; }
.cc-left { display: flex; flex-direction: column; align-items: center; gap: 12px; padding-top: 4px; }
.cc-badge { color: #fff; font-weight: 800; letter-spacing: .04em; font-size: 20px; border-radius: 999px; padding: 10px 28px; box-shadow: 0 4px 0 rgba(0,0,0,.18); }
.cc-bubble { position: relative; background: #fff; color: #1F1B5C; border-radius: 26px; padding: 18px 26px; font-size: 22px; font-weight: 800; text-align: center; margin: 0 0 14px; max-width: 100%; box-shadow: 0 4px 0 rgba(40,80,140,.2); }
.cc-bubble::after { content: ""; position: absolute; left: 50%; bottom: -12px; margin-left: -14px; border: 14px solid transparent; border-bottom: 0; border-top-color: #fff; }
.cc-right { position: relative; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.cc-card { position: relative; z-index: 1; background: #fff; border-radius: 28px; padding: 22px 30px; box-shadow: 0 8px 0 rgba(40,80,140,.18); }
.cc-card-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.cc-card-head h2 { margin: 0; font-size: 28px; font-weight: 800; color: #1F1B5C; } .cc-card-head span { font-size: 17px; font-weight: 800; color: #6B6FA0; }
.cc-slots { display: flex; justify-content: center; flex-wrap: wrap; gap: 28px; padding: 12px 0 8px; }
.cc-slot { position: relative; width: clamp(96px, 15vh, 140px); height: clamp(96px, 15vh, 140px); border-radius: 26px; border: 3px dashed #CFCBEF; background: #F7F6FF; display: grid; place-items: center; }
.cc-slot.later { border-color: #DDE0F3; background: #FAFAFF; }
.cc-slot.on { border-color: #7C3AED; background: #F1EDFF; }
.cc-slot.filled { border: 0; }
.cc-slot.bad { box-shadow: 0 8px 0 #B8323A; outline: 5px solid #E5484D; outline-offset: 3px; transform: rotate(3deg); }
.cc-q { font-size: 54px; font-weight: 800; color: #A59BE8; } .cc-slot.later .cc-q { color: #C9CCE8; }
.cc-num { position: absolute; left: -10px; top: -12px; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: #D5D9EF; color: #fff; font-size: 17px; }
.cc-slot.on .cc-num { background: #7C3AED; } .cc-slot.filled .cc-num { background: #fff; color: #1F1B5C; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.cc-x { position: absolute; right: -14px; bottom: -14px; width: 36px; height: 36px; border-radius: 50%; background: #E5484D; color: #fff; display: grid; place-items: center; border: 3px solid #fff; }
.cc-pads { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; padding-bottom: 10px; }
.cc-pad { position: relative; border: 0; border-radius: 34px; color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; height: clamp(150px, 27vh, 290px); cursor: pointer; transition: transform .12s, filter .2s, opacity .2s; }
.cc-pad b { font-size: clamp(22px, 2.4vw, 32px); font-weight: 800; } .cc-pad small { font-size: clamp(16px, 1.6vw, 22px); font-weight: 800; opacity: .95; }
.cc-pad:active:not(:disabled) { transform: translateY(5px); }
.cc-pad:disabled { cursor: default; }
.cc-pad.dim { opacity: .62; filter: saturate(.7) brightness(1.08); }
.cc-pad.lit { transform: scale(1.03); z-index: 2; }
.cc-next { position: absolute; top: -14px; background: #FF8A1F; color: #fff; font-size: 14px; font-weight: 800; border-radius: 999px; padding: 3px 12px; }
.cc-caption { text-align: center; margin: 6px 0 0; font-size: 20px; font-weight: 800; color: #1F1B5C; }
.cc-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.cc-grow { flex: 1; }
.cc-act { min-height: 52px; padding: 0 22px; font-size: 18px; }
.cc-act.orange { background: #FF8A1F; color: #fff; box-shadow: 0 4px 0 #C25F00; }
.cc-result { text-align: center; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 26px 30px 30px; }
.cc-big-stars { display: flex; gap: 14px; }
.cc-result h2 { margin: 6px 0 0; font-size: clamp(30px, 3.4vw, 44px); font-weight: 800; color: #1F1B5C; }
.cc-result p { margin: 0 0 12px; font-size: 20px; font-weight: 800; color: #6B6FA0; }
.cc-result-btns { display: flex; gap: 16px; flex-wrap: wrap; justify-content: center; }
.cc-btn { min-height: 62px; padding: 0 38px; border-radius: 999px; font-weight: 800; font-size: 22px; border: 0; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; }
.cc-btn.ghost { background: #fff; color: #1F1B5C; box-shadow: 0 0 0 3px #E3E3F4, 0 5px 0 #CFD2EA; }
.cc-btn.purple { background: #7C3AED; color: #fff; box-shadow: 0 6px 0 #5B21B6; }
.cc-confetti { position: absolute; inset: -20px 0 0; z-index: 0; pointer-events: none; }
.cc-confetti i { position: absolute; width: 14px; height: 14px; animation: cc-float 2.2s ease-in-out infinite alternate; }
@keyframes cc-float { from { transform: translateY(0) rotate(0); } to { transform: translateY(14px) rotate(40deg); } }
@media (prefers-reduced-motion: reduce) { .cc-confetti i { animation: none; } .cc-pad, .cc-pad.lit { transition: none; } }
@media (max-width: 1100px) { .cc-pad small { display: none; } .cc-slots { gap: 18px; } }
@media (max-width: 860px) {
  .cc-grid { grid-template-columns: 1fr; }
  .cc-pads { grid-template-columns: repeat(2, minmax(0, 1fr)); } .cc-pad { height: 140px; }
  .cc-title { order: 3; width: 100%; justify-content: center; font-size: 20px; padding: 0 16px; } .cc-pill { min-height: 46px; font-size: 16px; padding: 0 16px; }
  .cc-bubble { font-size: 19px; } .cc-card { padding: 16px; }
}
`;

function StartModal({ game, cfg, onStart, onCancel }) {
  const gains = Object.entries(game?.stat_gains || {}).filter(([, v]) => v > 0);
  return (
    <ModalShell onClose={onCancel} label="Copy the Colors">
      <CloseButton onClose={onCancel} />
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="grid grid-cols-2 gap-2">
          {cfg.pads.map((p) => (
            <span key={p.key} className="flex h-14 w-14 items-center justify-center rounded-[18px]" style={{ background: p.color, border: `3px solid ${p.ring}` }} aria-hidden="true">
              <ShapeIcon shape={p.shape} size={30} />
            </span>
          ))}
        </div>
        <h2 className="text-[30px] font-extrabold text-[#2B2366]" style={HEADING}>Copy the Colors</h2>
        <p className="text-[16px] text-[#2B2A4C]">{game?.description || "Watch Pao, then copy the pattern in the same order."}</p>
        <div className="flex flex-wrap justify-center gap-2 text-[14px] font-extrabold" style={HEADING}>
          <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-[#92400E]">1. Watch</span>
          <span className="rounded-full bg-[#EDE9FE] px-3 py-1 text-[#5b21b6]">2. Remember</span>
          <span className="rounded-full bg-[#DCFCE7] px-3 py-1 text-[#166534]">3. Copy</span>
        </div>
        <div className="flex flex-wrap justify-center gap-2 text-[14px] font-bold text-[#2B2A4C]">
          <span className="rounded-full bg-white px-3 py-1 shadow">🏅 {game?.badge?.name || "Memory Master"}</span>
          <span className="rounded-full bg-white px-3 py-1 shadow">⭐ +{game?.points_per_play ?? 100} XP</span>
          {gains.map(([k, v]) => (
            <span key={k} className="rounded-full bg-white px-3 py-1 shadow">{k[0].toUpperCase()}{k.slice(1)} +{v}</span>
          ))}
        </div>
        <div className="w-full rounded-2xl border-2 border-[#86EFAC] bg-[#F0FDF4] p-3 text-left text-[14px] text-[#14532D]">
          <p className="font-extrabold" style={HEADING}>Why this helps</p>
          <p>Builds visual working memory and attention, and gives practice in holding a sequence in mind.</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          <PressableButton color="#F59E0B" shadow="#C97A00" className="h-14 flex-1 text-[18px]" onClick={onStart}>Start Game</PressableButton>
          <GhostButton className="h-14 flex-1 text-[16px]" onClick={onCancel}>Cancel</GhostButton>
        </div>
      </div>
    </ModalShell>
  );
}
