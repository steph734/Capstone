import { useState } from "react";

// Pao the shopkeeper (green cap with a gold band, coin-pattern apron; a wooden coin tray when he holds the plate).
// The final art is /games/money/pao-money-{name}.svg. Until the artist's SVG exports are in that folder, the
// low-resolution PNG cut-outs in /games/money/poses-preview/ are used, so Pao never shows as a broken image.
export const MONEY_POSES = ["hello", "ask", "your-turn", "hint", "good", "oops", "oh", "all-done", "rest"];
const CAPTION = {
  hello: "Pao the shopkeeper says welcome",
  ask: "Pao asks where the money goes",
  "your-turn": "Pao holds out his coin tray",
  hint: "Pao points to the right place",
  good: "Pao says yes",
  oops: "Pao says look again",
  oh: "Pao has a new piece",
  "all-done": "Pao cheers",
  rest: "Pao says come again",
};

export default function PaoMoney({ pose = "hello", height = 340 }) {
  const name = MONEY_POSES.includes(pose) ? pose : "hello";
  const [stage, setStage] = useState({}); // name -> 0 svg, 1 png, 2 none
  const step = stage[name] || 0;
  const src = step === 0 ? `/games/money/pao-money-${name}.svg` : `/games/money/poses-preview/pao-money-${name}.png`;
  return (
    <div style={{ position: "relative", height, minWidth: Math.round(height * 0.6), display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <span aria-hidden="true" style={{ position: "absolute", left: "50%", bottom: -4, transform: "translateX(-50%)", width: Math.round(height * 0.7), height: Math.max(10, Math.round(height * 0.04)), borderRadius: "50%", background: "rgba(60,40,15,.22)" }} />
      {step < 2 && (
        <img key={src} src={src} alt={CAPTION[name]} draggable={false}
          onError={() => setStage((s) => ({ ...s, [name]: step + 1 }))}
          style={{ position: "relative", height, width: "auto", display: "block" }} />
      )}
    </div>
  );
}
