import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Lightbulb, Settings, Star, Volume2, X } from "lucide-react";
import SunnyScenery from "../../pages/games/SunnyScenery";
import GameFinishScreen from "../GameFinishScreen";
import PaoFeed, { PAO_FEED_PLATE, PAO_FEED_POSES, PAO_FEED_RATIO } from "../PaoFeed";
import { speakPao, stopPaoVoice } from "../../utils/paoVoice";
import { buildRounds, colorWord, foodImage, initRound, pick, randomizeRounds } from "./feedPao";

// Feed Pao: listen to a direction, then give Pao the right food (tap it, or drag it to the plate).
// Rules and wording live in feedPao.js; this file draws, speaks and picks Pao's pose.
const HEADING = { fontFamily: "'Baloo 2', system-ui, sans-serif" };
const BODY = { fontFamily: "'Atkinson Hyperlegible', system-ui, sans-serif" };
const NAVY = "#14183F";
const GOLD = "#B87A00"; // gold that is still readable on white
const SPEECH_RATE = 0.8;
const SPEECH_PITCH = 1.15;
const IDLE_HINT_MS = 6000;
const THANKS_MS = 650; // "Thank you!" while the food sits on the plate, before Pao decides
const EAT_MS = 1300; // eating, then yum
const AUTO_HINT_AFTER = 2; // wrong tries in a row before the hint shows by itself
const PLATE_ICON = "/games/feed/foods/plate.svg";
const CARD_W = 236;

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

let posesPreloaded = false;
function preloadPoses() {
  if (posesPreloaded || typeof Image === "undefined") return;
  posesPreloaded = true;
  PAO_FEED_POSES.forEach((p) => { new Image().src = `/games/feed/pao-feed-${p}.svg`; });
}

// A food picture. A missing or broken picture shows a plate icon (and a console warning), never a broken image.
function FoodPic({ opt, size }) {
  const [bad, setBad] = useState(false);
  const url = foodImage(opt);
  useEffect(() => {
    if (!url && opt) console.warn("Feed Pao: no picture for food", opt.key);
  }, [url, opt]);
  const src = bad || !url ? PLATE_ICON : url;
  return (
    <img src={src} alt={opt?.label || "food"} draggable={false}
      style={{ width: size, height: size, objectFit: "contain", pointerEvents: "none" }}
      onError={() => { if (!bad) { console.warn("Feed Pao: picture did not load for", opt?.key); setBad(true); } }} />
  );
}

