export function cashFlowDiffDays(left, right) {
  return Math.max(0, Math.round((new Date(`${right}T12:00:00`) - new Date(`${left}T12:00:00`)) / 86400000));
}


export function cashFlowYieldForDate(points, date) {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  let found = sorted[0]?.rate || 0;
  for (const point of sorted) {
    if (point.date <= date) found = point.rate;
    else break;
  }
  return found;
}


export function cashFlowAccrueWithCurve(principal, startDate, endDate, curvePoints) {
  if (!curvePoints?.length) return 0;
  let interest = 0;
  const boundaries = new Set([startDate, endDate]);
  for (const point of curvePoints) if (point.date >= startDate && point.date <= endDate) boundaries.add(point.date);
  const dates = [...boundaries].sort();
  for (let index = 0; index < dates.length - 1; index += 1) {
    const date = dates[index];
    const next = dates[index + 1];
    const days = cashFlowDiffDays(date, next);
    const rate = cashFlowYieldForDate(curvePoints, date);
    interest += principal * (rate / 100) * days / 365;
  }
  return interest;
}


// "Had it stayed in a term deposit": a deposit opened on startDate and rolled
// every DEPOSIT_ROLL_MONTHS. Each term locks the (net) rate of its opening day
// — like a real vadeli hesap, whose rate and stopaj are fixed at opening — and
// its interest is added to the principal at the roll. Returns interest only.
const DEPOSIT_ROLL_MONTHS = 3;


export function accrueRolledDeposit(principal, startDate, endDate, curvePoints) {
  if (!curvePoints?.length || !(principal > 0) || !startDate || !endDate || endDate <= startDate) return 0;
  let balance = principal;
  let termStart = startDate;
  for (let term = 1; termStart < endDate; term += 1) {
    const rollDate = addIsoMonths(startDate, term * DEPOSIT_ROLL_MONTHS);
    const termEnd = rollDate < endDate ? rollDate : endDate;
    balance += balance * (cashFlowYieldForDate(curvePoints, termStart) / 100) * cashFlowDiffDays(termStart, termEnd) / 365;
    termStart = termEnd;
  }
  return balance - principal;
}


// Calendar month shift, clamped to month end (Nov 30 + 3 months = Feb 28/29).
export function addIsoMonths(date, months) {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}
