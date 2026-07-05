import { collection, addDoc, doc, updateDoc, serverTimestamp, query, where, getDocs } from "firebase/firestore";
import { db } from "../firebase";
import { registerPush } from "./push";

// Races a promise against a timeout so a browser API that never
// resolves (e.g. `navigator.serviceWorker.ready` when no service worker is
// registered — true on the Vite dev server, since VitePWA's devOptions
// aren't enabled) can't hang the whole reminder-creation flow forever.
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), ms)),
  ]);
}

// ── Notification permission ─────────────────────────────────────────────────
export async function requestNotifPerm(uid = null) {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") {
    if (uid) registerPush(uid).catch(() => {}); // keep token fresh, best-effort
    return true;
  }
  if (Notification.permission === "default") {
    try {
      const p = await withTimeout(Notification.requestPermission(), 15000);
      if (p === "granted" && uid) registerPush(uid).catch(() => {});
      return p === "granted";
    } catch {
      return false; // prompt never resolved in time — don't block reminder creation on it
    }
  }
  return false;
}

// ── Ask the service worker to fire a notification at the right time.
// Best-effort only: browsers can kill an idle SW, so this is NOT a guaranteed
// alarm when the app/tab is fully closed — but it works reliably while the
// app is open or backgrounded, and often works for short-to-medium delays
// even when closed on Android/Chrome.
export async function scheduleSwAlarm({ id, text, dueAt, url }) {
  if (!("serviceWorker" in navigator)) return;
  try {
    // 3s timeout: on the Vite dev server (no devOptions.enabled) no SW ever
    // activates, so `.ready` would otherwise hang forever. In production
    // (built + deployed) the SW is normally ready almost instantly.
    const reg = await withTimeout(navigator.serviceWorker.ready, 3000);
    reg.active?.postMessage({ type: "SCHEDULE_REMINDER", id, text, dueAt, url });
  } catch { /* no-op — SW not available/ready in this environment, or timed out */ }
}

// ── Create a reminder, optionally linked to a topic + resource ─────────────
export async function createReminder(uid, {
  text, dueAt,
  topicId = null, topicName = null, topicEmoji = null, topicBg = null,
  resourceId = null, resourceCaption = null, resourceType = null,
  scrollId = null,     // DOM anchor to scroll to when opened, if different from resourceId
                        // (e.g. a single file inside a gallery group has no anchor of its own —
                        // resourceId stays the file's real id for matching, scrollId points at the group)
  classLabel = null,   // carried over from the resource's class label, if any — powers Study Progress → By Class
}) {
  const ref = await addDoc(collection(db, "users", uid, "reminders"), {
    text, dueAt,
    status: "pending",     // pending | done | missed
    notified: false,
    pushSent: false,       // set true by the Cloud Function once a real push has gone out
    topicId, topicName, topicEmoji, topicBg,
    resourceId, resourceCaption, resourceType,
    scrollId: scrollId || resourceId,
    classLabel,
    createdAt: serverTimestamp(),
  });

  await requestNotifPerm(uid);

  const anchor = scrollId || resourceId;
  const url = topicId
    ? `/topic/${topicId}/${encodeURIComponent(topicName||"Topic")}/${encodeURIComponent(topicEmoji||"📚")}/${encodeURIComponent(topicBg||"#E1F5EE")}${anchor ? `?scroll=${anchor}` : ""}`
    : "/reminders";
  await scheduleSwAlarm({ id: ref.id, text, dueAt, url });

  return ref.id;
}

export function markReminderDone(uid, id) {
  return updateDoc(doc(db, "users", uid, "reminders", id), { status: "done" });
}

export function markReminderPending(uid, id) {
  return updateDoc(doc(db, "users", uid, "reminders", id), { status: "pending", notified: false, pushSent: false });
}

