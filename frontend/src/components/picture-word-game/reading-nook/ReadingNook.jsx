import { useEffect, useRef, useState } from "react";
import PaoRead from "./PaoRead";
import { CATEGORIES } from "../data";
import { usePwSpeech } from "../pwUi";
import { WordPicture } from "../wordArt";
import { SpeakerIcon, CheckIcon, StarIcon, BackArrowIcon } from "../illustrations";
import "./readingNook.css";

// Picture Word "Reading Nook": category pick, play, and done screens in a cozy library.
// The game logic (questions, analytics, reporting) stays in ../PictureWordGame.jsx.
const WORD_PNG = new Set(["apple", "ball", "banana", "book", "broccoli", "carrot", "cat", "cup", "dog", "hat", "peach", "pineapple"]);
const BOOKS = ["#E5484D", "#2F6FD6", "#2BA39B", "#F2A900", "#8B5CD6", "#E07B2E", "#E5484D", "#2F6FD6"];
const TILES = ["#4F46E5", "#B45309", "#BE185D"];
const GOOD_MS = 1500;
const first = (n) => String(n || "friend").split(" ")[0];

function WordPic({ word, size, alt }) {
  const [bad, setBad] = useState(false);
  const key = word.toLowerCase();
  if (WORD_PNG.has(key) && !bad) {
    return <img src={`/games/reading/words/${key}.png`} alt={alt || word} className="rn-wordimg" style={{ width: size, height: size }} draggable={false} onError={() => setBad(true)} />;
  }
  return <WordPicture word={word} size={size} label={alt || word} />;
}

function Shelf({ side }) {
  return (
    <div className={`rn-shelf ${side}`} aria-hidden="true">
      {[0, 1, 2].map((r) => (
        <div key={r} className="rn-row">
          {Array.from({ length: 7 }, (_, i) => {
            const k = (i * 3 + r * 2 + (side === "r" ? 3 : 0)) % BOOKS.length;
            return <i key={i} style={{ background: BOOKS[k], height: `${60 + ((i * 17 + r * 11) % 36)}%` }} />;
          })}
        </div>
      ))}
    </div>
  );
}

function Room({ children, preview, onBack, middle, right, bubble, pose, paoClass = "" }) {
  return (
    <div className="rn">
      <div className="rn-lamp" aria-hidden="true" />
      <Shelf side="l" />
      <Shelf side="r" />
      <div className="rn-floor" aria-hidden="true" />
      <div className="rn-rug" aria-hidden="true" />
      {preview && <div className="rn-preview" role="status">Preview · scores are not saved</div>}
      <div className="rn-top">
        <button type="button" className="rn-pill" onClick={onBack} aria-label="Back"><BackArrowIcon size={18} /> <span>Back</span></button>
        <div className="rn-top-mid">{middle}</div>
        <div className="rn-top-right">{right}</div>
      </div>
      {children}
      <div className={`rn-paowrap ${paoClass}`}>
        <div className="rn-bubble" aria-live="polite">{bubble}</div>
        <PaoRead pose={pose} />
      </div>
    </div>
  );
}

