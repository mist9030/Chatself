// ── Client-side document text extraction ────────────────────────────────────
// Loads parser libraries from CDN on demand (same pattern for both) so we
// don't bloat the main bundle with pdf.js/mammoth for users who never
// attach a document. Results are cached by URL so re-asking the AI about
// the same topic doesn't re-download/re-parse every message.

if (!window.__csTextExtractCache) window.__csTextExtractCache = {};
const cache = window.__csTextExtractCache;

async function loadScript(src, globalName) {
  if (window[globalName]) return;
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

// ── PDF — extract text from the first few pages via PDF.js ─────────────────
export async function extractPdfText(url) {
  if (cache[url] !== undefined) return cache[url];
  try {
    await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", "pdfjsLib");
    const pdfjsLib = window.pdfjsLib;
    if (!pdfjsLib) throw new Error("pdfjs not loaded");
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    const bytes = await fetch(url).then(r => r.arrayBuffer());
    const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    const maxPages = Math.min(pdf.numPages, 3); // free-tier token budget
    let fullText = "";
    for (let i = 1; i <= maxPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      fullText += `[Page ${i}]\n${content.items.map(it => it.str).join(" ")}\n\n`;
    }
    const result = fullText.trim().slice(0, 2500);
    cache[url] = result || null;
    return cache[url];
  } catch (e) {
    console.warn("PDF extract failed:", e);
    cache[url] = null;
    return null;
  }
}

// ── Generic file — .docx via Mammoth, .txt raw. .doc/.zip have no practical
// client-side reader, so they fall back to filename-only elsewhere. ────────
export async function extractFileText(url, fileName = "") {
  if (cache[url] !== undefined) return cache[url];
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  try {
    if (ext === "txt") {
      const text = await fetch(url).then(r => r.text());
      cache[url] = text.trim().slice(0, 2500) || null;
      return cache[url];
    }
    if (ext === "docx") {
      await loadScript("https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.11.0/mammoth.browser.min.js", "mammoth");
      if (!window.mammoth) throw new Error("mammoth not loaded");
      const buf = await fetch(url).then(r => r.arrayBuffer());
      const { value } = await window.mammoth.extractRawText({ arrayBuffer: buf });
      cache[url] = (value || "").trim().slice(0, 2500) || null;
      return cache[url];
    }
    cache[url] = null; // .doc / .zip / unknown
    return null;
  } catch (e) {
    console.warn("File extract failed:", e);
    cache[url] = null;
    return null;
  }
}