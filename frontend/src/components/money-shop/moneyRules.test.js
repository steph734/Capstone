import { describe, it, expect } from "vitest";
import { itemType, itemValue, itemName, spokenName, makeBatches, judge, withIds } from "./moneyRules";

const bill = (v) => ({ label: `${v} peso bill`, text: `${v} pesos`, zone_key: "wallet" });
const coin = (v) => ({ label: `${v} peso coin`, text: `${v} pesos`, zone_key: "purse" });

describe("moneyShop", () => {
  it("knows bills from coins and reads values", () => {
    expect(itemType(bill(20))).toBe("bill");
    expect(itemType(coin(5))).toBe("coin");
    expect(itemType({ type: "coin", zone_key: "wallet" })).toBe("coin");
    expect(itemValue(bill(100))).toBe(100);
    expect(itemName(coin(1))).toBe("1 peso");
    expect(spokenName(bill(20))).toBe("twenty pesos");
    expect(spokenName(bill(1000))).toBe("one thousand pesos");
  });
  it("builds trays of 4 with 2 bills and 2 coins", () => {
    const all = withIds([bill(20), bill(50), bill(100), bill(200), bill(500), bill(1000), coin(1), coin(5), coin(10), coin(20)], 2);
    const batches = makeBatches(all);
    expect(batches.flat()).toHaveLength(10);
    expect(batches[0]).toHaveLength(4);
    expect(batches[0].filter((i) => i.type === "bill")).toHaveLength(2);
    expect(batches[0].filter((i) => i.type === "coin")).toHaveLength(2);
    batches.forEach((b) => expect(b.length).toBeLessThanOrEqual(4));
  });
  it("keeps a short, bills-only level as one tray", () => {
    expect(makeBatches(withIds([bill(20), bill(50), bill(100)], 1))).toHaveLength(1);
  });
  it("judges the bin", () => {
    expect(judge(bill(20), "wallet")).toBe("right");
    expect(judge(bill(20), "purse")).toBe("wrong");
  });
});
