// Run: node --test tests/interest.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  cashFlowDiffDays,
  cashFlowYieldForDate,
  cashFlowAccrueWithCurve,
  accrueRolledDeposit,
  addIsoMonths,
} from "../js/interest.js";

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} ≠ ${expected}`);

test("cashFlowDiffDays counts calendar days and clamps negative ranges to 0", () => {
  assert.equal(cashFlowDiffDays("2024-01-01", "2024-01-01"), 0);
  assert.equal(cashFlowDiffDays("2024-01-10", "2024-01-01"), 0);
  assert.equal(cashFlowDiffDays("2024-02-01", "2024-03-01"), 29); // leap year
  assert.equal(cashFlowDiffDays("2025-02-01", "2025-03-01"), 28);
});

test("addIsoMonths clamps month-end dates across leap and non-leap years", () => {
  assert.equal(addIsoMonths("2023-11-30", 3), "2024-02-29");
  assert.equal(addIsoMonths("2024-11-30", 3), "2025-02-28");
  assert.equal(addIsoMonths("2025-01-31", 1), "2025-02-28");
  assert.equal(addIsoMonths("2025-01-15", 6), "2025-07-15");
});

test("cashFlowYieldForDate picks latest rate on or before date (falls back to earliest)", () => {
  const curve = [
    { date: "2025-03-01", rate: 42 },
    { date: "2025-01-01", rate: 36 },
    { date: "2025-06-01", rate: 48 },
  ];
  assert.equal(cashFlowYieldForDate(curve, "2024-12-15"), 36);
  assert.equal(cashFlowYieldForDate(curve, "2025-01-01"), 36);
  assert.equal(cashFlowYieldForDate(curve, "2025-02-28"), 36);
  assert.equal(cashFlowYieldForDate(curve, "2025-03-01"), 42);
  assert.equal(cashFlowYieldForDate(curve, "2025-08-01"), 48);
});

test("cashFlowAccrueWithCurve splits simple accrual across rate changes", () => {
  const curve = [
    { date: "2025-01-01", rate: 36.5 },
    { date: "2025-01-11", rate: 73.0 },
  ];
  // 10 days at 36.5% (= 10) + 10 days at 73.0% (= 20) on principal 1000
  const interest = cashFlowAccrueWithCurve(1000, "2025-01-01", "2025-01-21", curve);
  close(interest, 30);
});

test("accrueRolledDeposit locks each 3-month term rate and compounds at roll", () => {
  const curve = [
    { date: "2025-01-01", rate: 36.5 },
    // Rate jumps mid-term: first term still uses Jan 1 rate, second term picks up Apr 1 rate.
    { date: "2025-02-15", rate: 73.0 },
  ];
  const term1Days = cashFlowDiffDays("2025-01-01", "2025-04-01"); // 90 days
  const term2Days = cashFlowDiffDays("2025-04-01", "2025-05-01"); // 30 days
  const afterTerm1 = 1000 * (1 + 0.365 * term1Days / 365);
  const afterTerm2 = afterTerm1 * (1 + 0.73 * term2Days / 365);
  const expectedInterest = afterTerm2 - 1000;

  close(accrueRolledDeposit(1000, "2025-01-01", "2025-05-01", curve), expectedInterest);
});

test("accrueRolledDeposit returns 0 for invalid or empty inputs", () => {
  const curve = [{ date: "2025-01-01", rate: 40 }];
  assert.equal(accrueRolledDeposit(0, "2025-01-01", "2025-06-01", curve), 0);
  assert.equal(accrueRolledDeposit(-100, "2025-01-01", "2025-06-01", curve), 0);
  assert.equal(accrueRolledDeposit(1000, "2025-06-01", "2025-06-01", curve), 0);
  assert.equal(accrueRolledDeposit(1000, "2025-06-01", "2025-01-01", curve), 0);
  assert.equal(accrueRolledDeposit(1000, "2025-01-01", "2025-06-01", []), 0);
});
