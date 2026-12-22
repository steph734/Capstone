import { useEffect, useMemo, useRef, useState } from "react";
import GameFinishScreen from "../GameFinishScreen";
import PaoColors from "./PaoColors";
import { PressableButton, GhostButton, ModalShell, CloseButton, useSpeech } from "../picture-word-game/ui";
import { buildConfig, fullName, startGame, showFinished, replay, tapPad, initGame } from "./copyColors";
import "./copyColors.css";

// Copy the Colors ("art studio"): Pao shows a pattern of colored shapes, the child taps the same
// shapes in the same order, and the pattern grows by one each round (up to 4).
// Rules live in copyColors.js; this file draws, times and speaks.
const IMG = "/games/colors";
const MAX_SHOWN = 4; // the longest pattern a child copies in this version
const SPEED_STEPS = { slow: { on: 1000, off: 400 }, slower: { on: 1400, off: 500 }, turtle: { on: 1900, off: 600 } };
const FLASH_MS = 250;
const GOOD_MS = 1100; // Pao's "Yes!" before he goes back to waiting
const INTRO_MS = 1300; // "A new pattern!" before the pattern plays
const IDLE_MS = 8000; // the child waits this long: Pao asks "What color is next?"
const WRONG_MS = 1000;
const WRONGS_BEFORE_REPLAY = 2;
const CONFETTI = [[6, 10, "#E5484D"], [92, 6, "#F5B400"], [18, 60, "#7C3AED"], [84, 70, "#2E9E4F"], [50, 2, "#FF8A1F"], [70, 40, "#2F6FD6"]];

// Decorative or content image; a missing file never shows a broken-image icon.
function Pic({ src, alt = "", className, style }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return <img src={src} alt={alt} className={className} style={style} draggable={false} onError={() => setBad(true)} />;
}
const shapeSrc = (shape) => `${IMG}/shapes/shape-${shape}-white.svg`;
const isLight = (pad) => pad.key === "yellow"; // dark text on the yellow button, white on the others

