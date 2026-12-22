import { describe, it, expect } from "vitest";
import scenes from "./spotScenes.json";
import { hitTest, initScene, tapScene, hintScene, hintLine, cleanScenes, rating } from "./spotNight";

const scene = scenes[0];
const d0 = scene.differences[0];

describe("spotNight", () => {
  it("ships six scenes with four differences each and hint texts", () => {
    expect(cleanScenes(scenes)).toHaveLength(6);
    scenes.forEach((s) => { expect(s.differences).toHaveLength(4); s.differences.forEach((d) => expect(d.hint_text).toBeTruthy()); });
  });
  it("finds a difference at its centre and misses empty space", () => {
    expect(hitTest(scene, d0.x, d0.y, 600)).toBe(0);
    expect(hitTest(scene, 2, 2, 600)).toBe(-1);
  });
  it("gives small objects at least a 44px hit area", () => {
    const tiny = { differences: [{ x: 50, y: 50, r: 0.5 }] };
    expect(hitTest(tiny, 50 + (20 / 600) * 100, 50, 600)).toBe(0);
    expect(hitTest(tiny, 50 + (30 / 600) * 100, 50, 600)).toBe(-1);
  });
  it("counts a find, ignores repeats, and finishes", () => {
    let s = initScene();
    s = tapScene(s, scene, d0.x, d0.y, 600);
    expect(s.event).toBe("found"); expect(s.stars).toBe(1);
    s = tapScene(s, scene, d0.x, d0.y, 600);
    expect(s.event).toBe("already"); expect(s.stars).toBe(1);
    scene.differences.slice(1).forEach((d) => { s = tapScene(s, scene, d.x, d.y, 600); });
    expect(s.phase).toBe("done"); expect(s.stars).toBe(4);
  });
  it("never takes points away, and the second miss in a row plays the hint", () => {
    let s = tapScene(initScene(), scene, 1, 1, 600);
    expect(s.event).toBe("miss"); expect(s.stars).toBe(0);
    s = tapScene(s, scene, 1, 1, 600);
    expect(s.event).toBe("auto-hint"); expect(s.hintIdx).toBe(0); expect(s.stars).toBe(0);
  });
  it("hint button points at an unfound difference and the line names the place", () => {
    let s = tapScene(initScene(), scene, d0.x, d0.y, 600);
    s = hintScene(s, scene);
    expect(s.hintIdx).toBe(1);
    expect(hintLine(scene.differences[1])).toBe("Look next to the bed");
  });
  it("rates by hints and wrong taps", () => {
    expect(rating(0, 0)).toBe(3); expect(rating(1, 5)).toBe(2); expect(rating(3, 9)).toBe(1);
  });
});
