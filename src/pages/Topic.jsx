import { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, onSnapshot, query, orderBy,
  serverTimestamp, doc, updateDoc, increment, deleteDoc
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getLinkPreview } from "../lib/linkPreview";
import { showToast } from "../lib/toast";
import { downloadFile, copyImageToClipboard } from "../lib/download";

const CLOUD_NAME = "di0hvyxcl";
const UPLOAD_PRESET = "chatself_uploads";

function timeStr(ts) {
  if (!ts) return "";
  return ts.toDate().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
}

async function compressImage(file, maxWidthPx = 1920, qualityVal = 0.82) {
  if (!file.type.startsWith("image/")) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxWidthPx) { height = Math.round(height * maxWidthPx / width); width = maxWidthPx; }
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      canvas.toBlob(blob => resolve(new File([blob], file.name, { type: "image/jpeg" })), "image/jpeg", qualityVal);
    };
    img.src = url;
  });
}

// FIX: Google Drive files often have empty type — resolve from extension
function resolveFileType(file) {
  if (file.type && file.type !== "") return file.type;
  const ext = (file.name || "").split(".").pop().toLowerCase();
  const map = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif",
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    txt: "text/plain", zip: "application/zip",
    mp4: "video/mp4", mov: "video/quicktime",
  };
  return map[ext] || "application/octet-stream";
}

// Re-read bytes into a fresh Blob — fixes Google Drive "Failed to fetch"
// (Drive file handles become invalid after the picker closes)
async function fixFile(file) {
  const resolved = resolveFileType(file);
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], file.name, { type: resolved });
  } catch {
    // fallback: just retype
    return new File([file], file.name, { type: resolved });
  }
}

// ─── Multi-select action bar ──────────────────────────────────────────────────
function SelectionBar({ selected, onCopy, onDelete, onShare, onClear }) {
  return (
    <div style={{
      position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 200,
      background: "var(--header-bg)",
      borderTop: "1px solid var(--border)",
      padding: "12px 16px",
      paddingBottom: "max(12px, env(safe-area-inset-bottom))",
      display: "flex", alignItems: "center", gap: 10,
      boxShadow: "0 -4px 24px rgba(0,0,0,0.10)",
      animation: "slideUp 0.18s ease",
    }}>
      <button onClick={onClear} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text3)", fontSize: 20, padding: "4px 6px", flexShrink: 0 }}>✕</button>
      <span style={{ flex: 1, fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{selected} selected</span>
      <button onClick={onCopy} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, background: "none", border: "none", cursor: "pointer", color: "var(--text2)", fontSize: 11, padding: "4px 10px" }}>
        <span style={{ fontSize: 20 }}>📋</span>Copy
      </button>
      <button onClick={onShare} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, background: "none", border: "none", cursor: "pointer", color: "var(--text2)", fontSize: 11, padding: "4px 10px" }}>
        <span style={{ fontSize: 20 }}>📤</span>Share
      </button>
      <button onClick={onDelete} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, background: "none", border: "none", cursor: "pointer", color: "var(--red)", fontSize: 11, padding: "4px 10px" }}>
        <span style={{ fontSize: 20 }}>🗑️</span>Delete
      </button>
    </div>
  );
}

