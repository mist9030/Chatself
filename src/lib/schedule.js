import { collection, addDoc, updateDoc, deleteDoc, doc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";

export const SCHEDULE_TYPES = {
  ct:         { label: "Class Test",  short: "CT",         icon: "📝", color: "#EF5350", bg: "#FDEAEA" },
  assignment: { label: "Assignment",  short: "Assignment", icon: "📄", color: "#FB8C00", bg: "#FFF3E0" },
  report:     { label: "Report",      short: "Report",     icon: "📊", color: "#8E24AA", bg: "#F3E5F5" },
  class:      { label: "Class",       short: "Class",      icon: "🏫", color: "#1E88E5", bg: "#E3F2FD" },
};
export const DAY_NAMES = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

// ── Compute the next real-world Date this item falls on ────────────────────
export function nextOccurrence(item, now = new Date()) {
  // No time set → treat as "valid all day" (23:59), not midnight — otherwise
  // a recurring item with no time would look "already passed" by any check
  // made after 00:00 and incorrectly skip straight to next week, even on
  // the very day it's scheduled.
  const [h, m] = (item.time || "23:59").split(":").map(Number);

  if (item.recurring && item.dayOfWeek != null) {
    const d = new Date(now);
    d.setSeconds(0, 0);
    d.setHours(h, m, 0, 0);
    let diff = (item.dayOfWeek - now.getDay() + 7) % 7;
    if (diff === 0 && d.getTime() < now.getTime()) diff = 7; // today but time already passed
    d.setDate(d.getDate() + diff);
    return d;
  }
  if (!item.date) return null;
  const d = new Date(`${item.date}T00:00:00`);
  d.setHours(h, m, 0, 0);
  return d;
}

export function isUpcoming(item, now = new Date()) {
  if (item.recurring) return true;
  const occ = nextOccurrence(item, now);
  return occ ? occ.getTime() >= now.getTime() : false;
}

function timeToMins(t) {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

// Only a "class"-type schedule entry (added via the stats-bar's own quick-add,
// as opposed to a Routine slot) can have a duration — CT/assignment/report are
// point-in-time deadlines, not spans. Mirrors lib/routine.js's routineIsOngoing,
// including the overnight (end time past midnight) case.
export function isOngoing(item, now = new Date()) {
  if (item.type !== "class" || !item.time || !item.endTime) return false;
  const s = timeToMins(item.time), e = timeToMins(item.endTime);
  if (s == null || e == null || s === e) return false;
  const mins = now.getHours() * 60 + now.getMinutes();

  const isoDate = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const occursOn = (dayIdx, dateStr) =>
    (item.recurring && item.dayOfWeek != null) ? item.dayOfWeek === dayIdx : item.date === dateStr;

  if (s < e) return occursOn(now.getDay(), isoDate(now)) && s <= mins && mins < e;

  // Overnight window
  if (mins >= s) return occursOn(now.getDay(), isoDate(now));
  if (mins < e) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return occursOn(yesterday.getDay(), isoDate(yesterday));
  }
  return false;
}

export function todayOccurrenceStart(item, now = new Date()) {
  const [h, m] = (item.time || "00:00").split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d;
}

// Format an already-computed occurrence Date into "Today, 3:00 PM" /
// "Tomorrow" / "Mon" / "Jul 15" style text. Split out from formatWhen()
// so callers with their own occurrence logic (e.g. ScheduleBar merging in
// routine classes) can reuse the exact same date labels without needing
// an item shaped like a `schedule` collection doc.
export function formatOccurrence(occ, now = new Date(), timeStr = "") {
  if (!occ) return "";
  const startOf = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const diffDays = Math.round((startOf(occ) - startOf(now)) / 86400000);
  let dayStr;
  if (diffDays === 0) dayStr = "Today";
  else if (diffDays === 1) dayStr = "Tomorrow";
  else if (diffDays > 1 && diffDays < 7) dayStr = occ.toLocaleDateString("en", { weekday: "short" });
  else dayStr = occ.toLocaleDateString("en", { month: "short", day: "numeric" });
  return timeStr ? `${dayStr}, ${timeStr}` : dayStr;
}

export function formatWhen(item, now = new Date()) {
  const occ = nextOccurrence(item, now);
  if (!occ) return "";
  const timeStr = item.time
    ? occ.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })
    : "";
  return formatOccurrence(occ, now, timeStr);
}

export function isSoon(item, now = new Date(), hoursThreshold = 24) {
  const occ = nextOccurrence(item, now);
  if (!occ) return false;
  return (occ.getTime() - now.getTime()) <= hoursThreshold * 3600000;
}

export function createScheduleItem(uid, data) {
  return addDoc(collection(db, "users", uid, "schedule"), { ...data, createdAt: serverTimestamp() });
}
export function updateScheduleItem(uid, id, data) {
  return updateDoc(doc(db, "users", uid, "schedule", id), data);
}
export function deleteScheduleItem(uid, id) {
  return deleteDoc(doc(db, "users", uid, "schedule", id));
}