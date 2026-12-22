import { useEffect, useMemo, useRef, useState } from "react";
import { speakPao, stopPaoVoice } from "../../utils/paoVoice";
import PaoSpot from "./PaoSpot";
import { cleanScenes, hintLine, hintScene, initScene, nextUnfound, rating, tapScene } from "./spotNight";
import "./spotNight.css";

// Spot the Differences at night: two big pictures, Pao in his pajamas, one short bubble, one Hint button.
// Rules live in spotNight.js; this file draws, speaks and picks Pao's pose.
const SPEECH = { rate: 0.85, pitch: 1.15 };
const IDLE_MS = 8000; // no tap for this long: Pao looks with the magnifying glass
const REACT_MS = 1800; // how long a "found" / "look again" pose lasts
const WRONG_MS = 1000; // the red x fades after this
const COLS = 16; // keyboard grid over each picture
const ROWS = 10;
const IMG = "/games/spot";
const TWINKLES = [[12, 12], [22, 28], [38, 8], [47, 20], [63, 10], [73, 24], [84, 14], [92, 30], [30, 40], [58, 36]];
const CONFETTI = [[8, 20, "#E5484D"], [20, 70, "#FFC21A"], [48, 10, "#7C3AED"], [64, 80, "#2E9E4F"], [80, 22, "#FF8A1F"], [92, 60, "#3B82F6"], [35, 55, "#F472B6"]];

// Decorative or content image; a broken file never shows the broken-image icon.
function Pic({ src, alt = "", className, style }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return <img src={src} alt={alt} className={className} style={style} draggable={false} onError={() => setBad(true)} />;
}