// ─── Category pick ────────────────────────────────────────────────────────────
export function PickScreen({ onSelect, onClose, onOpenSettings, patientName, wordsPerRound = 6, mastered = {}, preview }) {
  const { speak, cancel } = usePwSpeech(true);
  const line = `Hi ${first(patientName)}! What shall we read?`;
  useEffect(() => { speak(line); return cancel; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  return (
    <Room preview={preview} onBack={onClose} pose="hello" bubble={line}
      right={onOpenSettings && <button type="button" className="rn-pill rn-icon" onClick={onOpenSettings} aria-label="Therapist settings">⚙</button>}>
      <main className="rn-center">
        <section className="rn-dialog" aria-label="Choose a category">
          <h2>What shall we read?</h2>
          <p className="rn-sub">Tap a picture to start.</p>
          <div className="rn-cats">
            {CATEGORIES.map((c) => {
              const n = Math.min(mastered[c.id] || 0, wordsPerRound);
              return (
                <button key={c.id} type="button" className="rn-cat" style={{ background: c.light, borderColor: c.dark, color: c.ink }} onClick={() => onSelect(c.id)}
                  aria-label={`${c.label}, ${wordsPerRound} words, ${n} mastered`}>
                  <WordPic word={c.art} size="var(--cat-pic)" alt="" />
                  <b>{c.label}</b>
                  <small>{wordsPerRound} words</small>
                  {n > 0 && <span className="rn-mast" aria-hidden="true">{Array.from({ length: n }, (_, i) => <StarIcon key={i} size={14} />)}</span>}
                </button>
              );
            })}
          </div>
          <button type="button" className="rn-later" onClick={onClose}>Maybe later</button>
        </section>
      </main>
    </Room>
  );
}

// ─── Play ─────────────────────────────────────────────────────────────────────
export function PlayScreen({ questions, categoryLabel, readAloud = true, autoHintAfter = 2, preview, patientName, onBack, onFinish, onWrongTry, logger }) {
  const { speak, cancel } = usePwSpeech(readAloud);
  const [current, setCurrent] = useState(0);
  const [wrong, setWrong] = useState([]);
  const [lastWrong, setLastWrong] = useState(null);
  const [shake, setShake] = useState(0);
  const [hint, setHint] = useState(false);
  const [picked, setPicked] = useState(false);
  const [stars, setStars] = useState(0);
  const [results, setResults] = useState([]);
  const [pose, setPose] = useState("ask");
  const [line, setLine] = useState("Which word is this?");
  const timers = useRef([]);
  const tries = useRef(0);
  const startedAt = useRef(Date.now());
  const shownAt = useRef(Date.now());
  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  const q = questions[current];
  const answer = q.item.word;
  const letter = answer.charAt(0).toUpperCase();

  useEffect(() => () => { clear(); cancel(); }, []); // eslint-disable-line

  useEffect(() => { // a new picture
    clear();
    setWrong([]); setLastWrong(null); setHint(false); setPicked(false); tries.current = 0;
    shownAt.current = Date.now();
    logger?.log("prompt_shown", {});
    const ask = () => { setPose("ask"); setLine("Which word is this?"); speak("Which word is this?"); later(() => { setPose("your-turn"); setLine("Tap the word"); }, 2600); };
    if (current === 0) ask();
    else { setPose("oh"); setLine("A new picture!"); later(ask, 1100); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const showHint = () => {
    if (hint || picked) return;
    clear(); setHint(true); setPose("hint"); setLine("Listen with me");
    speak(`${answer}. It starts with ${letter}.`, { listen: true });
    later(() => { setPose("your-turn"); setLine("Tap the word"); }, 3200);
  };
  const hear = () => { clear(); setPose("hint"); setLine("Listen with me"); speak(answer, { listen: true }); later(() => { setPose("your-turn"); setLine("Tap the word"); }, 2600); };

  const select = (w) => {
    if (picked || wrong.includes(w)) return;
    clear();
    const ok = w === answer;
    logger?.log("response_given", { responseTimeMs: Date.now() - shownAt.current, isCorrect: ok, inputMethod: "tap" });
    if (ok) {
      const firstTry = tries.current === 0;
      setPicked(true); setStars((s) => s + 1);
      setResults((r) => [...r, { word: answer, firstTry, hint }]);
      setPose("good"); setLine("Great reading!"); speak(`${answer}! Great reading!`);
      logger?.log("praise_shown", {});
      return;
    }
    tries.current += 1; onWrongTry?.();
    setWrong((p) => [...p, w]); setLastWrong(w); setShake((n) => n + 1);
    setPose("oops"); setLine("Try another word"); speak("Try another word");
    later(() => { setPose("your-turn"); setLine("Tap the word"); }, GOOD_MS);
    if (!hint && tries.current >= autoHintAfter) later(showHint, GOOD_MS + 400);
  };

  const next = () => {
    cancel(); clear();
    if (current + 1 >= questions.length) {
      onFinish({ stars, firstTry: results.filter((r) => r.firstTry).length, hints: results.filter((r) => r.hint).length, seconds: Math.round((Date.now() - startedAt.current) / 1000), results });
    } else setCurrent((c) => c + 1);
  };

  return (
    <Room preview={preview} onBack={() => { cancel(); onBack(); }} pose={pose} bubble={line}
      middle={
        <div className="rn-pill rn-dots" role="img" aria-label={`${categoryLabel}, word ${current + 1} of ${questions.length}`}>
          {questions.map((_, i) => <i key={i} className={i < current || (i === current && picked) ? "done" : i === current ? "now" : ""} />)}
        </div>
      }
      right={<div className="rn-pill rn-star" role="img" aria-label={`${stars} stars`}><StarIcon size={26} /> {stars}</div>}>
      <main className="rn-play">
        <section className="rn-card" aria-label="Picture">
          <span className="rn-tag">{categoryLabel}</span>
          {picked && <span className="rn-plus"><StarIcon size={18} /> +1 star</span>}
          <div className="rn-circle" style={{ background: q.item.tint }}>
            <WordPic word={answer} size="var(--pic)" alt={answer} />
            {picked && <span className="rn-checkbadge" aria-hidden="true"><CheckIcon size={34} /></span>}
          </div>
          <button type="button" className="rn-hear" onClick={hear} aria-label={`Hear the word ${answer}`}><SpeakerIcon size={22} /> Hear it</button>
        </section>

        <section className="rn-words" aria-label="Words">
          <h2 className="rn-q">{picked ? "You found it!" : "Which word is this?"}</h2>
          {q.options.map((w, i) => {
            const right = picked && w === answer;
            const bad = wrong.includes(w);
            const glow = hint && !picked && w === answer;
            return (
              <div key={w} className="rn-wordrow">
                <button type="button" className={`rn-word${right ? " right" : ""}${bad ? " bad" : ""}${glow ? " glow" : ""}${bad && lastWrong === w ? " shake" : ""}`}
                  key={bad ? `${w}${shake}` : w} onClick={() => select(w)} disabled={picked || bad} aria-label={w}>
                  <span className="rn-num" style={{ background: right ? "#1F7A3A" : bad ? "#B42318" : TILES[i % 3] }} aria-hidden="true">
                    {right ? "✓" : bad ? "✕" : i + 1}
                  </span>
                  <span className="rn-wtxt">{w}</span>
                  {right && <span className="rn-wtag good">Great!</span>}
                  {bad && <span className="rn-wtag oops">Try another</span>}
                  {glow && <span className="rn-wtag glow">This one</span>}
                </button>
                <button type="button" className="rn-spk" onClick={() => speak(w, { listen: true })} aria-label={`Hear ${w}`}><SpeakerIcon size={22} /></button>
              </div>
            );
          })}
          {picked
            ? <button type="button" className="rn-next" onClick={next} data-autofocus>{current + 1 >= questions.length ? "See results" : "Next word"} →</button>
            : <button type="button" className="rn-help" onClick={showHint} disabled={hint}>{hint ? "Hint used" : "Need help?"}</button>}
        </section>
      </main>
    </Room>
  );
}

// ─── Done ─────────────────────────────────────────────────────────────────────
const stars3 = (firstTry, total, hints) => (total && firstTry / total >= 5 / 6 && hints <= 1 ? 3 : total && firstTry / total >= 0.5 ? 2 : 1);

export function DoneScreen({ categoryLabel, patientName, stats, badge, preview, onReplay, onNewGroup, onBack }) {
  const { speak, cancel } = usePwSpeech(true);
  const [rest, setRest] = useState(false);
  const total = stats.results.length;
  const rating = stars3(stats.firstTry, total, stats.hints);
  useEffect(() => {
    speak("You read them all!");
    const t = setTimeout(() => setRest(true), 3500);
    return () => { clearTimeout(t); cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Room preview={preview} onBack={onBack} pose={rest ? "rest" : "all-done"} bubble={rest ? "See you soon!" : "You read them all!"}>
      <main className="rn-center">
        <section className="rn-dialog rn-done" aria-label="Results">
          <h2>You read all the {categoryLabel} words, {first(patientName)}!</h2>
          <div className="rn-bigstars" role="img" aria-label={`${rating} out of 3 stars`}>
            {[1, 2, 3].map((n) => <StarIcon key={n} size={n === 2 ? 76 : 56} className={n <= rating ? "rn-on" : "rn-off"} />)}
          </div>
          <p className="rn-sub">{stats.firstTry} of {total} on the first try · {stats.hints} hint{stats.hints === 1 ? "" : "s"}</p>
          <div className="rn-readlist">
            {stats.results.map((r, i) => (
              <span key={i} className="rn-readitem"><WordPic word={r.word} size={44} alt="" /><b>{r.word}</b><span aria-label={r.hint ? "used a hint" : "read it"}>{r.hint ? "💡" : "✓"}</span></span>
            ))}
          </div>
          {badge?.target > 0 && <p className="rn-sub"><b>{badge.name}</b>: {badge.progress || 0}/{badge.target}{badge.earned ? " · Badge earned!" : ""}</p>}
          <div className="rn-btns">
            <button type="button" className="rn-next" onClick={onReplay} data-autofocus>Play again</button>
            <button type="button" className="rn-alt" onClick={onNewGroup}>Pick another</button>
            <button type="button" className="rn-alt" onClick={onBack}>Back to games</button>
          </div>
          {preview && <p className="rn-sub">Preview · this score was not saved</p>}
        </section>
      </main>
    </Room>
  );
}
