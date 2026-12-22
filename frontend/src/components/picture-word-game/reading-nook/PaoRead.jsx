import { useState } from "react";

// Pao the little reader (mustard cap, teal sweater). Final art: /games/reading/pao-read-{name}.svg.
// Until the SVG exports exist the low-res PNG previews in /games/reading/poses-preview/ are used, then nothing (never a broken image).
export const READ_POSES = ["hello", "ask", "your-turn", "hint", "good", "oops", "oh", "all-done", "rest"];
const CAPTION = {
  hello: "Pao the reader says hello",
  ask: "Pao asks which word",
  "your-turn": "Pao waits for you to tap a word",
  hint: "Pao listens with you",
  good: "Pao says great reading",
  oops: "Pao says try another word",
  oh: "Pao sees a new picture",
  "all-done": "Pao cheers, you read them all",
  rest: "Pao says see you soon",
};

export default function PaoRead({ pose = "hello" }) {
  const name = READ_POSES.includes(pose) ? pose : "hello";
  const [stage, setStage] = useState({}); // name -> 0 svg, 1 png, 2 none
  const step = stage[name] || 0;
  const src = step === 0 ? `/games/reading/pao-read-${name}.svg` : `/games/reading/poses-preview/pao-read-${name}.png`;
  return (
    <div className="rn-paobox">
      {step < 2 && (
        <img key={src} src={src} alt={CAPTION[name]} draggable={false}
          onError={() => setStage((s) => ({ ...s, [name]: step + 1 }))} />
      )}
    </div>
  );
}