// ─── Multi-image preview strip (WhatsApp style) ───────────────────────────────
function MultiPreview({ files, quality, onQualityChange, onRemove, onSend, onCancel }) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [caption, setCaption] = useState("");

  const cur = files[currentIdx];
  const isImg = cur?.type.startsWith("image/");

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()} style={{ paddingBottom: "env(safe-area-inset-bottom, 16px)", maxHeight: "90dvh", display: "flex", flexDirection: "column" }}>
        <div className="modal-handle" />
        <div className="modal-title" style={{ marginBottom: 10 }}>
          Send {files.length} file{files.length > 1 ? "s" : ""}
        </div>

        {/* Main preview */}
        <div style={{ borderRadius: "var(--radius)", overflow: "hidden", marginBottom: 10, background: "var(--bg2)", border: "1px solid var(--border)", flexShrink: 0 }}>
          {isImg ? (
            <img src={URL.createObjectURL(cur)} alt="preview"
              style={{ width: "100%", maxHeight: 220, objectFit: "contain", display: "block" }} />
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px" }}>
              <div style={{ width: 44, height: 44, borderRadius: 12, background: cur?.type === "application/pdf" ? "#FFF0EF" : "var(--bg3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>
                {cur?.type === "application/pdf" ? "📕" : "📄"}
              </div>
              <div>
                <p style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>{cur?.name}</p>
                <p style={{ fontSize: 11, color: "var(--text3)" }}>{cur ? (cur.size / 1024 / 1024).toFixed(2) + " MB" : ""}</p>
              </div>
            </div>
          )}
        </div>

        {/* Thumbnail strip (WhatsApp style) */}
        {files.length > 1 && (
          <div style={{ display: "flex", gap: 6, overflowX: "auto", marginBottom: 10, paddingBottom: 2, flexShrink: 0 }}>
            {files.map((f, i) => (
              <div key={i} onClick={() => setCurrentIdx(i)} style={{
                position: "relative", flexShrink: 0, width: 52, height: 52,
                borderRadius: 10, overflow: "hidden",
                border: `2px solid ${currentIdx === i ? "var(--green)" : "var(--border)"}`,
                cursor: "pointer",
              }}>
                {f.type.startsWith("image/")
                  ? <img src={URL.createObjectURL(f)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  : <div style={{ width: "100%", height: "100%", background: "var(--bg3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>
                      {f.type === "application/pdf" ? "📕" : "📄"}
                    </div>
                }
                <button onClick={e => { e.stopPropagation(); onRemove(i); if (currentIdx >= files.length - 1) setCurrentIdx(Math.max(0, files.length - 2)); }}
                  style={{ position: "absolute", top: 1, right: 1, width: 16, height: 16, borderRadius: "50%", background: "rgba(0,0,0,0.6)", color: "#fff", border: "none", cursor: "pointer", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Caption */}
        <input
          className="modal-input"
          placeholder="Add a caption (optional)..."
          value={caption}
          onChange={e => setCaption(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); onSend(caption); } }}
          style={{ marginBottom: 10, flexShrink: 0 }}
        />

        {/* Quality (images only) */}
        {files.some(f => f.type.startsWith("image/")) && (
          <div style={{ display: "flex", gap: 8, marginBottom: 12, flexShrink: 0 }}>
            {["hd", "compressed"].map(q => (
              <button key={q} onClick={() => onQualityChange(q)}
                style={{ flex: 1, padding: "9px", border: `2px solid ${quality === q ? "var(--green)" : "var(--border)"}`, borderRadius: 10, background: quality === q ? "var(--green-bg)" : "var(--bg2)", fontSize: 13, fontWeight: 600, color: quality === q ? "var(--green)" : "var(--text2)", cursor: "pointer", transition: "all 0.15s" }}>
                {q === "hd" ? "🔷 HD" : "⚡ Compressed"}
              </button>
            ))}
          </div>
        )}

        <div className="modal-actions" style={{ flexShrink: 0 }}>
          <button className="btn-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-create" onClick={() => onSend(caption)}>
            Send {files.length > 1 ? `(${files.length})` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Resource Bubble ──────────────────────────────────────────────────────────
function ResourceBubble({ res, topicId, uid, onDelete, isSelected, onSelect, selectionMode }) {
  const [showMenu, setShowMenu] = useState(false);
  const [imgPreview, setImgPreview] = useState(false);
  const [editModal, setEditModal] = useState(false);
  const [editText, setEditText] = useState("");
  const pressTimer = useRef(null);
  const didLong = useRef(false);

  const startPress = (e) => {
    if (["IMG", "A", "BUTTON"].includes(e.target.tagName)) return;
    didLong.current = false;
    pressTimer.current = setTimeout(() => {
      didLong.current = true;
      if (selectionMode) {
        onSelect(res.id);
      } else {
        setShowMenu(true);
      }
    }, 500);
  };
  const endPress = () => { clearTimeout(pressTimer.current); pressTimer.current = null; };

  const handleClick = (e) => {
    if (didLong.current) return;
    if (selectionMode) { onSelect(res.id); return; }
  };

  const update = (data) => updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), data);

  const shareResource = async () => {
    const shareData = {};
    if (res.type === "text") { shareData.text = res.content; shareData.title = "Note from Chatself"; }
    else if (res.type === "link") { shareData.url = res.content; shareData.title = res.linkTitle || "Link from Chatself"; }
    else if (res.fileUrl) { shareData.url = res.fileUrl; shareData.title = res.fileName || "File from Chatself"; }
    if (navigator.share && (shareData.text || shareData.url)) {
      try { await navigator.share(shareData); } catch {}
    } else {
      navigator.clipboard.writeText(shareData.url || shareData.text || "");
      showToast("📋 Copied to clipboard");
    }
    setShowMenu(false);
  };

  const contentEl = () => {
    if (res.type === "text") return <div className="bubble-text"><p>{res.content}</p></div>;
    if (res.type === "image") return (
      <div className="bubble-img">
        <img src={res.fileUrl} alt="" onClick={() => { if (!selectionMode) setImgPreview(true); }} style={{ cursor: selectionMode ? "pointer" : "zoom-in" }} loading="lazy" />
        {res.caption ? <p style={{ fontSize: 13, color: "var(--text)", padding: "6px 2px 2px", lineHeight: 1.4 }}>{res.caption}</p> : null}
      </div>
    );
    if (res.type === "pdf" || res.type === "file") return (
      <div>
        <div className="bubble-file" onClick={() => { if (!selectionMode) { window.open(res.fileUrl, "_blank", "noopener,noreferrer"); } }}>
          <div className={`file-icon-wrap${res.type === "pdf" ? " pdf" : ""}`}>{res.type === "pdf" ? "📕" : "📄"}</div>
          <div className="file-info">
            <p>{res.fileName}</p>
            <span>{res.fileSize ? (res.fileSize / 1024 / 1024).toFixed(1) + " MB" : ""} · tap to open</span>
          </div>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
          </svg>
        </div>
        {res.caption ? <p style={{ fontSize: 13, color: "var(--text)", padding: "6px 6px 2px", lineHeight: 1.4 }}>{res.caption}</p> : null}
      </div>
    );
    if (res.type === "link") return (
      <div className="bubble-link" onClick={() => { if (!selectionMode) window.open(res.content, "_blank"); }}>
        {res.linkImage && <img src={res.linkImage} alt="" className="link-preview-img" onError={e => e.target.style.display = "none"} />}
        <div className="link-domain-chip">🔗 {res.linkDomain || (() => { try { return new URL(res.content).hostname.replace("www.", ""); } catch { return ""; } })()}</div>
        <div className="link-title">{res.linkTitle || res.content}</div>
        {res.linkDescription && <div className="link-desc">{res.linkDescription.slice(0, 100)}</div>}
      </div>
    );
    return null;
  };

  return (
    <>
      <div
        className={`bubble${res.isStarred ? " bubble-starred" : ""}${res.isPinned ? " bubble-pinned" : ""}${isSelected ? " bubble-selected" : ""}`}
        style={isSelected ? { outline: "2px solid var(--green)", outlineOffset: 2, background: "var(--green-bg)" } : {}}
        onClick={handleClick}
        onContextMenu={e => { e.preventDefault(); if (!selectionMode) setShowMenu(true); else onSelect(res.id); }}
        onTouchStart={startPress} onTouchEnd={endPress} onTouchMove={endPress}
      >
        {isSelected && (
          <div style={{ position: "absolute", top: 6, right: 6, width: 20, height: 20, borderRadius: "50%", background: "var(--green)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 11, fontWeight: 700, zIndex: 1 }}>✓</div>
        )}
        {(res.isStarred || res.isPinned) && (
          <div className="bubble-badge-row">
            {res.isPinned && <span className="bubble-badge">📌 Pinned</span>}
            {res.isStarred && <span className="bubble-badge">⭐ Starred</span>}
          </div>
        )}
        {contentEl()}
        {res.tags?.length > 0 && (
          <div className="tag-row">
            {res.tags.map(tag => (
              <span key={tag} className="tag-chip" onClick={e => { e.stopPropagation(); update({ tags: res.tags.filter(t => t !== tag) }); }}>{tag} ✕</span>
            ))}
          </div>
        )}
        <span className="bubble-time">{timeStr(res.createdAt)}</span>
      </div>

      {showMenu && (
        <div className="modal-overlay" onClick={() => setShowMenu(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <p style={{ fontSize: 13, color: "var(--text3)", textAlign: "center", marginBottom: 12, padding: "0 4px" }}>
              {res.type === "text" || res.type === "link"
                ? (res.content?.slice(0, 50) + (res.content?.length > 50 ? "..." : ""))
                : res.fileName || "Resource"}
            </p>
            <div className="menu-list">
              {/* Select multiple */}
              <div className="menu-item" onClick={() => { onSelect(res.id); setShowMenu(false); }}>
                <div className="menu-item-icon">☑️</div> Select
              </div>
              {(res.type === "text" || res.type === "link") && (
                <div className="menu-item" onClick={() => { setEditText(res.content); setEditModal(true); setShowMenu(false); }}>
                  <div className="menu-item-icon">✏️</div> Edit
                </div>
              )}
              <div className="menu-item" onClick={() => {
                const tag = prompt("Tag name (e.g. Exam, Important):");
                if (tag?.trim()) {
                  const t = tag.trim().startsWith("#") ? tag.trim() : "#" + tag.trim();
                  update({ tags: [...(res.tags || []).filter(x => x !== t), t] });
                  showToast("🏷️ Tag added");
                }
                setShowMenu(false);
              }}>
                <div className="menu-item-icon">🏷️</div> Add tag
              </div>
              <div className="menu-item" onClick={() => { update({ isStarred: !res.isStarred }); setShowMenu(false); showToast(res.isStarred ? "Star removed" : "⭐ Starred!"); }}>
                <div className="menu-item-icon">{res.isStarred ? "💔" : "⭐"}</div> {res.isStarred ? "Remove star" : "Star this"}
              </div>
              <div className="menu-item" onClick={() => { update({ isPinned: !res.isPinned }); setShowMenu(false); showToast(res.isPinned ? "Unpinned" : "📌 Pinned!"); }}>
                <div className="menu-item-icon">📌</div> {res.isPinned ? "Unpin" : "Pin to top"}
              </div>
              {(res.type === "text" || res.type === "link") && (
                <div className="menu-item" onClick={() => { navigator.clipboard.writeText(res.content); setShowMenu(false); showToast("✅ Copied!"); }}>
                  <div className="menu-item-icon">📋</div> Copy text
                </div>
              )}
              {res.type === "image" && (
                <div className="menu-item" onClick={async () => {
                  setShowMenu(false);
                  const ok = await copyImageToClipboard(res.fileUrl);
                  showToast(ok ? "✅ Image copied!" : "🔗 URL copied");
                }}>
                  <div className="menu-item-icon">📋</div> Copy image
                </div>
              )}
              <div className="menu-item" onClick={shareResource}>
                <div className="menu-item-icon">📤</div> Share
              </div>
              {res.fileUrl && (
                <div className="menu-item" onClick={() => { downloadFile(res.fileUrl, res.fileName || "file"); showToast("⬇️ Opening..."); setShowMenu(false); }}>
                  <div className="menu-item-icon">📥</div> Download
                </div>
              )}
              {res.type === "link" && (
                <div className="menu-item" onClick={() => { window.open(res.content, "_blank"); setShowMenu(false); }}>
                  <div className="menu-item-icon">🌐</div> Open link
                </div>
              )}
              <div className="menu-item menu-danger" onClick={() => { onDelete([res.id]); setShowMenu(false); }}>
                <div className="menu-item-icon">🗑️</div> Delete
              </div>
            </div>
          </div>
        </div>
      )}

      {imgPreview && (
        <div className="img-preview-overlay" onClick={() => setImgPreview(false)}>
          <img src={res.fileUrl} alt="" onClick={e => e.stopPropagation()} style={{ touchAction: "pinch-zoom" }} />
          <button className="img-preview-close" onClick={() => setImgPreview(false)}>✕</button>
          <button className="img-preview-download" onClick={e => { e.stopPropagation(); downloadFile(res.fileUrl, res.fileName || "image.jpg"); showToast("⬇️ Downloading..."); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Download
          </button>
        </div>
      )}

      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title">Edit</div>
            <textarea className="modal-input" value={editText} onChange={e => setEditText(e.target.value)} autoFocus rows={4} />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setEditModal(false)}>Cancel</button>
              <button className="btn-create" disabled={!editText.trim()} onClick={() => { update({ content: editText.trim() }); setEditModal(false); showToast("✅ Saved"); }}>Save</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ─── Main Topic page ──────────────────────────────────────────────────────────
export default function Topic() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const uid = auth.currentUser?.uid;

  const [resources, setResources] = useState([]);
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadLabel, setUploadLabel] = useState("");
  const [activeTag, setActiveTag] = useState(null);
  const [pinnedModal, setPinnedModal] = useState(false);

  // multi-file preview queue
  const [pendingFiles, setPendingFiles] = useState([]);
  const [uploadQuality, setUploadQuality] = useState("hd");

  // multi-select
  const [selectedIds, setSelectedIds] = useState(new Set());

  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const isFirstLoad = useRef(true);
  const textareaRef = useRef(null);

  const selectionMode = selectedIds.size > 0;

  // ── Scroll helper ────────────────────────────────────────────────────────────
  const scrollToResource = (id) => {
    let attempts = 0;
    const tryScroll = () => {
      const el = document.getElementById(`res-${id}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.style.transition = "background 0.5s";
        el.style.background = "var(--green-bg)";
        setTimeout(() => { el.style.background = ""; }, 1800);
      } else if (attempts++ < 12) {
        setTimeout(tryScroll, 200);
      }
    };
    setTimeout(tryScroll, 80);
  };

  // ── Firebase listener ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!uid || !topicId) return;
    isFirstLoad.current = true;
    const q = query(collection(db, "users", uid, "topics", topicId, "resources"), orderBy("createdAt", "asc"));
    return onSnapshot(q, snap => {
      setResources(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      if (isFirstLoad.current) {
        isFirstLoad.current = false;
        const scrollTo = new URLSearchParams(location.search).get("scroll");
        if (scrollTo) scrollToResource(scrollTo);
        else setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "instant" }), 50);
      } else {
        const hasNew = snap.docChanges().some(c => c.type === "added");
        if (hasNew) setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      }
    });
  }, [topicId, uid]);

  useEffect(() => {
    const scrollTo = new URLSearchParams(location.search).get("scroll");
    if (!scrollTo) return;
    scrollToResource(scrollTo);
  }, [location.search]);

  useEffect(() => {
    const handler = (e) => scrollToResource(e.detail.id);
    window.addEventListener("chatself:scrollTo", handler);
    return () => window.removeEventListener("chatself:scrollTo", handler);
  }, []);

  // FIX: Back button clears selection first, then navigates
  useEffect(() => {
    const handler = (e) => {
      if (selectionMode) {
        e.preventDefault();
        setSelectedIds(new Set());
      }
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, [selectionMode]);

  // ── Meta update ──────────────────────────────────────────────────────────────
  const updateMetaSafe = async (preview) => {
    try {
      await updateDoc(doc(db, "users", uid, "topics", topicId), {
        lastPreview: preview, updatedAt: serverTimestamp(), resourceCount: increment(1)
      });
    } catch (e) { console.error(e); }
  };

  // ── Send text ────────────────────────────────────────────────────────────────
  const sendText = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    // FIX: reset height + cursor position synchronously before React re-render
    // This prevents the browser "select-all" that happens on PC after clearing a controlled textarea
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      // setSelectionRange(0,0) on the DOM node directly — avoids the select-all
      textareaRef.current.setSelectionRange(0, 0);
    }

    const isLink = trimmed.startsWith("http://") || trimmed.startsWith("https://");
    if (isLink) {
      const docRef = await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: "link", content: trimmed, linkTitle: trimmed, linkDescription: "", linkImage: "",
        linkDomain: (() => { try { return new URL(trimmed).hostname.replace("www.", ""); } catch { return ""; } })(),
        isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateMetaSafe("🔗 " + trimmed.slice(0, 40));
      getLinkPreview(trimmed).then(p => {
        if (p) updateDoc(doc(db, "users", uid, "topics", topicId, "resources", docRef.id), {
          linkTitle: p.title || trimmed, linkDescription: p.description || "", linkImage: p.image || "", linkDomain: p.domain || "",
        });
      }).catch(() => {});
    } else {
      await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: "text", content: trimmed, isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateMetaSafe(trimmed.slice(0, 50));
    }
  };

  // ── Upload one file ──────────────────────────────────────────────────────────
  const doUpload = useCallback(async (file, captionText = "", idx = 0, total = 1) => {
    if (!file) return;
    const f = await fixFile(file);

    const label = total > 1 ? `Uploading ${idx + 1}/${total}...` : "Uploading...";
    setUploading(true);
    setUploadProgress(10);
    setUploadLabel(label);

    try {
      const isImage = f.type.startsWith("image/");
      const isPdf = f.type === "application/pdf";

      const finalFile = (isImage && uploadQuality === "compressed")
        ? await compressImage(f, 1280, 0.72)
        : f;

      const url = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${isImage ? "image" : "raw"}/upload`;
      const fd = new FormData();
      fd.append("file", finalFile);
      fd.append("upload_preset", UPLOAD_PRESET);
      if (isImage && uploadQuality === "hd") fd.append("quality", "auto:best");

      setUploadProgress(30);
      const res = await fetch(url, { method: "POST", body: fd });
      setUploadProgress(80);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setUploadProgress(100);

      await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: isImage ? "image" : isPdf ? "pdf" : "file",
        fileUrl: data.secure_url,
        fileName: f.name,
        fileSize: f.size,
        caption: captionText || "",
        isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateMetaSafe(isImage ? "📷 Image" : "📄 " + f.name);
      if (total === 1) showToast("✅ Uploaded!");
    } catch (e) {
      console.error("Upload error:", e);
      showToast("❌ " + (e.message || "Upload failed"));
    }

    setUploadProgress(0);
    if (idx === total - 1) {
      setUploading(false);
      setUploadLabel("");
      if (total > 1) showToast(`✅ ${total} files uploaded!`);
    }
  }, [uid, topicId, uploadQuality]);

  // ── Handle file(s) from input ────────────────────────────────────────────────
  const handleFiles = async (rawFiles) => {
    if (!rawFiles || rawFiles.length === 0) return;
    const files = await Promise.all(rawFiles.map(fixFile));
    setPendingFiles(files);
  };

  const handleFileInputChange = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ""; // reset so same file can be re-picked
    handleFiles(files);
  };

  // ── Delete resource(s) ───────────────────────────────────────────────────────
  const deleteResources = async (ids) => {
    for (const id of ids) {
      await deleteDoc(doc(db, "users", uid, "topics", topicId, "resources", id));
      await updateDoc(doc(db, "users", uid, "topics", topicId), { resourceCount: increment(-1), updatedAt: serverTimestamp() });
    }
    showToast(`🗑️ Deleted ${ids.length > 1 ? ids.length + " items" : ""}`);
    setSelectedIds(new Set());
  };

  // ── Multi-select helpers ─────────────────────────────────────────────────────
  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const copySelected = () => {
    const texts = resources
      .filter(r => selectedIds.has(r.id))
      .map(r => r.type === "text" || r.type === "link" ? r.content : r.fileUrl || r.fileName || "")
      .filter(Boolean)
      .join("\n");
    navigator.clipboard.writeText(texts);
    showToast("📋 Copied!");
    setSelectedIds(new Set());
  };

  const shareSelected = async () => {
    const items = resources.filter(r => selectedIds.has(r.id));
    const text = items.map(r => r.type === "text" || r.type === "link" ? r.content : r.fileUrl || r.fileName || "").filter(Boolean).join("\n");
    if (navigator.share && text) {
      try { await navigator.share({ text }); } catch {}
    } else {
      navigator.clipboard.writeText(text);
      showToast("📋 Copied to clipboard");
    }
    setSelectedIds(new Set());
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith("image/")) { e.preventDefault(); handleFiles([item.getAsFile()]); return; }
    }
  };

  const allTags = [...new Set(resources.flatMap(r => r.tags || []))];
  const filtered = activeTag ? resources.filter(r => r.tags?.includes(activeTag)) : resources;
  const sorted = [...filtered.filter(r => r.isPinned), ...filtered.filter(r => !r.isPinned)];
  const pinnedResources = resources.filter(r => r.isPinned);

  const name = decodeURIComponent(topicName || "Topic");
  const emoji = decodeURIComponent(topicEmoji || "📚");
  const bg = decodeURIComponent(topicBg || "#E1F5EE");

  const goInfo = () => navigate(`/topic-info/${topicId}/${encodeURIComponent(name)}/${encodeURIComponent(emoji)}/${encodeURIComponent(bg)}`);

  // FIX: back button — if selection mode active, clear selection; else go home
  const handleBack = () => {
    if (selectionMode) { setSelectedIds(new Set()); return; }
    navigate("/", { replace: true });
  };

  return (
    <div className="topic-page"
      onDrop={e => { e.preventDefault(); handleFiles(Array.from(e.dataTransfer.files)); }}
      onDragOver={e => e.preventDefault()}
    >
      <div className="topic-header">
        <button className="btn-icon" onClick={handleBack}>
          {selectionMode
            ? <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            : <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6" /></svg>
          }
        </button>
        <div className="topic-avatar-sm" style={{ background: bg }} onClick={selectionMode ? undefined : goInfo} role="button">
          {emoji}
        </div>
        <div className="topic-header-info" onClick={selectionMode ? undefined : goInfo} style={{ cursor: selectionMode ? "default" : "pointer" }}>
          {selectionMode
            ? <p>{selectedIds.size} selected</p>
            : <><p>{name}</p><span>{resources.length} resources</span></>
          }
        </div>
        <button className="btn-icon" onClick={selectionMode ? undefined : goInfo}>
          {!selectionMode && <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" /></svg>}
        </button>
      </div>

      {allTags.length > 0 && (
        <div className="tag-filter-bar">
          <span className={`tag-filter-chip${!activeTag ? " active" : ""}`} onClick={() => setActiveTag(null)}>All</span>
          {allTags.map(tag => (
            <span key={tag} className={`tag-filter-chip${activeTag === tag ? " active" : ""}`} onClick={() => setActiveTag(activeTag === tag ? null : tag)}>{tag}</span>
          ))}
        </div>
      )}

      {pinnedResources.length > 0 && (
        <div className="pinned-bar" onClick={() => setPinnedModal(true)}>
          <span className="pinned-bar-icon">📌</span>
          <div className="pinned-bar-text">
            <p>{pinnedResources.length} pinned message{pinnedResources.length > 1 ? "s" : ""}</p>
            <span>{pinnedResources[0]?.content || pinnedResources[0]?.fileName || "Pinned resource"}</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg>
        </div>
      )}

      <div className="msg-feed" style={{ paddingBottom: selectionMode ? 80 : undefined }}>
        {sorted.length === 0 && (
          <div className="empty-chat">
            <div className="empty-chat-icon">{emoji}</div>
            <p>{activeTag ? `No resources with ${activeTag}` : "Save anything here"}</p>
            <small>{!activeTag && "Notes, links, images, PDFs — just type or attach"}</small>
          </div>
        )}
        {sorted.map(r => (
          <div key={r.id} id={`res-${r.id}`} style={{ display: "flex", flexDirection: "column", position: "relative" }}>
            <ResourceBubble
              res={r}
              topicId={topicId}
              uid={uid}
              onDelete={deleteResources}
              isSelected={selectedIds.has(r.id)}
              onSelect={toggleSelect}
              selectionMode={selectionMode}
            />
          </div>
        ))}
        {uploading && (
          <div className="upload-bubble">
            <p style={{ fontSize: 13, color: "var(--text)", fontWeight: 500 }}>{uploadLabel || "Uploading..."} {uploadProgress}%</p>
            <div className="upload-bar-bg"><div className="upload-bar-fill" style={{ width: `${uploadProgress}%` }} /></div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input bar — hidden in selection mode */}
      {!selectionMode && (
        <div className="chat-input-bar">
          <button className="btn-icon" onClick={() => fileInputRef.current?.click()} title="Attach file">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <div className="chat-input-wrap">
            <textarea
              ref={textareaRef}
              className="chat-input"
              placeholder="Note, link, or paste image..."
              value={text}
              rows={1}
              onChange={e => {
                setText(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
              }}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendText();
                }
              }}
              onPaste={handlePaste}
            />
          </div>
          <button className="send-btn" onClick={sendText} disabled={!text.trim() || uploading}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: "none" }}
            accept="image/*,.pdf,.doc,.docx,.txt,.zip,video/*,*/*"
            multiple
            onChange={handleFileInputChange}
          />
        </div>
      )}

      {/* Multi-select action bar */}
      {selectionMode && (
        <SelectionBar
          selected={selectedIds.size}
          onCopy={copySelected}
          onDelete={() => deleteResources([...selectedIds])}
          onShare={shareSelected}
          onClear={() => setSelectedIds(new Set())}
        />
      )}

      {/* Multi-file preview (WhatsApp style) */}
      {pendingFiles.length > 0 && (
        <MultiPreview
          files={pendingFiles}
          quality={uploadQuality}
          onQualityChange={setUploadQuality}
          onRemove={(i) => {
            const next = pendingFiles.filter((_, idx) => idx !== i);
            if (next.length === 0) setPendingFiles([]);
            else setPendingFiles(next);
          }}
          onSend={async (caption) => {
            const files = [...pendingFiles];
            setPendingFiles([]);
            for (let i = 0; i < files.length; i++) {
              await doUpload(files[i], caption, i, files.length);
            }
          }}
          onCancel={() => setPendingFiles([])}
        />
      )}

      {pinnedModal && (
        <div className="modal-overlay" onClick={() => setPinnedModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <p style={{ fontSize: 16, fontWeight: 700, color: "var(--text)", marginBottom: 14 }}>📌 Pinned</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {pinnedResources.map(r => (
                <div key={r.id} style={{ padding: "12px 14px", background: "var(--bg2)", borderRadius: "var(--radius)", cursor: "pointer", border: "1px solid var(--border)" }}
                  onClick={() => { setPinnedModal(false); setTimeout(() => document.getElementById(`res-${r.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100); }}>
                  <p style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>
                    {r.type === "image" ? "📷 Image" : r.type === "pdf" || r.type === "file" ? "📄 " + r.fileName : r.content?.slice(0, 60) || "Resource"}
                  </p>
                  <p style={{ fontSize: 11, color: "var(--text3)", marginTop: 2 }}>{r.type} · tap to jump</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}