// The picture sits in a cream circle.
function Circle({ opt, size }) {
  return (
    <span style={{ width: size, height: size, borderRadius: "50%", background: "#FFF1D2", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <FoodPic opt={opt} size={Math.round(size * 0.76)} />
    </span>
  );
}

// Colours one word gold.
function Gold({ text, word }) {
  if (!word || !text) return text;
  const i = text.toLowerCase().indexOf(String(word).toLowerCase());
  if (i < 0) return text;
  return <>{text.slice(0, i)}<span style={{ color: GOLD }}>{text.slice(i, i + word.length)}</span>{text.slice(i + word.length)}</>;
}

const CSS = `
@keyframes fpShake{0%,100%{transform:translateX(0)}25%{transform:translateX(-9px)}75%{transform:translateX(9px)}}
@keyframes fpPop{from{transform:translate(-50%,-30%) scale(.6);opacity:0}to{transform:translate(-50%,-50%) scale(1);opacity:1}}
@keyframes fpBit{from{transform:translateY(0) rotate(0)}to{transform:translateY(16px) rotate(50deg)}}
.fp-card{position:relative;width:${CARD_W}px;max-width:100%;touch-action:none;user-select:none}
.fp-card-btn{width:100%;height:300px;border:4px solid transparent;border-radius:34px;background:#fff;box-shadow:0 9px 0 #DDD6F3;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;cursor:grab;color:${NAVY}}
.fp-card-btn:focus-visible,.fp-btn:focus-visible,.fp-pill:focus-visible{outline:5px solid #3B82F6;outline-offset:3px}
.fp-card-btn:disabled{cursor:default}
.fp-slot{width:100%;height:300px;border:4px dashed rgba(255,255,255,.95);border-radius:34px;background:rgba(255,255,255,.22)}
.fp-word{font-size:46px;font-weight:800;line-height:1;color:${NAVY}}
.fp-btn{height:72px;min-width:170px;padding:0 34px;border:0;border-radius:999px;font-size:30px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;gap:12px;cursor:pointer}
.fp-btn:disabled{opacity:.55;cursor:default}
.fp-pill{min-height:64px;display:inline-flex;align-items:center;gap:10px;background:#fff;color:${NAVY};border:0;border-radius:999px;padding:0 26px;font-size:28px;font-weight:800;box-shadow:0 4px 0 rgba(40,80,140,.25)}
button.fp-pill{cursor:pointer}
.fp-confetti i{position:absolute;width:14px;height:14px;animation:fpBit 1.6s ease-in-out infinite alternate}
.fp-result{background:#fff;border-radius:34px;box-shadow:0 9px 0 #DDD6F3;width:100%;max-width:748px;min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;color:${NAVY}}
@media (max-width:1100px){.fp-word{font-size:38px}.fp-card{width:200px}.fp-card-btn,.fp-slot{height:262px}}
@media (max-width:700px){.fp-card{width:calc(50% - 10px)}.fp-card-btn,.fp-slot{height:226px}.fp-word{font-size:32px}.fp-btn{height:64px;font-size:26px;min-width:140px;padding:0 24px}.fp-bubble-text{font-size:30px!important}}
@media (prefers-reduced-motion:reduce){.fp-confetti{display:none}.fp-card-btn,.fp-card{transition:none!important;animation:none!important}}
`;

const CONFETTI = [[6, 14, "#E5484D"], [90, 8, "#FFC21A"], [14, 54, "#7C3AED"], [94, 50, "#2E9E4F"], [48, 0, "#FF8A1F"], [70, 30, "#3B82F6"]];

export default function FeedPao({ game, onExit, onComplete, preview = false }) {
  // One-step rounds get 3 random foods each play; the target is always one of them.
  const rounds = useMemo(() => randomizeRounds(buildRounds(game)), [game]);
  const showWordsDefault = game.typeSettings?.choose_picture?.show_words_default !== false;
  const readAloud = game.support?.read_aloud !== false;
  const reduced = prefersReducedMotion();

  const [roundIdx, setRoundIdx] = useState(0);
  const [state, setState] = useState(initRound);
  const [showWords, setShowWords] = useState(showWordsDefault);
  const [screen, setScreen] = useState("play"); // play | level | end | rewards
  const [stars, setStars] = useState(0);
  const [pose, setPose] = useState("hello");
  const [bubble, setBubble] = useState({ kind: "hello" }); // what the short speech bubble says
  const [ready, setReady] = useState(false); // cards react once Pao has asked
  const [feeding, setFeeding] = useState(false); // a food is on the plate while Pao says thank you
  const [plateKey, setPlateKey] = useState(null); // the food on Pao's plate
  const [shakeKey, setShakeKey] = useState(null);
  const [drag, setDrag] = useState(null); // { key, x, y, scale, over } while a card is being dragged
  const [menu, setMenu] = useState(false);
  const [playKey, setPlayKey] = useState(0);

  const timers = useRef([]);
  const speakGen = useRef(0);
  const totals = useRef({ attempts: 0, hints: 0 });
  const answers = useRef([]);
  const target = useRef({ attempts: 0, hintUsed: false, startedAt: Date.now() });
  const reportedRef = useRef(false);
  const wrongRun = useRef(0);
  const plateRef = useRef(null);
  const dragRef = useRef(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const roundIdxRef = useRef(0);
  roundIdxRef.current = roundIdx;
  const feedingRef = useRef(false);

  const round = rounds[roundIdx];

  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  // Speak and call onEnd when finished (or after a short pause if speech is off/unavailable).
  const say = (text, onEnd) => {
    const gen = ++speakGen.current;
    const finish = () => { if (gen === speakGen.current) onEnd?.(); };
    if (!readAloud || !text) {
      if (onEnd) later(finish, 1100);
      return;
    }
    speakPao(text, { rate: SPEECH_RATE, pitch: SPEECH_PITCH, onEnd: finish });
  };

  const neededOption = (r, s) => {
    if (!r || r.mode === "healthy") return null;
    const key = r.wanted[s.given.length];
    return r.options.find((o) => o.key === key) || null;
  };

  // Waiting for an answer; after 6 s of nothing, Pao gives a hint.
  const startWaiting = () => {
    setPose("asking");
    later(() => giveHint(), IDLE_HINT_MS);
  };

  const giveHint = () => {
    const r = rounds[roundIdxRef.current];
    const s = stateRef.current;
    if (!r || s.roundDone || feedingRef.current) return;
    clearTimers();
    if (!target.current.hintUsed) { target.current.hintUsed = true; totals.current.hints += 1; }
    const need = neededOption(r, s);
    setState((cur) => ({ ...cur, glowKey: need ? need.key : cur.glowKey }));
    setPose("hint");
    const color = colorWord(need);
    setBubble({ kind: "hint", label: need?.label, color });
    say(need ? (color ? `It is ${color}!` : `Look for the ${need.label}!`) : "Pick a healthy food!", () => startWaiting());
  };

  const startRound = (idx) => {
    clearTimers();
    setScreen("play");
    setRoundIdx(idx);
    roundIdxRef.current = idx;
    const fresh = initRound();
    stateRef.current = fresh;
    setState(fresh);
    setPlateKey(null); // the plate is empty again
    feedingRef.current = false;
    setFeeding(false);
    wrongRun.current = 0;
    setReady(false);
    setPose("hungry");
    setBubble({ kind: "hungry" });
    say("My tummy is rumbling", () => {
      const r = rounds[idx];
      target.current = { attempts: 0, hintUsed: false, startedAt: Date.now() };
      setReady(true);
      setPose("asking");
      setBubble({ kind: "ask" });
      say(r.direction, () => startWaiting());
    });
  };

  // Game start: Pao says hello, then the first round.
  useEffect(() => {
    preloadPoses();
    clearTimers();
    setScreen("play");
    setPose("hello");
    setBubble({ kind: "hello" });
    say("Hi! It's snack time!", () => startRound(0));
    return () => { clearTimers(); speakGen.current += 1; stopPaoVoice(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey]);

  // A card was tapped or dropped on the plate: the food sits on the plate while Pao says thank you, then he decides.
  const feed = (key) => {
    const r = rounds[roundIdxRef.current];
    const s = stateRef.current;
    if (!r || !ready || s.roundDone || feedingRef.current || s.given.includes(key)) return;
    clearTimers();
    feedingRef.current = true;
    setFeeding(true);
    setPlateKey(key);
    setPose("waiting");
    setBubble({ kind: "thanks" });
    later(() => { feedingRef.current = false; setFeeding(false); decide(key); }, THANKS_MS);
  };

  const decide = (key) => {
    const r = rounds[roundIdxRef.current];
    const s = stateRef.current;
    if (!r || s.roundDone) return;
    const next = pick(s, r, key);
    if (next === s) { setPlateKey(null); startWaiting(); return; }
    stateRef.current = next;
    setState(next);
    totals.current.attempts = next.attempts;

    const t = target.current;
    t.attempts += 1;
    const need = neededOption(r, s);
    const chosenOpt = r.options.find((o) => o.key === key);
    const label = chosenOpt?.label || key;
    const correct = next.given.length > s.given.length;
    if (next.glowKey && !s.glowKey && !t.hintUsed) { t.hintUsed = true; totals.current.hints += 1; }
    answers.current.push({
      item: need?.label || r.direction,
      chosen: label,
      correct,
      attempts: t.attempts,
      hintUsed: t.hintUsed,
      timeMs: Date.now() - t.startedAt,
    });

    if (!correct) {
      // Not this one: the card slides back to its slot. No points are lost.
      wrongRun.current += 1;
      setPlateKey(null);
      if (!reduced) { setShakeKey(key); later(() => setShakeKey(null), 500); }
      setPose("not-this");
      setBubble({ kind: r.mode === "healthy" ? "no" : "wrong" });
      const text = r.mode === "healthy"
        ? next.message?.text
        : `Hmm, that is ${label}. Let's listen again and find the ${need?.label || "food"}.`;
      say(text, () => startWaiting());
      // A second miss in a row shows the hint by itself.
      if (r.mode !== "healthy" && (wrongRun.current >= AUTO_HINT_AFTER || next.glowKey)) later(() => giveHint(), 1600);
      return;
    }

    // Right food: Pao eats it, then says yum.
    wrongRun.current = 0;
    setPlateKey(null);
    setPose("eating");
    setBubble({ kind: "yum" });
    t.attempts = 0; t.hintUsed = false; t.startedAt = Date.now();
    if (!next.roundDone) {
      say("Yum, yum!", () => { later(() => { setBubble({ kind: "ask" }); startWaiting(); }, 200); });
      return;
    }
    setStars((n) => n + 1);
    say(r.mode === "healthy" ? next.message?.text : "Yum, yum!");
    later(() => { setPose("yum"); setBubble({ kind: "yummy" }); say("That was yummy!"); }, EAT_MS);
  };

  // Next food, the level-complete screen, or the end of the game. The plate is cleared.
  const goNext = () => {
    clearTimers();
    stopPaoVoice();
    const idx = roundIdxRef.current;
    const last = idx === rounds.length - 1;
    if (last) {
      setScreen("end");
      setPose("thanks");
      setBubble({ kind: "end" });
      say("Thank you!");
      if (!reportedRef.current) {
        reportedRef.current = true;
        onComplete?.({
          correct: rounds.length,
          attempts: totals.current.attempts,
          hints_used: totals.current.hints,
          stars: rounds.length,
          detail: { show_words: showWords, answers: answers.current },
        });
      }
      return;
    }
    if (rounds[idx + 1].levelOrder !== round.levelOrder) {
      setScreen("level");
      setPose("full");
      setBubble({ kind: "full" });
      say("My tummy is happy!");
      return;
    }
    startRound(idx + 1);
  };

  const hearAgain = () => {
    if (!round) return;
    if (state.roundDone) { say("Yum, yum!"); return; }
    clearTimers();
    setPose("asking");
    setBubble({ kind: "ask" });
    say(round.direction, () => startWaiting());
  };
  const onHint = () => { if (ready && !state.roundDone) giveHint(); };

  // ---- Dragging: pointer events so the card can shrink as it nears the plate ----
  const dragInfo = (x, y) => {
    const r = plateRef.current?.getBoundingClientRect();
    if (!r) return { scale: 1, over: false };
    const over = x > r.left - 30 && x < r.right + 30 && y > r.top - 150 && y < r.bottom + 40;
    const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    const scale = reduced ? 1 : Math.max(0.42, Math.min(1, 0.42 + ((d - 130) / 330) * 0.58));
    return { scale, over };
  };
  const onDown = (e, key) => {
    if (!ready || state.roundDone || feeding || e.button > 0) return;
    dragRef.current = { key, sx: e.clientX, sy: e.clientY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not supported */ }
  };
  const onMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 10) return;
    if (!d.moved) { clearTimers(); setPose("waiting"); } // Pao holds the plate out while a card travels
    d.moved = true;
    setDrag({ key: d.key, x: e.clientX, y: e.clientY, ...dragInfo(e.clientX, e.clientY) });
  };
  const onUp = (e) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (!d.moved) { feed(d.key); return; } // a tap
    const { over } = dragInfo(e.clientX, e.clientY);
    setDrag(null);
    if (over) feed(d.key);
    else startWaiting(); // dropped off the plate: the card goes back
  };
  const onCancel = () => { dragRef.current = null; setDrag(null); };

  if (screen === "rewards") {
    const gains = Object.entries(game.statGains || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} +${v}`);
    return (
      <GameFinishScreen
        title="Pao is full!"
        subtitle={`You fed Pao ${rounds.length} times. Thank you!`}
        badgeFallback={{ emoji: "👂", name: "Good Listener" }}
        xp={game.pointsPerPlay ?? 100}
        chips={gains}
        replayLabel="Play again"
        onReplay={replay}
        onExit={onExit}
      />
    );
  }
  function replay() {
    reportedRef.current = false;
    totals.current = { attempts: 0, hints: 0 };
    answers.current = [];
    setStars(0); setRoundIdx(0); setState(initRound()); setPlateKey(null); setReady(false);
    setPlayKey((k) => k + 1);
  }

  if (!round) return null;

  const need = neededOption(round, state);
  const optOf = (k) => round.options.find((o) => o.key === k);
  const plateOpt = plateKey ? optOf(plateKey) : null;
  const rightNow = state.roundDone;
  const play = screen === "play";
  const levelRounds = rounds.filter((r) => r.levelOrder === round.levelOrder);

  // Bubble: at most four words, the key word in gold.
  const bubbleText = (() => {
    switch (bubble.kind) {
      case "hello": return "Hi! It's snack time!";
      case "hungry": return "My tummy is rumbling";
      case "thanks": return "Thank you!";
      case "yum": return "Yum, yum!";
      case "yummy": return "That was yummy!";
      case "wrong": return "Try again";
      case "no": return "No, thank you";
      case "hint": return bubble.color ? `It is ${bubble.color}` : `Find the ${bubble.label || "food"}`;
      case "full": return "My tummy is happy!";
      case "end": return "Thank you!";
      default: return round.mode === "healthy" ? "Pick a healthy food" : `Give Pao the ${need?.label || "food"}`;
    }
  })();
  const goldWord = bubble.kind === "hint" ? (bubble.color || bubble.label)
    : bubble.kind === "ask" && round.mode !== "healthy" ? need?.label : null;
  const paoH = typeof window === "undefined" ? 380 : Math.round(Math.min(380, Math.max(240, window.innerHeight * 0.44)));
  const paoW = Math.round(paoH * PAO_FEED_RATIO);
  const anchor = PAO_FEED_PLATE[pose] || PAO_FEED_PLATE.waiting;
  const plateW = Math.round(anchor.w * paoW);
  const bigStars = Math.min(3, levelRounds.length);
  const confetti = screen === "end" || (rightNow && play);

  return (
    <Shell>
      <style>{CSS}</style>
      {preview && (
        <div role="status" style={{ background: "#234C40", color: "#fff", textAlign: "center", fontSize: 12, fontWeight: 800, padding: "3px 10px" }}>
          Preview · scores are not saved
        </div>
      )}

      {/* Top bar: Games, progress dots, settings, stars */}
      <div className="relative z-10 flex flex-shrink-0 items-center justify-between gap-3 px-4 py-3 md:px-12">
        <button type="button" onClick={onExit} className="fp-pill" style={HEADING}>‹ Games</button>
        <span className="flex items-center gap-3" role="img" aria-label={`Food ${roundIdx + 1} of ${rounds.length}`}>
          {rounds.map((_, i) => {
            const doneDot = i < roundIdx || screen !== "play";
            return <span key={i} className="h-5 w-5 rounded-full" style={{ background: doneDot ? "#FFC21A" : i === roundIdx ? "#7C3AED" : "#fff", boxShadow: i === roundIdx && !doneDot ? "0 0 0 4px #E4DCFB" : "none" }} />;
          })}
        </span>
        <div className="relative flex items-center gap-3">
          <button type="button" className="fp-pill" aria-label="Settings" aria-expanded={menu} onClick={() => setMenu((v) => !v)} style={{ padding: 0, width: 64, justifyContent: "center" }}><Settings size={32} aria-hidden="true" /></button>
          {menu && (
            <div className="absolute right-0 top-[72px] z-20 rounded-3xl bg-white p-4 shadow-xl" style={HEADING}>
              <button type="button" aria-pressed={showWords} onClick={() => setShowWords((v) => !v)} className="fp-pill" style={{ boxShadow: "none", background: "#F1EDFF", fontSize: 22 }}>
                Words: {showWords ? "on" : "off"}
              </button>
            </div>
          )}
          <div className="fp-pill" style={HEADING} aria-label={`${stars} stars`}><Star size={32} fill="#FFC21A" color="#FFC21A" aria-hidden="true" /> <span style={{ color: "#8A5A00" }}>{stars}</span></div>
        </div>
      </div>

      <div className="relative z-10 mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-center gap-6 px-4 pb-6 md:flex-row md:items-start md:gap-10 md:px-12">
        {/* Left: one short speech bubble, then Pao on the meadow */}
        <div className="flex w-full flex-col items-center md:w-[40%] md:max-w-[520px]">
          <div aria-live="polite" className="relative z-10 flex w-full items-center gap-4 rounded-[30px] bg-white px-6 py-5 shadow-[0_7px_0_rgba(43,35,102,.15)]" style={HEADING}>
            <button type="button" onClick={() => say(bubbleText)} aria-label="Hear Pao" className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-full bg-[#7C3AED] text-white shadow-[0_5px_0_#5B21B6] focus-visible:outline focus-visible:outline-4 focus-visible:outline-[#3B82F6]"><Volume2 size={32} aria-hidden="true" /></button>
            <p className="fp-bubble-text m-0 text-[38px] font-extrabold leading-[1.05]" style={{ color: NAVY }}>
              {showWords ? <Gold text={bubbleText} word={goldWord} /> : "Listen to Pao"}
            </p>
            <span aria-hidden="true" className="absolute -bottom-3 left-[18%] h-6 w-6 rotate-45 bg-white" />
          </div>

          <div className="relative mt-6" style={{ width: paoW + 80, height: paoH + 14, display: "flex", justifyContent: "center" }}>
            {confetti && <div className="fp-confetti pointer-events-none absolute inset-0" aria-hidden="true">
              {CONFETTI.map(([x, y, c], i) => <i key={i} style={{ left: x + "%", top: y + "%", background: c, borderRadius: i % 2 ? "50%" : 3, animationDelay: i * 0.15 + "s" }} />)}
            </div>}
            <PaoFeed pose={pose} height={paoH}>
              {/* The plate is part of the asking/waiting artwork. This ring glows purple when a card is over it, and the food sits on it. */}
              <div ref={plateRef} aria-hidden="true" style={{ position: "absolute", left: `${anchor.x * 100}%`, top: `${anchor.y * 100}%`, width: plateW, height: Math.round(plateW * 0.26), transform: "translate(-50%,-50%)", borderRadius: "50%", boxShadow: drag?.over ? "0 0 0 6px rgba(124,58,237,.5), 0 0 36px 12px rgba(124,58,237,.6)" : "none", transition: reduced ? "none" : "box-shadow .15s" }} />
              {plateOpt && (pose === "waiting") && (
                <span style={{ position: "absolute", left: `${anchor.x * 100}%`, top: `${anchor.y * 100 - 7}%`, transform: "translate(-50%,-50%)", animation: reduced ? "none" : "fpPop .3s ease both", filter: "drop-shadow(0 8px 6px rgba(0,0,0,.25))", lineHeight: 0 }}>
                  <FoodPic opt={plateOpt} size={124} />
                </span>
              )}
            </PaoFeed>
          </div>
        </div>

        {/* Right: the food cards, or the level / end result, then the buttons */}
        <div className="flex w-full flex-1 flex-col items-center gap-8 md:pt-4">
          {play && (
            <div className="flex w-full flex-wrap justify-center gap-5">
              {round.options.map((opt) => {
                const given = state.given.includes(opt.key);
                const onPlate = plateKey === opt.key;
                const draggingThis = drag?.key === opt.key;
                const hinted = state.glowKey === opt.key && !rightNow;
                const wrongCard = state.wrongKeys.includes(opt.key) && !given && !onPlate;
                const refused = state.refused.includes(opt.key);
                const faded = (rightNow && !given) || (!rightNow && Boolean(state.glowKey) && !hinted);
                if (onPlate) {
                  // The card has left its slot: an empty dashed slot stays behind.
                  return <div key={opt.key} className="fp-card"><div className="fp-slot" aria-hidden="true" /></div>;
                }
                const border = given ? "#2E9E4F" : wrongCard ? "#E5484D" : hinted ? "#F59E0B" : "transparent";
                const ring = hinted ? ", 0 0 0 10px rgba(245,158,11,.4)" : wrongCard ? ", 0 0 0 6px rgba(229,72,77,.3)" : "";
                return (
                  <div key={opt.key} className="fp-card" style={{ opacity: draggingThis ? 0 : faded ? 0.45 : 1, animation: shakeKey === opt.key ? "fpShake .45s" : undefined, transition: reduced ? "none" : "opacity .2s" }}>
                    {given && <span className="absolute -left-3 -top-3 z-10 flex h-14 w-14 items-center justify-center rounded-full border-4 border-white bg-[#2E9E4F] text-white" aria-label="Correct"><Check size={32} strokeWidth={4} aria-hidden="true" /></span>}
                    {wrongCard && <span className="absolute -right-3 -top-3 z-10 flex h-14 w-14 items-center justify-center rounded-full border-4 border-white bg-[#E5484D] text-white" aria-label="Not this one"><X size={32} strokeWidth={4} aria-hidden="true" /></span>}
                    {hinted && showWords && <span className="absolute -top-5 left-1/2 z-10 -translate-x-1/2 rounded-full bg-[#F59E0B] px-5 py-1 text-[28px] font-extrabold text-[#14183F]" style={HEADING} aria-hidden="true">{String(opt.label)[0].toUpperCase()}</span>}
                    {refused && <span className="absolute -top-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#D97706] px-3 py-1 text-[18px] font-extrabold text-white" style={HEADING}><X size={18} aria-hidden="true" /> not now</span>}
                    <button
                      type="button"
                      aria-label={`Give Pao the ${opt.label}`}
                      disabled={rightNow || !ready || feeding || given}
                      onPointerDown={(e) => onDown(e, opt.key)}
                      onPointerMove={onMove}
                      onPointerUp={onUp}
                      onPointerCancel={onCancel}
                      onClick={(e) => { if (e.detail === 0) feed(opt.key); }} /* keyboard: Enter or Space */
                      className="fp-card-btn"
                      style={{ borderColor: border, boxShadow: `0 9px 0 #DDD6F3${ring}` }}
                    >
                      <Circle opt={opt} size={165} />
                      {showWords && <span className="fp-word" style={HEADING}>{opt.label}</span>}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {screen === "level" && (
            <div className="fp-result" style={HEADING}>
              <div className="flex gap-4" aria-label={`${bigStars} stars`}>
                {Array.from({ length: bigStars }, (_, i) => <Star key={i} size={92} fill="#FFC21A" color="#FFC21A" style={{ transform: i === 1 ? "translateY(-12px)" : "none" }} aria-hidden="true" />)}
              </div>
            </div>
          )}
          {screen === "end" && (
            <div className="fp-result" style={HEADING}>
              <p className="m-0 text-[34px] font-extrabold" style={{ color: "#5C6190" }}>Great job!</p>
              <div className="flex items-center gap-4" aria-label={`${stars} stars`}>
                <Star size={84} fill="#FFC21A" color="#FFC21A" aria-hidden="true" />
                <span className="text-[100px] font-extrabold leading-none">{stars}</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-center gap-5">
            {play && <>
              <button type="button" onClick={hearAgain} className="fp-btn" style={{ ...HEADING, background: "#7C3AED", color: "#fff", boxShadow: "0 7px 0 #5B21B6" }}><Volume2 size={32} aria-hidden="true" /> Hear</button>
              {rightNow
                ? <button type="button" onClick={goNext} className="fp-btn" style={{ ...HEADING, background: "#2E9E4F", color: "#fff", boxShadow: "0 7px 0 #1F7A3A" }}>Next <ChevronRight size={32} aria-hidden="true" /></button>
                : <button type="button" onClick={onHint} disabled={!ready || feeding} className="fp-btn" style={{ ...HEADING, background: "#FFD36B", color: NAVY, boxShadow: "0 7px 0 #D59A18" }}><Lightbulb size={32} aria-hidden="true" /> Hint</button>}
            </>}
            {screen === "level" && (
              <button type="button" onClick={() => startRound(roundIdx + 1)} className="fp-btn" style={{ ...HEADING, background: "#2E9E4F", color: "#fff", boxShadow: "0 7px 0 #1F7A3A" }}>Next level <ChevronRight size={32} aria-hidden="true" /></button>
            )}
            {screen === "end" && <>
              <button type="button" onClick={replay} className="fp-btn" style={{ ...HEADING, background: "#7C3AED", color: "#fff", boxShadow: "0 7px 0 #5B21B6" }}>Play again</button>
              <button type="button" onClick={() => setScreen("rewards")} className="fp-btn" style={{ ...HEADING, background: "#fff", color: NAVY, boxShadow: "0 7px 0 #CFD2EA" }}>My rewards</button>
            </>}
          </div>
        </div>
      </div>

      {/* The card that follows the finger/mouse while dragging; it shrinks as it nears the plate */}
      {drag && (() => {
        const opt = optOf(drag.key);
        return (
          <div aria-hidden="true" className="pointer-events-none fixed z-[10001] flex flex-col items-center gap-2 rounded-[34px] bg-white p-4 shadow-2xl"
            style={{ left: drag.x, top: drag.y, width: CARD_W, transform: `translate(-50%,-50%) scale(${drag.scale})`, transition: "none" }}>
            <Circle opt={opt} size={165} />
            {showWords && <span className="fp-word" style={HEADING}>{opt?.label}</span>}
          </div>
        );
      })()}
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col overflow-y-auto overscroll-contain" style={BODY}>
      <SunnyScenery />
      <div className="relative z-10 flex min-h-full flex-col">{children}</div>
    </div>
  );
}
