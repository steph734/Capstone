import { useEffect, useMemo, useRef, useState } from "react";
import GameFinishScreen from "../GameFinishScreen";
import PaoMoney from "./PaoMoney";
import { useSpeech } from "../picture-word-game/ui";
import { binName, judge, itemName, itemType, makeBatches, spokenName, withIds } from "./moneyRules";
import "./moneyShop.css";

// Money Match ("Pao's shop"): bills go in the Wallet, coins go in the Coin purse.
// Tap or drag a piece, then tap or drop it on a bin. Rules live in moneyShop.js.
const IMG = "/games/money";
const WRONG_MS = 1000;
const OOPS_MS = 1500;
const GOOD_MS = 1500;
const MISSES_FOR_HINT = 2;
const CONFETTI = [[6, 10, "#E5484D"], [92, 6, "#F5B400"], [18, 60, "#7C3AED"], [84, 70, "#2E9E4F"], [50, 2, "#FF8A1F"], [70, 40, "#2F6FD6"]];
const CONTAINER = { wallet: "wallet", purse: "coin-purse" };

// A picture that never shows as a broken image: image_url, then the SVG placeholder, then a plain labelled box.
function MoneyPic({ item, className }) {
  const [stage, setStage] = useState(0);
  const v = item.value || 0;
  const srcs = [item.image_url, v ? `${IMG}/items/${itemType(item)}-${v}.svg` : null].filter(Boolean);
  const src = srcs[stage];
  if (!src) return <span className="ph" aria-label={itemName(item)} role="img">{v || "?"}</span>;
  return <img src={src} alt={itemName(item)} className={className} draggable={false} onError={() => setStage((n) => n + 1)} />;
}
function Pic({ src, alt = "", className, style }) {
  const [bad, setBad] = useState(false);
  if (bad) return null;
  return <img src={src} alt={alt} className={className} style={style} draggable={false} onError={() => setBad(true)} />;
}

