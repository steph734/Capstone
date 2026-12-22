import { useState } from "react";

// Feed Pao's own 10 poses (Pao with a mealtime bib). Originals live in /public/games/feed/.
// Only the height is set; the width follows (the artwork is 240x300).
export const PAO_FEED_POSES = ["hello", "hungry", "asking", "waiting", "hint", "eating", "yum", "not-this", "full", "thanks"];
export const PAO_FEED_CAPTION = {
  hello: "Pao says hello",
  hungry: "Pao is hungry",
  asking: "Pao asks for a food",
  waiting: "Pao waits with a plate",
  hint: "Pao points at the foods",
  eating: "Pao eats",
  yum: "Pao says yum",
  "not-this": "Pao says not this one",
  full: "Pao is full",
  thanks: "Pao says thank you",
};
// Where the plate is, as fractions of the image (x, y = centre of the plate, w = its width).
// Only the poses that hold the plate have one. Measure again if the artwork changes.
export const PAO_FEED_PLATE = {
  asking: { x: 0.44, y: 0.84, w: 0.6 },
  waiting: { x: 0.5, y: 0.83, w: 0.69 },
};
export const PAO_FEED_RATIO = 240 / 300;

/**
 * <PaoFeed pose height label>{children}</PaoFeed>
 * children are drawn on top of the image in a layer the same size as the image, so a
 * plate anchor (fractions of that layer) can be used to place food or a glow.
 */
export default function PaoFeed({ pose = "hello", height = 380, label, shadow = true, children }) {
  const [failed, setFailed] = useState(null);
  const name = PAO_FEED_POSES.includes(pose) ? pose : "hello";
  const width = Math.round(height * PAO_FEED_RATIO);
  const src = failed === name ? "/pao/svg/pao-great.svg" : `/games/feed/pao-feed-${name}.svg`;
  return (
    <div style={{ position: "relative", width, height, flexShrink: 0 }}>
      {shadow && (
        <span aria-hidden="true" style={{ position: "absolute", left: "50%", bottom: -6, transform: "translateX(-50%)", width: Math.round(width * 1.15), height: 16, borderRadius: "50%", background: "rgba(0,0,0,.14)" }} />
      )}
      <img src={src} alt={label || PAO_FEED_CAPTION[name]} draggable={false}
        onError={() => setFailed(name)}
        style={{ position: "relative", zIndex: 1, height, width: "auto", display: "block", margin: "0 auto" }} />
      <div style={{ position: "absolute", inset: 0, zIndex: 2, pointerEvents: "none" }}>{children}</div>
    </div>
  );
}
