// Run: node --test tests/avg-date.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { weightedEntryDate, formatIsoDdMmYyyy, usdYieldValueFromAvgDate } from "../js/avg-date.js";

test("returns null for empty, invalid, or fully withdrawn series", () => {
  assert.equal(weightedEntryDate([]), null);
  assert.equal(weightedEntryDate(null), null);
  assert.equal(weightedEntryDate([{ date: "bad", amount: 100 }]), null);
  assert.equal(weightedEntryDate([{ date: "2024-01-01", amount: -500 }]), null);
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 1000 },
      { date: "2024-06-01", amount: -1000 },
    ]),
    null,
  );
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 1000 },
      { date: "2024-06-01", amount: -1500 },
    ]),
    null,
  );
});

test("single deposit returns its exact date", () => {
  assert.equal(weightedEntryDate([{ date: "2023-07-14", amount: 5000 }]), "2023-07-14");
});

test("equal deposits land on their exact midpoint", () => {
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 10000 },
      { date: "2024-01-31", amount: 10000 },
    ]),
    "2024-01-16",
  );
});

test("unequal deposits land on the amount-weighted center of mass", () => {
  // 10k on Jan 1 (day 0) + 20k on Jan 31 (day 30) -> day 20 = Jan 21
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 10000 },
      { date: "2024-01-31", amount: 20000 },
    ]),
    "2024-01-21",
  );
});

test("same-day entries net out before elimination", () => {
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 15000 },
      { date: "2024-01-01", amount: -5000 },
      { date: "2024-01-31", amount: 10000 },
    ]),
    "2024-01-16",
  );
});

test("withdrawal between two deposits splits in inverse-distance proportion", () => {
  // Jan 1 (+10k), Jan 15 (-10k), Jan 29 (+10k): symmetric -> 5k off each -> midpoint Jan 15
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 10000 },
      { date: "2024-01-15", amount: -10000 },
      { date: "2024-01-29", amount: 10000 },
    ]),
    "2024-01-15",
  );

  // Day 0 (+10k), Day 20 (-6k), Day 30 (+10k):
  // Distance to left = 20, right = 10 -> 1/3 (2k) from left, 2/3 (4k) from right.
  // Remaining: 8k at day 0, 6k at day 30 -> (8*0 + 6*30)/14 = 180/14 = 12.857 -> day 13 = Jan 14.
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 10000 },
      { date: "2024-01-21", amount: -6000 },
      { date: "2024-01-31", amount: 10000 },
    ]),
    "2024-01-14",
  );
});

test("withdrawal between deposits spills over cleanly when one side runs dry", () => {
  // Day 0 (+3k), Day 4 (-8k), Day 10 (+10k):
  // Ratio left=0.6, right=0.4 -> left caps at 3k (takes 2k from right, 5k total).
  // Remaining 3k withdrawal drains Day 10 -> leaves 5k at Day 10 (Jan 11).
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 3000 },
      { date: "2024-01-05", amount: -8000 },
      { date: "2024-01-11", amount: 10000 },
    ]),
    "2024-01-11",
  );
});

test("withdrawal after all deposits drains nearest latest deposit and never undershoots start", () => {
  // 2020 (+10k) and 2026 (-9k) -> remaining 1k stays at 2020-01-01 (does not shoot to 1966).
  assert.equal(
    weightedEntryDate([
      { date: "2020-01-01", amount: 10000 },
      { date: "2026-01-01", amount: -9000 },
    ]),
    "2020-01-01",
  );

  // Day 0 (+10k), Day 30 (+10k), Day 40 (-8k): drains 8k from Day 30 -> 10k@0, 2k@30 -> day 5 (Jan 6).
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: 10000 },
      { date: "2024-01-31", amount: 10000 },
      { date: "2024-02-10", amount: -8000 },
    ]),
    "2024-01-06",
  );
});

test("withdrawal before all deposits drains earliest deposit", () => {
  assert.equal(
    weightedEntryDate([
      { date: "2024-01-01", amount: -4000 },
      { date: "2024-01-11", amount: 6000 },
      { date: "2024-01-21", amount: 2000 },
    ]),
    "2024-01-16",
  );
});

test("formatIsoDdMmYyyy formats ISO dates as dd.mm.yyyy and invalid values as -", () => {
  assert.equal(formatIsoDdMmYyyy("2024-03-09"), "09.03.2024");
  assert.equal(formatIsoDdMmYyyy(null), "-");
  assert.equal(formatIsoDdMmYyyy(""), "-");
  assert.equal(formatIsoDdMmYyyy("invalid"), "-");
});

test("usdYieldValueFromAvgDate compounds principal with rolled 3M USD curve", () => {
  const curve = [
    { date: "2025-01-01", rate: 3.65 },
    { date: "2025-04-01", rate: 7.3 },
  ];
  // Term 1: Jan 1 -> Apr 1 (90 days) at 3.65% -> 10000 * (1 + 0.0365 * 90 / 365) = 10090
  // Term 2: Apr 1 -> May 1 (30 days) at 7.30% -> 10090 * (1 + 0.073 * 30 / 365) = 10150.54
  assert.equal(usdYieldValueFromAvgDate(10000, "2025-01-01", "2025-05-01", curve), 10150.54);
  // Same day -> principal unchanged
  assert.equal(usdYieldValueFromAvgDate(10000, "2025-05-01", "2025-05-01", curve), 10000);
  // Missing curve, missing avgDate, or non-positive principal -> null
  assert.equal(usdYieldValueFromAvgDate(10000, "2025-01-01", "2025-05-01", []), null);
  assert.equal(usdYieldValueFromAvgDate(10000, null, "2025-05-01", curve), null);
  assert.equal(usdYieldValueFromAvgDate(0, "2025-01-01", "2025-05-01", curve), null);
  assert.equal(usdYieldValueFromAvgDate(-500, "2025-01-01", "2025-05-01", curve), null);
});
