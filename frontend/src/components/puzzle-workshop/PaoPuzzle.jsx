import { useState } from "react";

// Pao the builder (yellow hard hat, denim overalls). Final art: /games/puzzle/pao-puzzle-{name}.svg.
// Until those SVG exports exist the low-res PNG previews in /games/puzzle/poses-preview/ are used, then nothing (never a broken image).
export const PUZZLE_POSES = ["hello", "ask", "oh", "your-turn", "hint", "good", "oops", "all-done", "rest"];
const CAPTION = {
  hello: "Pao the builder says hello",
  ask: "Pao asks which piece",
  oh: "Pao has a new piece",
  "your-turn": "Pao shows the tray",
  hint: "Pao points to the right hole",
  good: "Pao says yes",
  oops: "Pao says try again",
  "all-done": "Pao cheers, puzzle done",
  rest: "Pao says great building",
};

export default function PaoPuzzle({ pose = "hello", height = 300 }) {
  const name = PUZZLE_POSES.includes(pose) ? pose : "hello";
  const [stage, setStage] = useState({}); // name -> 0 svg, 1 png, 2 none
  const step = stage[name] || 0;
  const src = step === 0 ? `/games/puzzle/pao-puzzle-${name}.svg` : `/games/puzzle/poses-preview/pao-puzzle-${name}.png`;
  return (
    <div className="pz-paobox" style={{ height, minWidth: typeof height === "number" ? Math.round(height * 0.6) : undefined }}>
      {step < 2 && (
        <img key={src} src={src} alt={CAPTION[name]} draggable={false}
          onError={() => setStage((s) => ({ ...s, [name]: step + 1 }))}
          style={{ height, width: "auto", display: "block" }} />
      )}
    </div>
  );
}
