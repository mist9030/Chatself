// Shared helpers for weekly Routine (class) slots — used by the Routine
// page itself and by ScheduleBar (to surface today's classes alongside
// CTs/assignments/reports in the same "upcoming" strip).
//
// A slot is either:
//   - recurring (default, and true for any slot saved before this field
//     existed — see routineIsRecurring): happens every week on `days`
//     (an array of 0=Sun..6=Sat), no end date.
//   - one-time: happens once, on the specific `date` (YYYY-MM-DD).

export function timeToMins(t) {
  if (!t) return 0;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function isoDate(d) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Existing routine docs were created before the `recurring` field existed —
// treat missing/undefined as recurring=true so no old data ever breaks.
export function routineIsRecurring(slot) {
  return slot.recurring !== false;
}

function dateDayIndex(dateStr) {
  if (!dateStr) return null;
  return new Date(`${dateStr}T00:00:00`).getDay();
}

// Does this slot occur on weekday `dayIdx` (0=Sun..6=Sat) — used to place
// it under the right tab in Day/Week view, regardless of recurring/one-time.
export function routineOccursOnDay(slot, dayIdx) {
  return routineIsRecurring(slot)
    ? !!slot.days?.includes(dayIdx)
    : dateDayIndex(slot.date) === dayIdx;
}

export function routineIsOngoing(slot, now = new Date()) {
  const s = timeToMins(slot.startTime), e = timeToMins(slot.endTime);
  const mins = now.getHours() * 60 + now.getMinutes();

  const occursOn = (dayIdx, dateForOneTime) =>
    routineIsRecurring(slot) ? routineOccursOnDay(slot, dayIdx) : slot.date === dateForOneTime;

  if (s === e) return false; // zero-duration slot, never "ongoing"

  if (s < e) {
    // normal same-day window
    return occursOn(now.getDay(), isoDate(now)) && s <= mins && mins < e;
  }

  // Overnight window — end time is earlier than start because it crosses
  // midnight (e.g. 11:33 PM → 12:04 AM). Ongoing in two cases:
  if (mins >= s) {
    // still "today" (the day it started), after start, before midnight
    return occursOn(now.getDay(), isoDate(now));
  }
  if (mins < e) {
    // already past midnight, before end — this is still YESTERDAY's occurrence
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return occursOn(yesterday.getDay(), isoDate(yesterday));
  }
  return false;
}

// Next real-world Date/time this slot starts. Mirrors lib/schedule.js's
// nextOccurrence() shape so ScheduleBar can sort routine classes and
// schedule items (CT/assignment/report) together in one list.
export function routineNextOccurrence(slot, now = new Date()) {
  const [h, m] = (slot.startTime || "23:59").split(":").map(Number);

  if (routineIsRecurring(slot)) {
    if (!slot.days || slot.days.length === 0) return null;
    let best = null;
    for (const dow of slot.days) {
      const d = new Date(now);
      d.setSeconds(0, 0);
      d.setHours(h, m, 0, 0);
      let diff = (dow - now.getDay() + 7) % 7;
      if (diff === 0 && d.getTime() < now.getTime()) diff = 7; // today but time already passed
      d.setDate(d.getDate() + diff);
      if (!best || d < best) best = d;
    }
    return best;
  }

  if (!slot.date) return null;
  const d = new Date(`${slot.date}T00:00:00`);
  d.setHours(h, m, 0, 0);
  return d;
}

// A recurring slot is always "upcoming" (it happens again next week);
// a one-time slot is only upcoming until its single date/time passes.
export function routineIsUpcoming(slot, now = new Date()) {
  if (routineIsRecurring(slot)) return true;
  const occ = routineNextOccurrence(slot, now);
  return occ ? occ.getTime() >= now.getTime() : false;
}

// Today's start/end Date for a slot that's currently ongoing (or about to
// start today) — used instead of routineNextOccurrence() so an ongoing
// class keeps showing (with its real, already-past start time) instead of
// jumping straight to next week's occurrence the instant it starts.
export function routineTodayStart(slot, now = new Date()) {
  const [h, m] = (slot.startTime || "00:00").split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d;
}

export function routineTodayEnd(slot, now = new Date()) {
  const [h, m] = (slot.endTime || "23:59").split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d;
}