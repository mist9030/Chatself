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