export async function snoozeReminder(uid, reminder, minutes = 30) {
  const newDue = new Date(Date.now() + minutes * 60000).toISOString();
  await updateDoc(doc(db, "users", uid, "reminders", reminder.id), {
    dueAt: newDue, notified: false, status: "pending", pushSent: false,
  });
  const anchor = reminder.scrollId || reminder.resourceId;
  const url = reminder.topicId
    ? `/topic/${reminder.topicId}/${encodeURIComponent(reminder.topicName||"Topic")}/${encodeURIComponent(reminder.topicEmoji||"📚")}/${encodeURIComponent(reminder.topicBg||"#E1F5EE")}${anchor ? `?scroll=${anchor}` : ""}`
    : "/reminders";
  await scheduleSwAlarm({ id: reminder.id, text: reminder.text, dueAt: newDue, url });
}

// Change the text/time on an EXISTING reminder in place (rather than creating
// a duplicate) — used by the "Reschedule reminder" menu action.
export async function rescheduleReminder(uid, reminder, { text, dueAt }) {
  await updateDoc(doc(db, "users", uid, "reminders", reminder.id), {
    text, dueAt, status: "pending", notified: false, pushSent: false,
  });
  const anchor = reminder.scrollId || reminder.resourceId;
  const url = reminder.topicId
    ? `/topic/${reminder.topicId}/${encodeURIComponent(reminder.topicName||"Topic")}/${encodeURIComponent(reminder.topicEmoji||"📚")}/${encodeURIComponent(reminder.topicBg||"#E1F5EE")}${anchor ? `?scroll=${anchor}` : ""}`
    : "/reminders";
  await scheduleSwAlarm({ id: reminder.id, text, dueAt, url });
}

export function markReminderNotified(uid, id) {
  return updateDoc(doc(db, "users", uid, "reminders", id), { notified: true });
}

export function deleteReminderLink(reminder) {
  if (!reminder.topicId) return "/reminders";
  const anchor = reminder.scrollId || reminder.resourceId;
  return `/topic/${reminder.topicId}/${encodeURIComponent(reminder.topicName||"Topic")}/${encodeURIComponent(reminder.topicEmoji||"📚")}/${encodeURIComponent(reminder.topicBg||"#E1F5EE")}${anchor ? `?scroll=${anchor}` : ""}`;
}

// When a resource with a linked reminder gets moved to another topic, the
// resource gets a brand new document id there (move = copy + delete) — so
// any reminder pointing at the old id/topic would otherwise dangle. Call
// this right after the move to keep the link valid.
export async function relinkReminder(uid, { oldResourceId, newResourceId, newTopicId, newTopicName, newTopicEmoji, newTopicBg }) {
  if (!oldResourceId) return;
  const snap = await getDocs(query(collection(db, "users", uid, "reminders"), where("resourceId", "==", oldResourceId)));
  await Promise.all(snap.docs.map(d => {
    const data = d.data();
    return updateDoc(d.ref, {
      resourceId: newResourceId,
      // Only follow scrollId along if it was pointing at the same id (i.e. a standalone
      // resource, not a group reminder whose scrollId is a separate groupId).
      scrollId: data.scrollId === oldResourceId ? newResourceId : (data.scrollId || newResourceId),
      topicId: newTopicId, topicName: newTopicName, topicEmoji: newTopicEmoji, topicBg: newTopicBg,
    });
  }));
}

// ── Alarm sound — short repeating beep using Web Audio, no asset files needed ─
let _alarmCtx = null;
let _alarmTimer = null;

export function playAlarm() {
  stopAlarm();
  try {
    _alarmCtx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      if (!_alarmCtx) return;
      const osc = _alarmCtx.createOscillator();
      const gain = _alarmCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, _alarmCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.22, _alarmCtx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, _alarmCtx.currentTime + 0.35);
      osc.connect(gain).connect(_alarmCtx.destination);
      osc.start();
      osc.stop(_alarmCtx.currentTime + 0.4);
    };
    beep();
    _alarmTimer = setInterval(beep, 700);
    // Auto-stop after 20s so it never rings forever if the user is away
    setTimeout(stopAlarm, 20000);
  } catch { /* no-op — audio not available */ }
}

export function stopAlarm() {
  if (_alarmTimer) { clearInterval(_alarmTimer); _alarmTimer = null; }
  if (_alarmCtx) { try { _alarmCtx.close(); } catch {} _alarmCtx = null; }
}