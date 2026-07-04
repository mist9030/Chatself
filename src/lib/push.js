import { getMessaging, getToken, onMessage, isSupported } from "firebase/messaging";
import { doc, setDoc, deleteDoc } from "firebase/firestore";
import { app, db } from "../firebase";

let _messaging = null;
async function getMsg() {
  if (_messaging) return _messaging;
  if (!(await isSupported().catch(() => false))) return null;
  try { _messaging = getMessaging(app); return _messaging; } catch { return null; }
}

/**
 * Requests notification permission (if not already granted) and registers
 * this device for real push notifications — these work even if the app is
 * fully closed, unlike the in-app alarm which needs the tab open.
 * Safe to call multiple times; no-ops if already registered or unsupported.
 */
let _lastToken = null;
export function getLastToken() { return _lastToken; }

export async function registerPush(uid) {
  if (!uid || !("Notification" in window)) return false;
  if (Notification.permission === "default") {
    const p = await Notification.requestPermission();
    if (p !== "granted") return false;
  }
  if (Notification.permission !== "granted") return false;

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) return false; // not configured yet — see functions/README.md

  const messaging = await getMsg();
  if (!messaging) return false;

  try {
    const reg = await navigator.serviceWorker.ready;
    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: reg });
    if (!token) return false;
    await setDoc(doc(db, "users", uid, "fcmTokens", token), {
      createdAt: Date.now(),
      ua: navigator.userAgent.slice(0, 200),
    });
    _lastToken = token;
    // Foreground messages: the app is open and focused — ReminderEngine's
    // own polling + Web Audio alarm already handles this case, so we just
    // no-op here to avoid a duplicate notification.
    onMessage(messaging, () => {});
    return true;
  } catch (e) {
    console.warn("Push registration failed:", e);
    return false;
  }
}

export async function unregisterPush(uid, token) {
  if (!uid || !token) return;
  try { await deleteDoc(doc(db, "users", uid, "fcmTokens", token)); } catch {}
}
