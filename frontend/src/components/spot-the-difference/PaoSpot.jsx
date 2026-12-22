import { useState } from "react";

// Pao in his bedtime outfit (star pajamas and a nightcap with a pom-pom), 7 poses.
// The final art is /games/spot/pao-spot-{name}.svg. Until the artist's SVG exports are in that folder,
// the low-resolution PNG cut-outs in /games/spot/poses-preview/ are used, so Pao never shows as a broken image.
export const SPOT_POSES = ["hello", "search", "hint", "found", "oops", "all-found", "goodnight"];
const CAPTION = {
  hello: "Pao in pajamas says hello",
  search: "Pao looks with a magnifying glass",
  hint: "Pao points at the pictures",
  found: "Pao is happy",
  oops: "Pao says look again",
  "all-found": "Pao cheers",
  goodnight: "Pao says good night",
};

export default function PaoSpot({ pose = "hello", height = 300 }) {
  const name = SPOT_POSES.includes(pose) ? pose : "hello";
  const [stage, setStage] = useState({}); // name -> 0 svg, 1 png, 2 none
  const step = stage[name] || 0;
  const src = step === 0 ? `/games/spot/pao-spot-${name}.svg` : `/games/spot/poses-preview/pao-spot-${name}.png`;
  return (
    <div style={{ position: "relative", height, minWidth: Math.round(height * 0.7), display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <span aria-hidden="true" style={{ position: "absolute", left: "50%", bottom: -6, transform: "translateX(-50%)", width: Math.round(height * 0.8), height: 16, borderRadius: "50%", background: "rgba(0,0,0,.3)" }} />
      {step < 2 && (
        <img key={src} src={src} alt={CAPTION[name]} draggable={false}
          onError={() => setStage((s) => ({ ...s, [name]: step + 1 }))}
          style={{ position: "relative", height, width: "auto", display: "block" }} />
      )}
    </div>
  );
}
