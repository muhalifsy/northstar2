// Effective single entry date for a series of cash-flow movements
// (pure; node --test tests/avg-date.test.js).
//
// Each movement is { date: "YYYY-MM-DD", amount: number } (USD equivalent;
// positive = deposit, negative = withdrawal).
//
// 1. Same-day movements net out first.
// 2. Withdrawals are eliminated against their nearest positive deposits:
//    - If positive deposits exist on both sides (tL < t < tR), the withdrawal
//      is split in inverse-distance proportion — (tR - t)/(tR - tL) from tL and
//      (t - tL)/(tR - tL) from tR — which is the exact limit of repeatedly
//      deducting half from the nearest deposit and placing the remaining half at
//      the symmetric date. If one side runs out, the remainder continues against
//      the next nearest deposits.
//    - If positives remain only on one side (e.g. withdrawal after the last
//      deposit), it drains the nearest remaining deposits on that side.
// 3. The remaining positive deposits reduce to their amount-weighted average
//    date, which is the exact limit of repeatedly pairing equal chunks from
//    earliest and latest dates at their midpoint.
//
// Returns ISO "YYYY-MM-DD", or null when no net positive principal remains.

import { accrueRolledDeposit } from "./interest.js";

const DAY_MS = 86400000;
const EPS = 1e-9;

function isoToDay(iso) {
  if (typeof iso !== "string") return null;
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? Math.round(ms / DAY_MS) : null;
}

function dayToIso(day) {
  return new Date(Math.round(day) * DAY_MS).toISOString().slice(0, 10);
}

export function weightedEntryDate(entries) {
  if (!Array.isArray(entries) || !entries.length) return null;

  const byDay = new Map();
  for (const item of entries) {
    if (!item) continue;
    const day = isoToDay(item.date);
    const amount = Number(item.amount);
    if (day === null || !Number.isFinite(amount) || amount === 0) continue;
    byDay.set(day, (byDay.get(day) || 0) + amount);
  }

  const positives = [];
  const withdrawals = [];
  for (const [day, amount] of byDay.entries()) {
    if (amount > EPS) positives.push({ day, amount });
    else if (amount < -EPS) withdrawals.push({ day, amount: -amount });
  }
  if (!positives.length) return null;

  positives.sort((a, b) => a.day - b.day);
  withdrawals.sort((a, b) => a.day - b.day);

  for (const withdrawal of withdrawals) {
    let remaining = withdrawal.amount;
    const t = withdrawal.day;

    while (remaining > EPS && positives.length) {
      let leftIdx = -1;
      let rightIdx = -1;
      for (let i = 0; i < positives.length; i += 1) {
        if (positives[i].day < t) {
          leftIdx = i;
        } else {
          rightIdx = i;
          break;
        }
      }

      if (leftIdx !== -1 && rightIdx !== -1) {
        const span = positives[rightIdx].day - positives[leftIdx].day;
        const leftRatio = (positives[rightIdx].day - t) / span;
        const rightRatio = (t - positives[leftIdx].day) / span;
        const wantLeft = remaining * leftRatio;
        const wantRight = remaining * rightRatio;
        const scale = Math.min(
          1,
          wantLeft > EPS ? positives[leftIdx].amount / wantLeft : 1,
          wantRight > EPS ? positives[rightIdx].amount / wantRight : 1,
        );
        const takeLeft = wantLeft * scale;
        const takeRight = wantRight * scale;
        const taken = takeLeft + takeRight;
        if (taken <= EPS) break;
        positives[leftIdx].amount -= takeLeft;
        positives[rightIdx].amount -= takeRight;
        remaining -= taken;
        if (positives[rightIdx].amount <= EPS) positives.splice(rightIdx, 1);
        if (positives[leftIdx].amount <= EPS) positives.splice(leftIdx, 1);
      } else {
        const idx = leftIdx !== -1 ? leftIdx : rightIdx;
        const take = Math.min(remaining, positives[idx].amount);
        positives[idx].amount -= take;
        remaining -= take;
        if (positives[idx].amount <= EPS) positives.splice(idx, 1);
      }
    }
  }

  if (!positives.length) return null;
  let totalAmount = 0;
  let weightedDaySum = 0;
  for (const p of positives) {
    totalAmount += p.amount;
    weightedDaySum += p.day * p.amount;
  }
  if (!(totalAmount > EPS)) return null;
  return dayToIso(Math.round(weightedDaySum / totalAmount));
}

export function formatIsoDdMmYyyy(iso) {
  if (typeof iso !== "string") return "-";
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "-";
}

// Value of putting the total invested principal into a rolled 3-month USD
// deposit (GS3M curve) on avgDate and holding it until endDate.
export function usdYieldValueFromAvgDate(principal, avgDate, endDate, usdCurvePoints) {
  if (!(principal > 0) || !avgDate || !endDate || !usdCurvePoints?.length) return null;
  const interest = accrueRolledDeposit(principal, avgDate, endDate, usdCurvePoints);
  return Math.round((principal + interest) * 100) / 100;
}
