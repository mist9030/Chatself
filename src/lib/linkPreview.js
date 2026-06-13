// linkPreview.js — robust preview with hardcoded extractors for major sites
const _inflight = new Map();

function getDomain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); }
  catch { return ""; }
}

// ── 1. Hardcoded extractors (only for truly unfetchable sites) ───────────────
function tryKnownSite(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname;
    const params = u.searchParams;

    // ── YouTube ──────────────────────────────────────────────────────────────
    if (host === "youtube.com" || host === "youtu.be" || host === "m.youtube.com") {
      let videoId = null;
      if (host === "youtu.be") {
        videoId = path.replace("/", "").split("?")[0];
      } else if (params.get("v")) {
        videoId = params.get("v");
      } else if (path.startsWith("/shorts/")) {
        videoId = path.split("/shorts/")[1].split("?")[0];
      } else if (path.startsWith("/embed/")) {
        videoId = path.split("/embed/")[1].split("?")[0];
      }
      if (videoId) {
        return {
          title:       "YouTube Video",
          description: "Watch on YouTube",
          image:       `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
          domain:      "youtube.com",
          failed:      false,
          _ytVideoId:  videoId,
        };
      }
      return { title: "YouTube", description: "", image: "https://www.youtube.com/img/desktop/yt_1200.png", domain: "youtube.com", failed: false };
    }

    // ── Facebook — let microlink handle it for real preview ──────────────────
    // (removed hardcoded fallback so real title/image can be fetched)

    // ── Instagram ────────────────────────────────────────────────────────────
    if (host === "instagram.com") {
      return {
        title:       "Instagram",
        description: "View on Instagram",
        image:       "https://www.instagram.com/static/images/ico/apple-touch-icon-180x180-precomposed.png/c06ffe27d717.png",
        domain:      "instagram.com",
        failed:      false,
      };
    }

    // ── Twitter / X ──────────────────────────────────────────────────────────
    if (host === "twitter.com" || host === "x.com" || host === "t.co") {
      return {
        title:       "Post on X (Twitter)",
        description: url,
        image:       "https://abs.twimg.com/responsive-web/client-web/icon-ios.77d25eba.png",
        domain:      host,
        failed:      false,
      };
    }

    // ── TikTok ───────────────────────────────────────────────────────────────
    if (host === "tiktok.com" || host === "vm.tiktok.com") {
      return {
        title:       "TikTok Video",
        description: "Watch on TikTok",
        image:       "https://sf16-website-login.neutral.ttwstatic.com/obj/tiktok_web_login_static/tiktok/webapp/main/webapp-desktop/8152caf0c8e8bc67ae0d.png",
        domain:      "tiktok.com",
        failed:      false,
      };
    }

    // ── WhatsApp ─────────────────────────────────────────────────────────────
    if (host === "whatsapp.com" || host === "wa.me") {
      return { title: "WhatsApp", description: "", image: "", domain: "whatsapp.com", failed: false };
    }

    // ── Reddit ───────────────────────────────────────────────────────────────
    if (host === "reddit.com" || host === "redd.it") {
      return {
        title:       "Reddit",
        description: "View on Reddit",
        image:       "https://www.redditstatic.com/desktop2x/img/favicon/apple-icon-180x180.png",
        domain:      "reddit.com",
        failed:      false,
      };
    }

    // ── LinkedIn ─────────────────────────────────────────────────────────────
    if (host === "linkedin.com") {
      return { title: "LinkedIn", description: "View on LinkedIn", image: "", domain: "linkedin.com", failed: false };
    }

    // ── GitHub ───────────────────────────────────────────────────────────────
    if (host === "github.com") {
      const parts = path.split("/").filter(Boolean);
      const title = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : "GitHub";
      return {
        title,
        description: "View on GitHub",
        image:       "https://github.githubassets.com/assets/apple-touch-icon-144x144-b882e354c005.png",
        domain:      "github.com",
        failed:      false,
      };
    }

    // ── Google Maps ──────────────────────────────────────────────────────────
    if (host === "maps.google.com" || host === "goo.gl" || host === "maps.app.goo.gl") {
      return { title: "Google Maps", description: "View on Google Maps", image: "", domain: "maps.google.com", failed: false };
    }

    // ── Spotify ──────────────────────────────────────────────────────────────
    if (host === "open.spotify.com") {
      const type = path.split("/")[1] || "";
      const title = type ? `Spotify ${type.charAt(0).toUpperCase() + type.slice(1)}` : "Spotify";
      return {
        title,
        description: "Listen on Spotify",
        image:       "https://open.spotifycdn.com/cdn/images/favicon32.b64ecc03.png",
        domain:      "open.spotify.com",
        failed:      false,
      };
    }

    // ── Google Drive / Docs ───────────────────────────────────────────────────
    if (host === "drive.google.com" || host === "docs.google.com") {
      return { title: "Google Drive", description: "Open in Google Drive", image: "", domain: host, failed: false };
    }

    return null;
  } catch {
    return null;
  }
}

// ── Facebook oEmbed — gets real title for public posts/reels/videos ──────────
async function tryFacebookOembed(url, timeoutMs = 8000) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host !== "facebook.com" && host !== "fb.com" && host !== "fb.watch" && host !== "m.facebook.com") return null;

    // Try microlink which handles Facebook well
    const result = await tryMicrolink(url, timeoutMs);
    if (result?.title && result.title !== "Facebook") return result;

    // Fallback: use noembed
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(
        `https://noembed.com/embed?url=${encodeURIComponent(url)}`,
        { signal: controller.signal }
      );
      clearTimeout(tid);
      if (!res.ok) return null;
      const json = await res.json().catch(() => null);
      if (!json?.title) return null;
      return {
        title:       json.title.trim().slice(0, 200),
        description: "View on Facebook",
        image:       json.thumbnail_url || "",
        domain:      "facebook.com",
        failed:      false,
      };
    } catch {
      clearTimeout(tid);
      return null;
    }
  } catch {
    return null;
  }
}

