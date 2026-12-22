import { useState } from "react";

// Pao dressed as a little painter (red beret, lilac paint-splatter smock; a palette when he holds the plate).
// The final art is /games/colors/pao-colors-{name}.svg. Until the artist's SVG exports are in that folder, the
// low-resolution PNG cut-outs in /games/colors/poses-preview/ are used, so Pao never shows as a broken image.
export const COLORS_POSES = ["hello", "ask", "watch", "your-turn", "good", "oops", "oh", "all-done", "rest"];
const CAPTION = {
  hello: "Pao the painter says hello",
  ask: "Pao asks what color is next",
  watch: "Pao points at the colors",
  "your-turn": "Pao holds out his palette",
  good: "Pao says yes",
  oops: "Pao says try again",
  oh: "Pao has a new pattern",
  "all-done": "Pao cheers",
  rest: "Pao admires the painting",
};

export default function PaoColors({ pose = "hello", height = 340 }) {
  const name = COLORS_POSES.includes(pose) ? pose : "hello";
  const [stage, setStage] = useState({}); // name -> 0 svg, 1 png, 2 none
  const step = stage[name] || 0;
  const src = step === 0 ? `/games/colors/pao-colors-${name}.svg` : `/games/colors/poses-preview/pao-colors-${name}.png`;
  return (
    <div style={{ position: "relative", height, minWidth: Math.round(height * 0.6), display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <span aria-hidden="true" style={{ position: "absolute", left: "50%", bottom: -4, transform: "translateX(-50%)", width: Math.round(height * 0.7), height: Math.max(10, Math.round(height * 0.04)), borderRadius: "50%", background: "rgba(80,50,20,.25)" }} />
      {step < 2 && (
        <img key={src} src={src} alt={CAPTION[name]} draggable={false}
          onError={() => setStage((s) => ({ ...s, [name]: step + 1 }))}
          style={{ position: "relative", height, width: "auto", display: "block" }} />
      )}
    </div>
  );
}
