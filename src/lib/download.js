/**
 * downloadFile — works for Cloudinary images, videos, PDFs, and raw files.
 * Strategy:
 *   1. Images  → fetch as blob (bypasses CORS "download" block) → blob URL anchor
 *   2. Videos  → Cloudinary fl_attachment transform → anchor click
 *   3. PDFs    → Cloudinary fl_attachment transform → anchor click
 *   4. Raw     → fl_attachment → anchor click
 *   Fallback   → window.open in new tab (worst case, always works)
 */
export async function downloadFile(url, fileName) {
  if (!url) return;

  const name = fileName || deriveFileName(url);

  const isCloudinary = url.includes("cloudinary.com");
  const isImage      = url.includes("/image/upload/");
  const isVideo      = url.includes("/video/upload/");
  const isRaw        = url.includes("/raw/upload/");

  try {
    if (isImage) {
      // Fetch blob directly — avoids browser "view in tab" behaviour
      const res = await fetch(url, { mode: "cors" });
      if (!res.ok) throw new Error("fetch failed");
      const blob = await res.blob();
      triggerAnchor(URL.createObjectURL(blob), name, true);
      return;
    }

    if (isVideo && isCloudinary) {
      // Inject fl_attachment so Cloudinary sends Content-Disposition: attachment
      const dlUrl = url.replace("/video/upload/", "/video/upload/fl_attachment/");
      triggerAnchor(dlUrl, name, false);
      return;
    }

    if (isRaw && isCloudinary) {
      const dlUrl = url.replace("/raw/upload/", "/raw/upload/fl_attachment/");
      triggerAnchor(dlUrl, name, false);
      return;
    }

    // Generic: try fetch → blob first (works for same-origin or CORS-enabled)
    try {
      const res = await fetch(url, { mode: "cors" });
      if (!res.ok) throw new Error("cors fetch failed");
      const blob = await res.blob();
      triggerAnchor(URL.createObjectURL(blob), name, true);
    } catch {
      // Last resort — open in new tab, browser may download depending on type
      window.open(url, "_blank", "noopener,noreferrer");
    }
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function triggerAnchor(href, name, isBlobUrl) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  if (!isBlobUrl) a.target = "_blank";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (isBlobUrl) setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

function deriveFileName(url) {
  try {
    const path = new URL(url).pathname;
    const last = path.split("/").pop();
    return last && last.includes(".") ? decodeURIComponent(last) : "download";
  } catch { return "download"; }
}

export async function copyImageToClipboard(url) {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url + (url.includes("?") ? "&" : "?") + "cb=" + Date.now();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img, 0, 0);
    const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("toBlob failed");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    await navigator.clipboard.writeText(url).catch(() => {});
    return false;
  }
}