// ── 2. microlink.io API ───────────────────────────────────────────────────────
async function tryMicrolink(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const apiUrl = `https://api.microlink.io/?url=${encodeURIComponent(url)}&screenshot=false`;
    const res = await fetch(apiUrl, { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || json.status !== "success") return null;
    const { title, description, image } = json.data || {};
    if (!title) return null;
    return {
      title:       title.trim().slice(0, 200),
      description: (description || "").trim().slice(0, 300),
      image:       image?.url || "",
      domain:      getDomain(url),
      failed:      false,
    };
  } catch {
    clearTimeout(tid);
    return null;
  }
}

// ── 3. CORS proxy HTML parse ──────────────────────────────────────────────────
async function tryHtmlProxy(proxyUrl, originalUrl, timeoutMs = 7000) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(proxyUrl, { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) return null;
    const html = await res.text();
    if (!html || html.length < 100) return null;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const meta = (prop) =>
      doc.querySelector(`meta[property="${prop}"]`)?.content ||
      doc.querySelector(`meta[name="${prop}"]`)?.content || "";
    const title =
      meta("og:title") || meta("twitter:title") ||
      doc.querySelector("title")?.textContent?.trim() || "";
    if (!title) return null;
    return {
      title:       title.trim().slice(0, 200),
      description: (meta("og:description") || meta("twitter:description") || meta("description")).trim().slice(0, 300),
      image:       meta("og:image") || meta("twitter:image") || "",
      domain:      getDomain(originalUrl),
      failed:      false,
    };
  } catch {
    clearTimeout(tid);
    return null;
  }
}

// ── 4. Jina Reader API ────────────────────────────────────────────────────────
async function tryJina(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://r.jina.ai/${url}`, {
      signal: controller.signal,
      headers: { "Accept": "application/json", "X-Return-Format": "json" },
    });
    clearTimeout(tid);
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json) return null;
    const title = json.title || json.data?.title || "";
    if (!title) return null;
    return {
      title:       title.trim().slice(0, 200),
      description: (json.description || json.data?.description || "").trim().slice(0, 300),
      image:       json.images?.[0] || json.data?.og?.image || "",
      domain:      getDomain(url),
      failed:      false,
    };
  } catch {
    clearTimeout(tid);
    return null;
  }
}

// ── YouTube oEmbed title fetch ────────────────────────────────────────────────
export async function getYouTubeTitle(videoId) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json?.title || null;
  } catch {
    return null;
  }
}

// ── Main export ───────────────────────────────────────────────────────────────
export async function getLinkPreview(url) {
  if (_inflight.has(url)) return _inflight.get(url);

  const domain = getDomain(url);
  const isFacebook = domain === "facebook.com" || domain === "fb.com" || domain === "fb.watch" || domain === "m.facebook.com";

  const promise = (async () => {
    try {
      // Step 1: Known site? (Facebook skipped intentionally)
      const known = tryKnownSite(url);
      if (known) return known;

      // Step 2: Facebook — special handling
      if (isFacebook) {
        const encoded = encodeURIComponent(url);
        const safeAttempt = (p) => p.then(r => {
          if (r?.title && r.title !== "Facebook" && r.title !== "facebook.com") return r;
          return Promise.reject(new Error("no result"));
        });
        let result = null;
        try {
          result = await Promise.any([
            safeAttempt(tryMicrolink(url, 9000)),
            safeAttempt(tryHtmlProxy(`https://corsproxy.io/?url=${encoded}`, url, 7000)),
            safeAttempt(tryHtmlProxy(`https://api.allorigins.win/raw?url=${encoded}`, url, 7000)),
          ]);
        } catch { result = null; }
        // If we got a real title, return it; otherwise show generic Facebook card
        if (result?.title) return result;
        return {
          title:       "Facebook",
          description: "View on Facebook",
          image:       "https://static.xx.fbcdn.net/rsrc.php/yD/r/d4ZIVX-5C-z.ico",
          domain:      "facebook.com",
          failed:      false,
        };
      }

      // Step 3: Unknown site — try all async strategies in parallel
      const encoded = encodeURIComponent(url);
      const safeAttempt = (p) => p.then(r => {
        if (r?.title) return r;
        return Promise.reject(new Error("no result"));
      });

      let result = null;
      try {
        result = await Promise.any([
          safeAttempt(tryMicrolink(url, 9000)),
          safeAttempt(tryHtmlProxy(`https://corsproxy.io/?url=${encoded}`, url, 7000)),
          safeAttempt(tryHtmlProxy(`https://api.allorigins.win/raw?url=${encoded}`, url, 7000)),
          safeAttempt(tryJina(url, 9000)),
        ]);
      } catch {
        result = null;
      }

      return result ?? { title: domain || url, description: "", image: "", domain, failed: true };
    } catch {
      return { title: domain || url, description: "", image: "", domain, failed: true };
    } finally {
      _inflight.delete(url);
    }
  })();

  _inflight.set(url, promise);
  return promise;
}