export default function MoneyShop({ game, onExit, onFinish, preview = false }) {
  const zones = game.typeSettings?.sort_place?.zones?.length
    ? game.typeSettings.sort_place.zones
    : [{ zone_key: "wallet", label: "Wallet" }, { zone_key: "purse", label: "Coin purse" }];
  const batches = useMemo(() => {
    const all = (game.levels || []).flatMap((l, i) => withIds(l.items, l.level_order ?? i + 1));
    // the same piece can be in more than one level: keep each (id has the level number), so just batch them all
    return makeBatches(all);
  }, [game]);
  const readAloud = game.support?.read_aloud !== false;
  const { speak, cancel } = useSpeech(readAloud);

  const [bi, setBi] = useState(0);
  const [placed, setPlaced] = useState(() => new Set());
  const [selectedId, setSelectedId] = useState(null);
  const [misses, setMisses] = useState({}); // item id -> wrong tries
  const [glowZone, setGlowZone] = useState(null); // after 2 misses only the right bin glows
  const [wrongBin, setWrongBin] = useState(null); // { zone, key }
  const [shakeId, setShakeId] = useState(null);
  const [drag, setDrag] = useState(null); // { id, x, y }
  const [pose, setPose] = useState("hello");
  const [line, setLine] = useState("");
  const [score, setScore] = useState(0);
  const [screen, setScreen] = useState("play"); // play | rest | rewards
  const [announce, setAnnounce] = useState("");
  const timers = useRef([]);
  const dragRef = useRef(null);
  const totals = useRef({ placed: 0, wrong: 0, hints: 0 });
  const reported = useRef(false);

  const batch = batches[bi] || [];
  const left = batch.filter((it) => !placed.has(it.id));
  const batchDone = batch.length > 0 && left.length === 0;
  const isLast = bi === batches.length - 1;
  const selected = batch.find((it) => it.id === selectedId) || null;

  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); return id; };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const say = (text, spoken, opts = {}) => { setLine(text); setAnnounce(text); if (opts.speak !== false) speak(spoken ?? text); };

  useEffect(() => { // game starts
    setPose("hello");
    say("Sort the money");
    later(() => { setPose("ask"); say("Where does it go?", undefined, { speak: false }); }, 1800);
    return () => { clearTimers(); cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const select = (item) => {
    if (batchDone || screen !== "play") return;
    setWrongBin(null);
    setGlowZone(null);
    setSelectedId(item.id);
    setPose("your-turn");
    say("Where does it go?", spokenName(item));
  };
  const unselect = () => { setSelectedId(null); setPose("ask"); };

  const place = (zoneKey, itemOverride) => {
    const item = itemOverride || selected;
    if (!item || batchDone) return;
    clearTimers();
    if (judge(item, zoneKey) === "right") {
      const next = new Set(placed);
      next.add(item.id);
      totals.current.placed += 1;
      setPlaced(next);
      setSelectedId(null);
      setGlowZone(null);
      setScore((n) => n + 1);
      const name = binName(zones, zoneKey);
      setPose("good");
      say(`Yes! In the ${name}`);
      const done = batch.every((it) => next.has(it.id));
      if (done) {
        later(() => {
          setPose("all-done");
          say("All sorted!");
          if (isLast && !reported.current) {
            reported.current = true;
            const t = totals.current;
            const total = batches.flat().length;
            onFinish?.({ correct: total, attempts: t.placed + t.wrong, hints_used: t.hints, stars: total, detail: { trays: batches.length, placed: t.placed } });
          }
        }, GOOD_MS);
      } else {
        later(() => { setPose("ask"); setLine("Where does it go?"); }, GOOD_MS);
      }
      return;
    }
    // Wrong bin: red ring and x on the bin, the piece shakes and goes back, nothing is lost.
    totals.current.wrong += 1;
    const n = (misses[item.id] || 0) + 1;
    setMisses((m) => ({ ...m, [item.id]: n }));
    const key = Date.now();
    setWrongBin({ zone: zoneKey, key });
    later(() => setWrongBin((w) => (w && w.key === key ? null : w)), WRONG_MS);
    setShakeId(item.id);
    later(() => setShakeId(null), 500);
    setSelectedId(null);
    const right = binName(zones, item.zone_key);
    if (n >= MISSES_FOR_HINT) {
      setGlowZone(item.zone_key); // only the right bin glows
      totals.current.hints += 1;
      setPose("hint");
      say("Look over here!");
    } else {
      setPose("oops");
      say(`Try the ${right}`);
      later(() => { setPose("ask"); setLine("Where does it go?"); }, OOPS_MS);
    }
  };

  const onBinClick = (zoneKey) => {
    if (!selected) { say("Pick a piece first", undefined, { speak: false }); return; }
    place(zoneKey);
  };

  // ---- Dragging: pointer events (a short press with no movement is a tap) ----
  const onDown = (e, item) => {
    if (batchDone || screen !== "play" || e.button > 0) return;
    dragRef.current = { id: item.id, sx: e.clientX, sy: e.clientY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not supported */ }
  };
  const onMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 10) return;
    if (!d.moved) { const it = batch.find((x) => x.id === d.id); if (it) select(it); }
    d.moved = true;
    setDrag({ id: d.id, x: e.clientX, y: e.clientY });
  };
  const onUp = (e, item) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (!d.moved) { selectedId === item.id ? unselect() : select(item); return; } // a tap
    setDrag(null);
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-bin]");
    if (el) place(el.getAttribute("data-bin"), item);
    else setSelectedId(null); // dropped away from the bins: the piece goes back
  };
  const onCancel = () => { dragRef.current = null; setDrag(null); };

  const goNext = () => {
    clearTimers();
    cancel();
    if (isLast) {
      setScreen("rest");
      setPose("rest");
      say("Thank you! Come again!");
      return;
    }
    setBi((i) => i + 1);
    setPlaced(new Set());
    setMisses({});
    setWrongBin(null);
    setGlowZone(null);
    setSelectedId(null);
    setPose("oh");
    say("A new piece!");
    later(() => { setPose("ask"); say("Where does it go?", undefined, { speak: false }); }, 1200);
  };
  const playAgain = () => {
    clearTimers();
    reported.current = false;
    totals.current = { placed: 0, wrong: 0, hints: 0 };
    setBi(0); setPlaced(new Set()); setMisses({}); setSelectedId(null); setScore(0); setWrongBin(null); setGlowZone(null);
    setScreen("play");
    setPose("hello");
    say("Sort the money");
    later(() => { setPose("ask"); say("Where does it go?", undefined, { speak: false }); }, 1800);
  };
  const leave = () => { clearTimers(); cancel(); onExit?.(); };

  if (!batches.length) {
    return (
      <div className="ms" style={{ alignItems: "center", justifyContent: "center", gap: 20, textAlign: "center", padding: 24 }}>
        <p style={{ fontSize: 24, fontWeight: 800 }}>Money Match has no pieces yet.</p>
        <button type="button" className="ms-btn light" onClick={onExit}>Back to games</button>
      </div>
    );
  }

  if (screen === "rewards") {
    const total = batches.flat().length;
    const gains = Object.entries(game.statGains || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} +${v}`);
    return (
      <GameFinishScreen
        title="All sorted!"
        subtitle={`All ${total} pieces are in the right places.`}
        badge={game.badge ? { name: game.badge.name, shape: game.badge.shape, colour: game.badge.colour, symbol: game.badge.symbol } : null}
        badgeFallback={{ emoji: "💵", name: game.badge?.name || "Money Match" }}
        xp={game.pointsPerPlay ?? 100}
        chips={gains}
        replayLabel="Play again"
        onReplay={playAgain}
        onExit={leave}
      />
    );
  }

  const resting = screen === "rest";
  const paoH = paoHeight();

  return (
    <div className="ms">
      <div className="ms-awning" aria-hidden="true" />
      <Pic src={`${IMG}/background/lamp.svg`} className="ms-lamp" />
      <div className="ms-counter" aria-hidden="true" />
      {preview && <div className="ms-preview" role="status">Preview · scores are not saved</div>}

      <div className="ms-top">
        <button type="button" className="ms-pill" onClick={leave} aria-label="Games"><Pic src={`${IMG}/icons/back-arrow.svg`} style={{ filter: "invert(10%) sepia(40%) saturate(900%) hue-rotate(5deg)" }} /><span className="ms-games-text">Games</span></button>
        <div className="ms-pill ms-stars" role="img" aria-label={`${score} stars`}><Pic src={`${IMG}/icons/star.svg`} /> {score}</div>
      </div>

      <div className="ms-main">
        <div className="ms-left">
          <div className="ms-bubble" aria-live="polite">
            <button type="button" className="ms-say" onClick={() => speak(line)} aria-label="Hear Pao"><Pic src={`${IMG}/icons/speaker-white.svg`} /></button>
            <span>{line}</span>
          </div>
          <div className="ms-pao">
            {(batchDone || resting) && <div className="ms-confetti" aria-hidden="true">{CONFETTI.map(([x, y, c], i) => <i key={i} style={{ left: `${x}%`, top: `${y}%`, background: c, borderRadius: i % 2 ? "50%" : 3, animationDelay: `${i * 0.15}s` }} />)}</div>}
            <PaoMoney pose={pose} height={paoH} />
          </div>
        </div>
        <div className="ms-bar" aria-hidden="true" />

        <div className="ms-right">
          {!resting && (
            <section className="ms-tray" aria-label="Money to sort">
              {batch.map((it) => {
                const gone = placed.has(it.id);
                if (gone) return <span key={it.id} aria-hidden="true" />;
                return (
                  <button
                    key={it.id}
                    type="button"
                    aria-pressed={selectedId === it.id}
                    aria-label={`${itemName(it)}, ${it.type === "bill" ? "bill" : "coin"}`}
                    className={`ms-item${selectedId === it.id ? " sel" : ""}${shakeId === it.id ? " shake" : ""}${drag?.id === it.id ? " hidden" : ""}`}
                    onPointerDown={(e) => onDown(e, it)}
                    onPointerMove={onMove}
                    onPointerUp={(e) => onUp(e, it)}
                    onPointerCancel={onCancel}
                    onClick={(e) => { if (e.detail === 0) (selectedId === it.id ? unselect() : select(it)); }} /* keyboard: Enter or Space */
                  >
                    <span className={`ms-pic ${it.type === "coin" ? "coin" : ""}`}><MoneyPic item={it} /></span>
                    <span className="name">{itemName(it)}</span>
                  </button>
                );
              })}
            </section>
          )}

          <div className="ms-bins">
            {zones.map((z) => {
              const inBatch = batch.filter((it) => it.zone_key === z.zone_key);
              const inside = inBatch.filter((it) => placed.has(it.id));
              const full = inBatch.length > 0 && inside.length === inBatch.length;
              const glow = !resting && !batchDone && (glowZone ? glowZone === z.zone_key : Boolean(selected));
              const bad = wrongBin?.zone === z.zone_key;
              const count = resting ? null : `${inside.length} / ${inBatch.length}`;
              return (
                <button
                  key={z.zone_key}
                  type="button"
                  data-bin={z.zone_key}
                  aria-label={`${z.label}: ${inside.length} of ${inBatch.length}`}
                  className={`ms-bin${glow ? " glow" : ""}${full && !bad ? " ok" : ""}${bad ? " bad" : ""}`}
                  onClick={() => onBinClick(z.zone_key)}
                  disabled={resting}
                >
                  {full && !bad && <Pic src={`${IMG}/markers/badge-correct.svg`} alt="Done" className="badge" />}
                  {bad && <Pic src={`${IMG}/markers/badge-wrong.svg`} alt="Not this one" className="badge" />}
                  <span className="cont">
                    {inside.slice(-2).map((it, i) => (
                      <span key={it.id} className="peek" style={{ right: `${-14 + i * 22}%`, top: i ? "-12%" : "-4%" }}><MoneyPic item={it} /></span>
                    ))}
                    <Pic src={`${IMG}/containers/${CONTAINER[z.zone_key] || "wallet"}.svg`} alt="" className="main" />
                  </span>
                  <span className="bname">{z.label} {count && <span className="count">{count}</span>}</span>
                </button>
              );
            })}
          </div>

          {(batchDone || resting) && (
            <div className="ms-result">
              {resting ? (
                <>
                  <button type="button" className="ms-btn purple" onClick={playAgain}>Play again</button>
                  <button type="button" className="ms-btn light" onClick={() => setScreen("rewards")}>My rewards</button>
                </>
              ) : (
                <button type="button" className="ms-btn green" onClick={goNext}>{isLast ? "Finish" : "Next"}</button>
              )}
            </div>
          )}
        </div>
      </div>

      {drag && (() => {
        const it = batch.find((x) => x.id === drag.id);
        return it ? <div className="ms-ghost" aria-hidden="true" style={{ left: drag.x, top: drag.y }}><span className={`ms-pic ${it.type === "coin" ? "coin" : ""}`}><MoneyPic item={it} /></span></div> : null;
      })()}
      <div className="ms-sr" aria-live="polite">{announce}</div>
    </div>
  );
}

// Pao's height by screen size (345 web, 370 tablet, 195 mobile), shrunk on short screens so nothing scrolls.
function paoHeight() {
  if (typeof window === "undefined") return 345;
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w < 700) return Math.round(Math.min(195, h * 0.2));
  if (w < 1100) return Math.round(Math.min(370, h * 0.26));
  return Math.round(Math.min(345, Math.max(200, h * 0.43)));
}
