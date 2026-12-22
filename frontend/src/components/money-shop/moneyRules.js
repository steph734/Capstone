// Pure rules for Money Match ("Pao's shop"): no React, so they are easy to test.
// Rule: bills go in the Wallet, coins go in the Coin purse (zone_key 'wallet' / 'purse' on each item).

export const BATCH_SIZE = 4;

export function itemType(item) {
  if (item?.type === "bill" || item?.type === "coin") return item.type;
  if (item?.zone_key === "wallet") return "bill";
  if (item?.zone_key === "purse") return "coin";
  return /coin/i.test(item?.label || "") ? "coin" : "bill";
}

/** The peso value (20, 100, ...) read from the item's value, label or text; 0 if none. */
export function itemValue(item) {
  if (Number.isFinite(Number(item?.value)) && Number(item.value) > 0) return Number(item.value);
  const m = String(item?.text || item?.label || "").match(/\d+/);
  return m ? Number(m[0]) : 0;
}

/** "20 pesos", "1 peso" */
export function itemName(item) {
  const v = itemValue(item);
  if (!v) return item?.text || item?.label || "money";
  return `${v} ${v === 1 ? "peso" : "pesos"}`;
}

const WORDS = { 1: "one", 5: "five", 10: "ten", 20: "twenty", 50: "fifty", 100: "one hundred", 200: "two hundred", 500: "five hundred", 1000: "one thousand" };
/** "twenty pesos": what Pao says when a piece is tapped. */
export function spokenName(item) {
  const v = itemValue(item);
  const w = WORDS[v];
  return w ? `${w} ${v === 1 ? "peso" : "pesos"}` : itemName(item);
}

/** Stable ids (the seed data has none). */
export function withIds(levelItems, order) {
  return (levelItems || []).map((it, i) => ({ ...it, id: `${order}-${i}-${it.zone_key}-${it.label}`, type: itemType(it), value: itemValue(it) }));
}

/**
 * Splits all the money in the game into trays of up to 4 pieces, 2 bills and 2 coins at a time when
 * both are left, so every tray needs both bins. Order inside a tray follows the data.
 */
export function makeBatches(items, size = BATCH_SIZE) {
  const bills = items.filter((i) => itemType(i) === "bill");
  const coins = items.filter((i) => itemType(i) === "coin");
  const half = Math.floor(size / 2);
  const out = [];
  while (bills.length || coins.length) {
    const batch = [...bills.splice(0, half), ...coins.splice(0, half)];
    while (batch.length < size && (bills.length || coins.length)) batch.push(bills.length ? bills.shift() : coins.shift());
    // mix bills and coins so the tray does not read "bills, then coins"
    const bs = batch.filter((i) => itemType(i) === "bill");
    const cs = batch.filter((i) => itemType(i) === "coin");
    const mixed = [];
    while (bs.length || cs.length) { if (bs.length) mixed.push(bs.shift()); if (cs.length) mixed.push(cs.shift()); }
    out.push(mixed);
  }
  return out;
}

/** Dropping `item` on `zoneKey`: 'right' or 'wrong'. */
export const judge = (item, zoneKey) => (item.zone_key === zoneKey ? "right" : "wrong");

/** Where the piece goes, for the bubble: "Wallet" */
export const binName = (zones, key) => zones.find((z) => z.zone_key === key)?.label || key;