export default function SpotNight({ scenes: rawScenes, onExit, onComplete, preview = false }) {
  const scenes = useMemo(() => cleanScenes(rawScenes), [rawScenes]);
  const [idx, setIdx] = useState(0);
  const [s, setS] = useState(initScene);
  const [pose, setPose] = useState("hello");
  const [line, setLine] = useState("");
  const [wrong, setWrong] = useState(null); // { x, y, pic, key }: the red x where the child tapped
  const [kf, setKf] = useState(null); // keyboard cell { pic, cx, cy }
  const [banked, setBanked] = useState(0); // stars from finished pictures
  const [screen, setScreen] = useState("play"); // play | results
  const [announce, setAnnounce] = useState("");
  const isNarrow = () => typeof window !== "undefined" && (window.innerWidth < 760 || window.innerHeight > window.innerWidth);
  const [narrow, setNarrow] = useState(isNarrow);
  const timers = useRef([]);
  const idleRef = useRef(null);
  const widthRef = useRef(600); // drawn width of a picture, for the 44 px minimum hit area
  const results = useRef([]);
  const reported = useRef(false);
  const startedAt = useRef(Date.now());
  const picRefs = useRef({});

  const scene = scenes[idx];
  const total = scene?.differences.length ?? 0;
  const done = s.phase === "done";
  const isLast = idx === scenes.length - 1;

  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const say = (text, opts = {}) => {
    setLine(text);
    setAnnounce(text);
    if (opts.speak !== false) speakPao(text, SPEECH);
  };

  useEffect(() => {
    const onResize = () => setNarrow(isNarrow());
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("resize", onResize); clearTimers(); clearTimeout(idleRef.current); stopPaoVoice(); };
  }, []);

  // Pao looks with the magnifying glass if nothing happens for a while.
  const armIdle = () => {
    clearTimeout(idleRef.current);
    idleRef.current = setTimeout(() => { setPose("search"); say("Where is it?"); }, IDLE_MS);
  };
  const startScene = (i) => {
    clearTimers();
    clearTimeout(idleRef.current);
    startedAt.current = Date.now();
    setIdx(i);
    setS(initScene());
    setWrong(null);
    setKf(null);
    setScreen("play");
    setPose("hello");
    say(`Find ${scenes[i].differences.length} differences`);
    armIdle();
  };
  useEffect(() => {
    if (scenes.length) startScene(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenes.length]);

  // Report the whole game once, when the last picture is done and the results show.
  useEffect(() => {
    if (screen !== "results" || reported.current) return;
    reported.current = true;
    const sum = (k) => results.current.reduce((n, r) => n + r[k], 0);
    const seconds = results.current.reduce((n, r) => n + r.seconds, 0);
    onComplete?.({
      correct: sum("found"),
      attempts: sum("attempts"),
      hints_used: sum("hints"),
      stars: sum("stars"),
      detail: { scenes: results.current.length, misses: sum("misses"), ...(seconds ? { duration_seconds: seconds } : {}) },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  const afterTap = (next, x, y, picId) => {
    const ev = next.event;
    if (ev === "found" || ev === "done") {
      clearTimeout(idleRef.current);
      if (ev === "done") {
        clearTimers();
        setPose("all-found");
        say("You found them all!");
        results.current.push({ found: next.found.length, attempts: next.attempts, hints: next.hints, misses: next.totalMisses, stars: rating(next.hints, next.totalMisses), seconds: Math.round((Date.now() - startedAt.current) / 1000) });
      } else {
        setPose("found");
        say("Found one!");
        later(() => setPose("hello"), REACT_MS);
        armIdle();
      }
    } else if (ev === "miss" || ev === "auto-hint") {
      const key = Date.now();
      setWrong({ x, y, pic: picId, key });
      later(() => setWrong((w) => (w && w.key === key ? null : w)), WRONG_MS);
      if (ev === "auto-hint") {
        setPose("hint");
        say(hintLine(scene.differences[next.hintIdx]));
      } else {
        setPose("oops");
        say("Look again");
        later(() => setPose("hello"), REACT_MS);
      }
      armIdle();
    } else if (ev === "already") {
      say("Found already", { speak: false });
    }
  };

  const tap = (x, y, picId) => {
    if (!scene || s.phase !== "play") return;
    const next = tapScene(s, scene, x, y, widthRef.current);
    if (next === s) return;
    setS(next);
    afterTap(next, x, y, picId);
  };

  const onPicClick = (e, picId) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    widthRef.current = r.width;
    if (e.detail === 0 && kf && kf.pic === picId) { // keyboard (Enter / Space): tap the middle of the focused cell
      tap(((kf.cx + 0.5) / COLS) * 100, ((kf.cy + 0.5) / ROWS) * 100, picId);
      return;
    }
    tap(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100, picId);
  };
  const onPicKey = (e, picId) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    setKf((cur) => {
      const c = cur && cur.pic === picId ? cur : { pic: picId, cx: Math.floor(COLS / 2), cy: Math.floor(ROWS / 2) };
      return { pic: picId, cx: Math.min(COLS - 1, Math.max(0, c.cx + d[0])), cy: Math.min(ROWS - 1, Math.max(0, c.cy + d[1])) };
    });
  };

  const onHint = () => {
    if (!scene || s.phase !== "play") return;
    const next = hintScene(s, scene);
    if (next === s) return;
    setS(next);
    setPose("hint");
    say(hintLine(scene.differences[next.hintIdx]));
    armIdle();
  };

  const goNext = () => {
    stopPaoVoice();
    setBanked((b) => b + s.stars);
    if (isLast) {
      clearTimers();
      clearTimeout(idleRef.current);
      setScreen("results");
      setPose("goodnight");
      say("Sweet dreams!");
      return;
    }
    startScene(idx + 1);
  };

  const playAgain = () => {
    results.current = [];
    reported.current = false;
    setBanked(0);
    startScene(0);
  };
  const leave = () => { clearTimers(); clearTimeout(idleRef.current); stopPaoVoice(); onExit?.(); };

  if (!scene) {
    return (
      <div className="sn-root" style={{ alignItems: "center", justifyContent: "center", gap: 20, textAlign: "center", padding: 24 }}>
        <p style={{ fontSize: 28, fontWeight: 800 }}>Spot the Differences has no pictures yet.</p>
        <button type="button" className="sn-btn light" onClick={onExit}>Back to games</button>
      </div>
    );
  }

  const totalStars = banked + (screen === "results" ? 0 : s.stars);
  const shownTotal = screen === "results" ? results.current.reduce((n, r) => n + r.found, 0) : totalStars;
  const hintDiff = s.hintIdx >= 0 ? scene.differences[s.hintIdx] : null;
  const pics = [
    { id: "a", src: scene.image_a, badge: "badge-a", label: "A" },
    { id: "b", src: scene.image_b, badge: "badge-b", label: "B" },
  ];
  const ringBox = (d) => ({ left: `${d.x}%`, top: `${d.y}%`, width: `${d.r * 2}%`, minWidth: 44, aspectRatio: "1 / 1" });
  const allFoundNow = done && screen === "play";

  return (
    <div className="sn-root">
      <div className="sn-sky" aria-hidden="true">
        <Pic src={`${IMG}/background/moon.svg`} className="sn-moon" />
        <Pic src={`${IMG}/background/cloud.svg`} className="sn-cloud" />
        {TWINKLES.map(([x, y], i) => <Pic key={i} src={`${IMG}/background/star-twinkle.svg`} className="sn-twinkle" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${(i % 5) * 0.5}s` }} />)}
        <Pic src={`${IMG}/background/hills.svg`} className="sn-hills" />
      </div>

      {preview && <div className="sn-preview" role="status">Preview · scores are not saved</div>}

      <div className="sn-top">
        <button type="button" className="sn-pill" onClick={leave}><Pic src={`${IMG}/icons/back-arrow.svg`} alt="" style={{ filter: "invert(10%) sepia(30%) saturate(2000%) hue-rotate(205deg)" }} /> Games</button>
        <h1 className="sn-pill" style={{ margin: 0 }}>{screen === "results" ? "Sweet dreams!" : scene.title}</h1>
        <div className="sn-pill sn-stars" role="img" aria-label={`${shownTotal} stars`}><Pic src={`${IMG}/icons/star.svg`} alt="" /> {shownTotal}</div>
      </div>

      {screen === "play" && (
        <div className="sn-pics">
          {pics.map((pic) => (
            <div key={pic.id} className="sn-wrap">
              <Pic src={`${IMG}/markers/${pic.badge}.svg`} alt={`Picture ${pic.label}`} className="sn-badge" />
              <div className="sn-frame">
                <button
                  type="button"
                  ref={(el) => { picRefs.current[pic.id] = el; }}
                  className="sn-pic"
                  aria-label={`Picture ${pic.label}: ${scene.title}. Tap what looks different. Arrow keys move, Enter taps.`}
                  onClick={(e) => onPicClick(e, pic.id)}
                  onKeyDown={(e) => onPicKey(e, pic.id)}
                  onFocus={(e) => { widthRef.current = e.currentTarget.getBoundingClientRect().width; setKf((c) => c || { pic: pic.id, cx: Math.floor(COLS / 2), cy: Math.floor(ROWS / 2) }); }}
                  onBlur={() => setKf(null)}
                  disabled={done}
                >
                  <Pic src={pic.src} alt="" className="sn-scene" />
                  {s.found.map((i) => (
                    <Pic key={i} src={`${IMG}/markers/ring-correct.svg`} alt="" className="sn-mark" style={ringBox(scene.differences[i])} />
                  ))}
                  {hintDiff && <Pic src={`${IMG}/markers/ring-hint.svg`} alt="" className="sn-mark hint" style={ringBox({ ...hintDiff, r: hintDiff.r + 1.5 })} />}
                  {wrong && wrong.pic === pic.id && (
                    <Pic src={`${IMG}/markers/mark-wrong.svg`} alt="" className="sn-mark wrong" style={{ left: `${wrong.x}%`, top: `${wrong.y}%` }} />
                  )}
                  {kf && kf.pic === pic.id && (
                    <span className="sn-kf" style={{ left: `${(kf.cx / COLS) * 100}%`, top: `${(kf.cy / ROWS) * 100}%`, width: `${100 / COLS}%`, height: `${100 / ROWS}%` }} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {screen === "results" && (
        <div className="sn-results">
          <h2>Great job!</h2>
          <div className="big" role="img" aria-label={`${shownTotal} stars`}><Pic src={`${IMG}/icons/star.svg`} alt="" /> {shownTotal}</div>
          <p style={{ margin: 0, fontSize: 28, fontWeight: 800, color: "#5C6190" }}>{scenes.length} pictures · all differences found</p>
          <div className="btns">
            <button type="button" className="sn-btn purple" onClick={playAgain}>Play again</button>
            <button type="button" className="sn-btn light" onClick={leave}>All games</button>
          </div>
        </div>
      )}

      <div className="sn-bottom">
        <div className="sn-pao">
          {(allFoundNow || screen === "results") && (
            <div className="sn-confetti" aria-hidden="true" style={{ position: "absolute", inset: "-30px -40px", pointerEvents: "none" }}>
              {CONFETTI.map(([x, y, c], i) => <i key={i} style={{ left: `${x}%`, top: `${y}%`, background: c, borderRadius: i % 2 ? "50%" : 3, animationDelay: `${i * 0.15}s` }} />)}
            </div>
          )}
          <PaoSpot pose={pose} height={narrow ? 76 : 140} />
        </div>

        <div className="sn-bubble" aria-live="polite">
          <button type="button" className="sn-say" onClick={() => speakPao(line, SPEECH)} aria-label="Hear Pao"><Pic src={`${IMG}/icons/speaker-white.svg`} alt="" /></button>
          <span>{line}</span>
        </div>

        {screen === "play" && (
          <div className="sn-side">
            <div className="sn-progress" role="img" aria-label={`${s.found.length} of ${total} found`}>
              <span>{s.found.length} / {total}</span>
              <span className="sn-moons">
                {scene.differences.map((_, i) => (
                  <Pic key={i} src={`${IMG}/icons/${s.found.includes(i) ? "moon-found" : "moon-empty"}.svg`} alt="" />
                ))}
              </span>
            </div>
            {allFoundNow
              ? <button type="button" className="sn-btn green" onClick={goNext}>{isLast ? "See results" : "Next picture"} <Pic src={`${IMG}/icons/next-arrow.svg`} alt="" /></button>
              : <button type="button" className="sn-hint" onClick={onHint} disabled={nextUnfound(s, scene) < 0}><Pic src={`${IMG}/icons/hint-bulb.svg`} alt="" /> Hint</button>}
          </div>
        )}
      </div>

      <div className="sn-sr" aria-live="polite">{announce}</div>
    </div>
  );
}