export default function CopyColors({ game, onExit, onComplete, preview = false }) {
  const cfg = useMemo(() => buildConfig(game), [game]);
  const [started, setStarted] = useState(false);
  const [levelIdx, setLevelIdx] = useState(0);
  const [speed, setSpeed] = useState(cfg.speed === "normal" ? "slow" : "slow");
  const [showWords, setShowWords] = useState(true);
  const [s, setS] = useState(initGame);
  const [lit, setLit] = useState(-1);
  const [shown, setShown] = useState(-1); // index of the slot being lit in the watch phase
  const [flash, setFlash] = useState(-1);
  const [wrong, setWrong] = useState(null); // { pad, key }: the button that shakes with a red ring and an x
  const [pose, setPose] = useState("hello");
  const [line, setLine] = useState("");
  const [score, setScore] = useState(0); // +1 for every right tap
  const [screen, setScreen] = useState("play"); // play | rest | rewards
  const [announce, setAnnounce] = useState("");
  const reportedRef = useRef(false);
  const timers = useRef([]);
  const introRef = useRef(true); // true for a new pattern: "A new pattern!" first
  const wrongRun = useRef(0);
  const idleRef = useRef(null);
  const { speak, cancel } = useSpeech(game?.support?.read_aloud !== false);

  // Patterns go from the level's start length up to at most 4.
  const baseLevel = cfg.levels[levelIdx];
  const level = useMemo(() => ({ ...baseLevel, goal: Math.min(baseLevel.goal, MAX_SHOWN), start: Math.min(baseLevel.start, MAX_SHOWN) }), [baseLevel]);
  const padCount = cfg.pads.length;
  const timing = SPEED_STEPS[speed];
  const totalRounds = Math.max(1, level.goal - level.start + 1);
  const success = s.phase === "done" || (s.phase === "feedback" && s.event === "grow");
  const copied = s.phase === "feedback" && s.event === "grow" ? s.seq.slice(0, -1) : s.seq;
  const round = Math.min(totalRounds, Math.max(1, copied.length - level.start + 1));
  const watching = s.phase === "show";
  const inputting = s.phase === "input";

  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; clearTimeout(idleRef.current); };
  const say = (text, spoken) => { setLine(text); setAnnounce(text); speak(spoken ?? text); };

  useEffect(() => () => { clearTimers(); cancel(); }, [cancel]);

  // Watch: Pao says "Watch me!", then each shape lights in turn (its button gets a gold ring, the others dim), the slot fills, and its name is spoken.
  useEffect(() => {
    if (!started || s.phase !== "show") return undefined;
    let t = 0;
    const play = () => {
      setPose("watch");
      say("Watch me!");
      let at = 900;
      s.seq.forEach((p, i) => {
        later(() => { setLit(p); setShown(i); speak(fullName(cfg.pads[p])); }, at);
        at += timing.on;
        later(() => setLit(-1), at);
        at += timing.off;
      });
      later(() => { setLit(-1); setS((prev) => showFinished(prev)); }, at);
    };
    setShown(-1);
    if (introRef.current) {
      introRef.current = false;
      setPose("oh");
      say("A new pattern!");
      t = INTRO_MS;
    }
    later(play, t);
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, s.phase, s.seq]);

  // Your turn: Pao holds out his palette; after 8 quiet seconds he asks what color is next.
  const armIdle = () => {
    clearTimeout(idleRef.current);
    idleRef.current = setTimeout(() => { setPose("ask"); say("What color is next?"); }, IDLE_MS);
  };
  useEffect(() => {
    if (!started || s.phase !== "input") return undefined;
    setShown(-1);
    wrongRun.current = 0;
    setPose("your-turn");
    say("Your turn!");
    armIdle();
    return () => clearTimeout(idleRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, s.phase, s.seq]);

  // A copied pattern: celebrate once, then wait for Next round (nothing moves on by itself).
  useEffect(() => {
    if (!started || !success) return;
    clearTimers();
    setPose("all-done");
    say("You copied it!");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [success, s.attempts, started]);

  // Report the finished game once, through the game session (preview saves nothing).
  useEffect(() => {
    if (screen !== "rest" || reportedRef.current) return;
    reportedRef.current = true;
    onComplete?.({
      correct: s.stars,
      attempts: s.attempts,
      hints_used: s.hints,
      stars: s.stars,
      detail: { longest_pattern: s.longest, level_order: level.order, speed },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  const beginLevel = (idx) => {
    clearTimers();
    cancel();
    reportedRef.current = false;
    introRef.current = true;
    setScreen("play");
    setWrong(null);
    setLit(-1);
    setLevelIdx(idx);
    const next = cfg.levels[idx];
    const lv = { ...next, start: Math.min(next.start, MAX_SHOWN), goal: Math.min(next.goal, MAX_SHOWN) };
    setS(startGame(initGame(), lv, padCount, Math.random));
  };
  // "Let's paint!", then the first pattern.
  const start = () => {
    setStarted(true);
    setScore(0);
    setPose("hello");
    say("Let's paint!");
    later(() => beginLevel(levelIdx), 1300);
  };

  const tap = (p) => {
    if (s.phase !== "input" || wrong) return;
    const next = tapPad(s, level, p, padCount, Math.random);
    if (next === s) return;
    setFlash(p);
    later(() => setFlash(-1), FLASH_MS);
    if (next.event === "miss") {
      // A wrong shape: that button shakes with a red ring and an x. Nothing is lost and the child keeps their place.
      wrongRun.current += 1;
      const key = Date.now();
      setWrong({ pad: p, key });
      later(() => setWrong((w) => (w && w.key === key ? null : w)), WRONG_MS);
      setS({ ...s, attempts: next.attempts, misses: next.misses });
      setPose("oops");
      say("Try again");
      if (wrongRun.current >= WRONGS_BEFORE_REPLAY) {
        // Two wrong taps: Pao shows the pattern again.
        later(() => setS((prev) => replay({ ...prev })), WRONG_MS);
      } else {
        later(() => { setPose("your-turn"); }, WRONG_MS);
        armIdle();
      }
      return;
    }
    wrongRun.current = 0;
    setScore((v) => v + 1);
    setS(next);
    if (next.event === "step") {
      setPose("good");
      say(`Yes! ${fullName(cfg.pads[p])}`);
      later(() => { setPose("your-turn"); setLine("Your turn!"); }, GOOD_MS);
      armIdle();
    } else {
      speak(fullName(cfg.pads[p]));
    }
  };

  const nextRound = () => {
    cancel();
    if (s.phase === "done") {
      clearTimers();
      setScreen("rest");
      setPose("rest");
      say("Lovely painting!");
      return;
    }
    introRef.current = true;
    setWrong(null);
    setS((prev) => replay(prev));
  };
  const playAgain = () => { setScore(0); beginLevel(levelIdx); };
  const leave = () => { clearTimers(); cancel(); onExit?.(); };

  if (!started) {
    return <StartModal game={game} cfg={cfg} speed={speed} setSpeed={setSpeed} showWords={showWords} setShowWords={setShowWords} onStart={start} onCancel={leave} />;
  }

  if (screen === "rewards") {
    return (
      <GameFinishScreen
        title="Lovely painting!"
        subtitle={`You copied a pattern of ${s.seq.length} shapes.`}
        badgeFallback={{ emoji: "🎨", name: "Memory Master" }}
        xp={game?.points_per_play ?? 100}
        chips={Object.entries(game?.stat_gains || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} +${v}`)}
        stars={s.stars}
        replayLabel={levelIdx < cfg.levels.length - 1 ? "Next level" : "Play again"}
        onReplay={() => { beginLevel(levelIdx < cfg.levels.length - 1 ? levelIdx + 1 : levelIdx); }}
        onExit={leave}
      />
    );
  }

  const label = screen === "rest" ? "Lovely!" : success ? "Great!" : inputting ? "Your turn" : "Watch";
  const resting = screen === "rest";
  const slotCount = resting ? 0 : s.seq.length - (s.phase === "feedback" && s.event === "grow" ? 1 : 0);

  return (
    <div className="cc2">
      <div className="cc2-splat" aria-hidden="true" />
      <div className="cc2-drips" aria-hidden="true" />
      <div className="cc2-floor" aria-hidden="true" />
      {preview && <div className="cc2-preview" role="status">Preview · scores are not saved</div>}

      <div className="cc2-top">
        <button type="button" className="cc2-pill" onClick={leave} aria-label="Games"><Pic src={`${IMG}/icons/back-arrow.svg`} style={{ filter: "invert(10%) sepia(40%) saturate(2000%) hue-rotate(205deg)" }} /><span className="cc2-games-text">Games</span></button>
        <span className="cc2-pill cc2-dots" role="img" aria-label={`Round ${round} of ${totalRounds}`}>
          {Array.from({ length: totalRounds }, (_, i) => <i key={i} className={i < round - 1 || success || resting ? (i <= round - 1 ? "done" : "") : i === round - 1 ? "now" : ""} />)}
        </span>
        <div className="cc2-pill cc2-stars" role="img" aria-label={`${score} stars`}><Pic src={`${IMG}/icons/star.svg`} /> {score}</div>
      </div>

      <div className="cc2-main">
        <div className="cc2-left">
          <div className="cc2-bubble" aria-live="polite">
            <button type="button" className="cc2-say" onClick={() => speak(line)} aria-label="Hear Pao"><Pic src={`${IMG}/icons/speaker-white.svg`} /></button>
            {showWords && <span>{line}</span>}
          </div>
          <div className="cc2-pao">
            {(success || resting) && <div className="cc2-confetti" aria-hidden="true">{CONFETTI.map(([x, y, c], i) => <i key={i} style={{ left: `${x}%`, top: `${y}%`, background: c, borderRadius: i % 2 ? "50%" : 3, animationDelay: `${i * 0.15}s` }} />)}</div>}
            <PaoColors pose={pose} height={paoHeight()} />
          </div>
        </div>

        <div className="cc2-right">
          <section className="cc2-panel">
            {resting ? (
              <div className="cc2-bigstars" role="img" aria-label="3 stars">
                {[0, 1, 2].map((i) => <Pic key={i} src={`${IMG}/icons/star.svg`} />)}
              </div>
            ) : (
              <>
                <h2 className="cc2-label">{label}</h2>
                <div className="cc2-slots" aria-label="Pattern">
                  {s.seq.slice(0, slotCount).map((p, i) => {
                    const pad = cfg.pads[p];
                    const filled = success || (watching && i <= shown && shown >= 0) || (inputting && i < s.pos);
                    const now = inputting && i === s.pos;
                    const done = success || (inputting && i < s.pos);
                    return (
                      <span key={i} className={`cc2-slot${filled ? " filled" : ""}${now ? " now" : ""}${!filled && !now && inputting ? " later" : ""}`} style={filled ? { background: pad.color, boxShadow: `0 6px 0 ${pad.ring}` } : undefined}>
                        {!filled && <b className="n">{i + 1}</b>}
                        {filled ? <Pic src={shapeSrc(pad.shape)} className="shape" /> : <span className="q" aria-hidden="true">?</span>}
                        {done && <Pic src={`${IMG}/icons/check-badge.svg`} className="ok" alt="Done" />}
                      </span>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          {success || resting ? (
            <div className="cc2-result">
              {resting ? (
                <>
                  <button type="button" className="cc2-btn purple" onClick={playAgain}>Play again</button>
                  <button type="button" className="cc2-btn light" onClick={() => setScreen("rewards")}>My rewards</button>
                </>
              ) : (
                <button type="button" className="cc2-btn green" onClick={nextRound}>{s.phase === "done" ? "Finish" : "Next round"} <Pic src={`${IMG}/icons/next-arrow.svg`} /></button>
              )}
            </div>
          ) : (
            <div className="cc2-pads">
              {cfg.pads.map((p, i) => {
                const isLit = lit === i || flash === i;
                const dim = watching && lit !== i;
                const bad = wrong?.pad === i;
                return (
                  <button
                    key={p.key}
                    type="button"
                    aria-label={fullName(p)}
                    disabled={!inputting || Boolean(wrong)}
                    onClick={() => tap(i)}
                    className={`cc2-pad${isLight(p) ? " dark" : ""}${isLit ? " lit" : ""}${dim ? " dim" : ""}${bad ? " bad" : ""}`}
                    style={{ background: p.color, boxShadow: `0 8px 0 ${p.ring}` }}
                  >
                    <Pic src={shapeSrc(p.shape)} className="shape" />
                    {showWords && <span>{p.label}</span>}
                    {bad && <span className="x" aria-label="Not this one"><Pic src={`${IMG}/icons/x-white.svg`} /></span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div className="cc2-sr" aria-live="polite">{announce}</div>
    </div>
  );
}

// Pao's height by screen size (340 web, 360 tablet, 190 mobile), shrunk on short screens so nothing scrolls.
function paoHeight() {
  if (typeof window === "undefined") return 340;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w < 700) return Math.round(Math.min(190, h * 0.2));
  if (w < 1100) return Math.round(Math.min(360, h * 0.27));
  return Math.round(Math.min(340, Math.max(200, h * 0.42)));
}

function StartModal({ game, cfg, speed, setSpeed, showWords, setShowWords, onStart, onCancel }) {
  const gains = Object.entries(game?.stat_gains || {}).filter(([, v]) => v > 0);
  return (
    <ModalShell onClose={onCancel} label="Copy the Colors">
      <CloseButton onClose={onCancel} />
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="grid grid-cols-4 gap-2">
          {cfg.pads.map((p) => (
            <span key={p.key} className="flex h-14 w-14 items-center justify-center rounded-[18px]" style={{ background: p.color, border: `3px solid ${p.ring}` }}>
              <Pic src={shapeSrc(p.shape)} style={{ width: 30, height: 30 }} />
            </span>
          ))}
        </div>
        <h2 className="text-[30px] font-extrabold text-[#2B2366]" style={{ fontFamily: "'Baloo 2', system-ui, sans-serif" }}>Copy the Colors</h2>
        <p className="text-[18px] text-[#2B2A4C]">{game?.description || "Watch Pao, then copy the pattern in the same order."}</p>
        <div className="flex flex-wrap justify-center gap-2 text-[16px] font-bold text-[#2B2A4C]">
          <span className="rounded-full bg-white px-3 py-1 shadow">🏅 {game?.badge?.name || "Memory Master"}</span>
          <span className="rounded-full bg-white px-3 py-1 shadow">⭐ +{game?.points_per_play ?? 100} XP</span>
          {gains.map(([k, v]) => <span key={k} className="rounded-full bg-white px-3 py-1 shadow">{k[0].toUpperCase()}{k.slice(1)} +{v}</span>)}
        </div>
        {/* Speed and Show words live here, not on the play screen */}
        <div className="flex w-full flex-wrap items-center justify-center gap-4 rounded-2xl bg-[#F4F1FF] p-3 text-[18px] font-bold text-[#2B2A4C]">
          <label className="flex items-center gap-2">Speed
            <select value={speed} onChange={(e) => setSpeed(e.target.value)} className="h-11 rounded-xl border-2 border-[#CFC5F2] bg-white px-3 text-[18px]">
              <option value="slow">Slow</option><option value="slower">Slower</option><option value="turtle">Turtle</option>
            </select>
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={showWords} onChange={(e) => setShowWords(e.target.checked)} className="h-6 w-6" /> Show words</label>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          <PressableButton color="#F59E0B" shadow="#C97A00" className="h-14 flex-1 text-[18px]" onClick={onStart}>Start Game</PressableButton>
          <GhostButton className="h-14 flex-1 text-[16px]" onClick={onCancel}>Cancel</GhostButton>
        </div>
      </div>
    </ModalShell>
  );
}
