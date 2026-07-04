import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../firebase";

// ── App's own default Cloudinary (free tier — shared across all users) ─────
const DEFAULT_CLOUD_NAME    = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME    || "di0hvyxcl";
const DEFAULT_UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || "chatself_uploads";

// 1x1 transparent PNG — used only to validate a user's cloud name + preset
const TEST_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

let _cache = {}; // uid -> { cloudName, uploadPreset, isCustom }

/**
 * Returns the Cloudinary config to use for this user.
 * If the user has connected their own Cloudinary account (settings/storage),
 * that is used. Otherwise falls back to the app's shared default account.
 */
export async function getStorageConfig(uid, { force = false } = {}) {
  if (!uid) return { cloudName: DEFAULT_CLOUD_NAME, uploadPreset: DEFAULT_UPLOAD_PRESET, isCustom: false };
  if (!force && _cache[uid]) return _cache[uid];

  try {
    const snap = await getDoc(doc(db, "users", uid, "settings", "storage"));
    const d = snap.exists() ? snap.data() : {};
    const cfg = (d.enabled && d.cloudName && d.uploadPreset)
      ? { cloudName: d.cloudName.trim(), uploadPreset: d.uploadPreset.trim(), isCustom: true }
      : { cloudName: DEFAULT_CLOUD_NAME, uploadPreset: DEFAULT_UPLOAD_PRESET, isCustom: false };
    _cache[uid] = cfg;
    return cfg;
  } catch {
    return { cloudName: DEFAULT_CLOUD_NAME, uploadPreset: DEFAULT_UPLOAD_PRESET, isCustom: false };
  }
}

export function clearStorageConfigCache(uid) {
  if (uid) delete _cache[uid];
  else _cache = {};
}

export async function saveStorageConfig(uid, { cloudName, uploadPreset, enabled }) {
  await setDoc(doc(db, "users", uid, "settings", "storage"), {
    cloudName: (cloudName || "").trim(),
    uploadPreset: (uploadPreset || "").trim(),
    enabled: !!enabled,
    updatedAt: Date.now(),
  }, { merge: true });
  clearStorageConfigCache(uid);
}

export async function getRawStorageDoc(uid) {
  const snap = await getDoc(doc(db, "users", uid, "settings", "storage"));
  return snap.exists() ? snap.data() : null;
}

/**
 * Tries a real (tiny) unsigned upload against the given cloud name + preset.
 * Throws a friendly error message on failure. Used to validate the user's
 * input before saving, so non-technical users get instant, clear feedback.
 */
export async function testCloudinaryConfig(cloudName, uploadPreset) {
  const name = (cloudName || "").trim();
  const preset = (uploadPreset || "").trim();
  if (!name || !preset) throw new Error("Cloud name and upload preset are both required");

  const blob = await (await fetch(`data:image/png;base64,${TEST_PNG_BASE64}`)).blob();
  const fd = new FormData();
  fd.append("file", blob, "chatself-test.png");
  fd.append("upload_preset", preset);

  let res;
  try {
    res = await fetch(`https://api.cloudinary.com/v1_1/${name}/image/upload`, { method: "POST", body: fd });
  } catch {
    throw new Error("Network error — check your internet connection");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || `HTTP ${res.status}`;
    if (/cloud name|cloud_name|not found/i.test(msg)) throw new Error("Cloud name not found — double-check it on your Cloudinary Dashboard");
    if (/preset/i.test(msg)) throw new Error("Upload preset not found or not set to Unsigned — check Settings → Upload");
    throw new Error(msg);
  }
  return data;
}
