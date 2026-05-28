import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, onSnapshot, query, orderBy,
  serverTimestamp, doc, updateDoc, increment, deleteDoc
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getLinkPreview } from "../lib/linkPreview";

const CLOUD_NAME = "di0hvyxcl";
const UPLOAD_PRESET = "chatself_uploads";

function timeStr(ts) {
  if (!ts) return "";
  return ts.toDate().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
}

// toast — alert() এর বদলে
function showToast(msg) {
  const el = document.createElement("div");
  el.textContent = msg;
  Object.assign(el.style, {
    position: "fixed", bottom: "90px", left: "50%",
    transform: "translateX(-50%)",
    background: "rgba(0,0,0,0.78)", color: "#fff",
    padding: "8px 20px", borderRadius: "20px",
    fontSize: "13px", zIndex: "9999",
    whiteSpace: "nowrap", pointerEvents: "none",
  });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2000);
}

// Download function
async function downloadFile(url, fileName) {
  if (!url) return;

  const isImage = url.includes("/image/upload/");

  if (isImage) {
    // Image: fetch blob (Cloudinary image URLs allow CORS)
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = fileName || "image.jpg";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      return;
    } catch {}
  }

  // PDF/raw file — fl_attachment flag দিয়ে Cloudinary force download করবে
  const downloadUrl = url.includes("/raw/upload/")
    ? url.replace("/raw/upload/", "/raw/upload/fl_attachment/")
    : url;
  window.open(downloadUrl, "_blank");
}

// Image copy — canvas দিয়ে PNG বানিয়ে clipboard-এ দাও
async function copyImageToClipboard(url) {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url + (url.includes("?") ? "&" : "?") + "cb=" + Date.now();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img, 0, 0);
    const pngBlob = await new Promise(r => canvas.toBlob(r, "image/png"));
    if (!pngBlob) throw new Error("toBlob failed");
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": pngBlob })
    ]);
    showToast("✅ Image copied!");
  } catch {
    try {
      await navigator.clipboard.writeText(url);
      showToast("🔗 URL copied");
    } catch {
      showToast("❌ Copy failed");
    }
  }
}

function ResourceBubble({ res, onDelete, onStar, onPin, onEdit, onTag, onRemoveTag }) {
  const [showMenu, setShowMenu] = useState(false);
  const [imgPreview, setImgPreview] = useState(false);
  const [editModal, setEditModal] = useState(false);
  const [editText, setEditText] = useState("");
  const pressTimer = useRef(null);

  const startPress = (e) => {
    if (e.target.tagName === "IMG" || e.target.tagName === "A") return;
    pressTimer.current = setTimeout(() => setShowMenu(true), 600);
  };
  const endPress = () => { clearTimeout(pressTimer.current); pressTimer.current = null; };

  const content = () => {
    if (res.type === "text") return (
      <div className="bubble-text"><p>{res.content}</p></div>
    );

    if (res.type === "image") return (
      <div className="bubble-img">
        <img
          src={res.fileUrl}
          alt=""
          onClick={() => setImgPreview(true)}
          style={{ cursor: "zoom-in" }}
        />
      </div>
    );

    if (res.type === "pdf" || res.type === "file") return (
      <div className="bubble-file" onClick={() => { downloadFile(res.fileUrl, res.fileName); showToast("⬇️ Opening..."); }}>
        <div className="file-icon">{res.type === "pdf" ? "📕" : "📄"}</div>
        <div className="file-info">
          <p>{res.fileName}</p>
          <span>{res.fileSize ? (res.fileSize / 1024 / 1024).toFixed(1) + " MB" : ""} · tap to download</span>
        </div>
        <span style={{ fontSize: 18, marginLeft: 4, flexShrink: 0 }}>📥</span>
      </div>
    );

    if (res.type === "link") return (
      <div className="bubble-link" onClick={() => window.open(res.content, "_blank")}>
        {res.linkImage && (
          <img
            src={res.linkImage}
            alt=""
            style={{ width: "100%", maxHeight: 140, objectFit: "cover", borderRadius: 8, marginBottom: 8 }}
            onError={e => e.target.style.display = "none"}
          />
        )}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
          <div className="link-icon">🔗</div>
          <div className="link-info">
            <p style={{ fontWeight: 500, color: "var(--text)", fontSize: 13 }}>
              {res.linkTitle || res.content}
            </p>
            {res.linkDescription && (
              <p style={{ fontSize: 11, color: "var(--text3)", marginTop: 2, lineHeight: 1.4 }}>
                {res.linkDescription.slice(0, 80)}
              </p>
            )}
            <p style={{ fontSize: 11, color: "var(--green)", marginTop: 3 }}>
              {res.linkDomain || res.content.slice(0, 40)}
            </p>
          </div>
        </div>
      </div>
    );
    return null;
  };

  return (
    <>
      <div
        className={`bubble${res.isStarred ? " bubble-starred" : ""}${res.isPinned ? " bubble-pinned" : ""}`}
        onContextMenu={e => { e.preventDefault(); setShowMenu(true); }}
        onTouchStart={startPress} onTouchEnd={endPress} onTouchMove={endPress}
      >
        <div style={{ display: "flex", gap: 6, marginBottom: (res.isStarred || res.isPinned) ? 4 : 0 }}>
          {res.isPinned && <span className="star-badge">📌 Pinned</span>}
          {res.isStarred && <span className="star-badge">⭐</span>}
        </div>
        {content()}
        {res.tags?.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
            {res.tags.map(tag => (
              <span
                key={tag}
                onClick={e => { e.stopPropagation(); onRemoveTag(res.id, tag); }}
                style={{ fontSize: 11, padding: "2px 8px", background: "var(--bg2)", color: "var(--green)", borderRadius: 10, cursor: "pointer", border: "1px solid var(--green)" }}
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        <span className="bubble-time">{timeStr(res.createdAt)}</span>
      </div>

      {/* Context menu */}
      {showMenu && (
        <div className="modal-overlay" onClick={() => setShowMenu(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div style={{ padding: "0 4px 10px", borderBottom: "1px solid var(--border)", marginBottom: 6 }}>
              <p style={{ fontSize: 13, color: "var(--text3)", textAlign: "center" }}>
                {res.type === "text" || res.type === "link"
                  ? (res.content?.slice(0, 40) + (res.content?.length > 40 ? "..." : ""))
                  : res.fileName || "Resource"}
              </p>
            </div>
            <div className="menu-list">
              {(res.type === "text" || res.type === "link") && (
                <div className="menu-item" onClick={() => { setEditText(res.content); setEditModal(true); setShowMenu(false); }}>
                  <span>✏️</span> Edit
                </div>
              )}
              <div className="menu-item" onClick={() => {
                const tag = prompt("Add tag (e.g. Exam, Important)");
                if (tag?.trim()) onTag(res.id, tag.trim().startsWith("#") ? tag.trim() : "#" + tag.trim());
                setShowMenu(false);
              }}>
                <span>🏷️</span> Add tag
              </div>
              <div className="menu-item" onClick={() => { onStar(res); setShowMenu(false); }}>
                <span>{res.isStarred ? "💔" : "⭐"}</span> {res.isStarred ? "Remove star" : "Star this"}
              </div>
              <div className="menu-item" onClick={() => { onPin(res); setShowMenu(false); }}>
                <span>📌</span> {res.isPinned ? "Unpin" : "Pin to top"}
              </div>

              {/* Text copy */}
              {(res.type === "text" || res.type === "link") && (
                <div className="menu-item" onClick={() => {
                  navigator.clipboard.writeText(res.content);
                  setShowMenu(false);
                  showToast("✅ Copied!");
                }}>
                  <span>📋</span> Copy text
                </div>
              )}

              {/* Image copy — canvas দিয়ে actual image copy */}
              {res.type === "image" && (
                <div className="menu-item" onClick={() => {
                  setShowMenu(false);
                  copyImageToClipboard(res.fileUrl);
                }}>
                  <span>📋</span> Copy image
                </div>
              )}

              {/* Download — image blob, PDF fl_attachment */}
              {res.fileUrl && (
                <div className="menu-item" onClick={() => {
                  downloadFile(res.fileUrl, res.fileName || "file");
                  showToast("⬇️ Opening...");
                  setShowMenu(false);
                }}>
                  <span>📥</span> Download
                </div>
              )}

              {res.type === "link" && (
                <div className="menu-item" onClick={() => { window.open(res.content, "_blank"); setShowMenu(false); }}>
                  <span>🌐</span> Open link
                </div>
              )}
              <div className="menu-item menu-danger" onClick={() => { onDelete(res.id); setShowMenu(false); }}>
                <span>🗑️</span> Delete
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full-screen image preview */}
      {imgPreview && (
        <div
          onClick={() => setImgPreview(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.95)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, cursor: "zoom-out" }}
        >
          <img
            src={res.fileUrl}
            alt=""
            style={{ maxWidth: "100%", maxHeight: "85%", objectFit: "contain" }}
            onClick={e => e.stopPropagation()}
          />
          <button
            onClick={() => setImgPreview(false)}
            style={{ position: "absolute", top: 16, right: 16, background: "rgba(255,255,255,0.2)", border: "none", color: "#fff", fontSize: 22, width: 40, height: 40, borderRadius: "50%", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
          >✕</button>
          {/* Download button — blob download */}
          <button
            onClick={e => {
              e.stopPropagation();
              downloadFile(res.fileUrl, res.fileName || "image.jpg");
              showToast("⬇️ Downloading...");
            }}
            style={{ position: "absolute", bottom: 32, left: "50%", transform: "translateX(-50%)", background: "var(--green)", border: "none", color: "#fff", fontSize: 14, fontWeight: 600, padding: "10px 28px", borderRadius: 24, cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }}
          >📥 Download</button>
        </div>
      )}

      {/* Edit modal */}
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title">Edit</div>
            <textarea
              className="modal-input"
              value={editText}
              onChange={e => setEditText(e.target.value)}
              autoFocus rows={4}
              style={{ resize: "none", lineHeight: 1.5, fontFamily: "inherit" }}
            />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setEditModal(false)}>Cancel</button>
              <button
                className="btn-create"
                disabled={!editText.trim()}
                onClick={() => { onEdit(res.id, editText.trim()); setEditModal(false); }}
              >Save</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function Topic() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const uid = auth.currentUser?.uid;
  const [resources, setResources] = useState([]);
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [activeTag, setActiveTag] = useState(null);
  const [pinnedModal, setPinnedModal] = useState(false);
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const isFirstLoad = useRef(true);

  useEffect(() => {
    isFirstLoad.current = true;
    const q = query(
      collection(db, "users", uid, "topics", topicId, "resources"),
      orderBy("createdAt", "asc")
    );
    const unsub = onSnapshot(q, snap => {
      setResources(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      if (isFirstLoad.current) {
        isFirstLoad.current = false;
        const params = new URLSearchParams(location.search);
        const scrollTo = params.get("scroll");
        if (scrollTo) {
          setTimeout(() => {
            const el = document.getElementById(`res-${scrollTo}`);
            if (el) {
              el.scrollIntoView({ behavior: "smooth", block: "center" });
              el.style.transition = "background 0.3s";
              el.style.background = "var(--bg2)";
              setTimeout(() => { el.style.background = ""; }, 1500);
            }
          }, 400);
        } else {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "instant" }), 50);
        }
      } else {
        const hasNew = snap.docChanges().some(c => c.type === "added");
        const hasModified = snap.docChanges().some(c => c.type === "modified");
        if (hasNew && !hasModified) setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      }
    });
    return () => unsub();
  }, [topicId, uid]);

  const updateTopicMeta = async (preview) => {
    await updateDoc(doc(db, "users", uid, "topics", topicId), {
      lastPreview: preview, updatedAt: serverTimestamp(), resourceCount: increment(1)
    });
  };

  const sendText = async () => {
    if (!text.trim()) return;
    const t = text.trim(); setText("");
    const isLink = t.startsWith("http://") || t.startsWith("https://");
    if (isLink) {
      const docRef = await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: "link", content: t, linkTitle: t, linkDescription: "", linkImage: "",
        linkDomain: (() => { try { return new URL(t).hostname.replace("www.", ""); } catch { return ""; } })(),
        isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateTopicMeta("🔗 " + t.slice(0, 40));
      getLinkPreview(t).then(preview => {
        if (preview) updateDoc(doc(db, "users", uid, "topics", topicId, "resources", docRef.id), {
          linkTitle: preview.title || t, linkDescription: preview.description || "",
          linkImage: preview.image || "", linkDomain: preview.domain || "",
        });
      }).catch(() => {});
    } else {
      await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: "text", content: t, isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateTopicMeta(t.slice(0, 50));
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    setUploading(true); setUploadProgress(0);
    let didFail = false;
    try {
      const isImage = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf";
      const resourceType = isImage ? "image" : "raw";
      const uploadUrl = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${resourceType}/upload`;
      const formData = new FormData();
      formData.append("file", file);
      formData.append("upload_preset", UPLOAD_PRESET);
      setUploadProgress(30);
      const response = await fetch(uploadUrl, { method: "POST", body: formData });
      setUploadProgress(80);
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error?.message || "Upload failed");
      }
      const data = await response.json();
      setUploadProgress(100);
      await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: isImage ? "image" : isPdf ? "pdf" : "file",
        fileUrl: data.secure_url,
        fileName: file.name,
        fileSize: file.size,
        isStarred: false, isPinned: false, tags: [],
        createdAt: serverTimestamp(),
      });
      await updateTopicMeta(isImage ? "📷 Image" : "📄 " + file.name);
    } catch (err) {
      console.error("Upload failed:", err);
      didFail = true;
    }
    setUploading(false);
    if (didFail) showToast("❌ Upload failed. Try again.");
  };

  const deleteResource = async (resId) => {
    await deleteDoc(doc(db, "users", uid, "topics", topicId, "resources", resId));
    await updateDoc(doc(db, "users", uid, "topics", topicId), {
      resourceCount: increment(-1), updatedAt: serverTimestamp()
    });
  };

  const toggleStar = async (res) => {
    await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), { isStarred: !res.isStarred });
  };

  const togglePin = async (res) => {
    await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), { isPinned: !res.isPinned });
  };

  const editResource = async (resId, newContent) => {
    await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", resId), { content: newContent });
  };

  const addTag = async (resId, tag) => {
    const r = resources.find(r => r.id === resId);
    const tags = r?.tags || [];
    if (tags.includes(tag)) return;
    await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", resId), { tags: [...tags, tag] });
  };

  const removeTag = async (resId, tag) => {
    const r = resources.find(r => r.id === resId);
    const tags = (r?.tags || []).filter(t => t !== tag);
    await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", resId), { tags });
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) { e.preventDefault(); handleFile(item.getAsFile()); return; }
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  const allTags = [...new Set(resources.flatMap(r => r.tags || []))];
  const filtered = activeTag ? resources.filter(r => r.tags?.includes(activeTag)) : resources;
  const sortedResources = [...filtered.filter(r => r.isPinned), ...filtered.filter(r => !r.isPinned)];
  const pinnedResources = resources.filter(r => r.isPinned);

  const goToInfo = () => navigate(
    `/topic-info/${topicId}/${encodeURIComponent(decodeURIComponent(topicName))}/${encodeURIComponent(decodeURIComponent(topicEmoji))}/${encodeURIComponent(decodeURIComponent(topicBg))}`
  );

  const scrollToResource = (resId) => {
    setPinnedModal(false);
    setTimeout(() => {
      const el = document.getElementById(`res-${resId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
  };

  return (
    <div className="topic-page" onDrop={handleDrop} onDragOver={e => e.preventDefault()}>
      <div className="topic-header" style={{ cursor: "pointer" }} onClick={goToInfo}>
        <button className="btn-icon" onClick={e => { e.stopPropagation(); navigate("/"); }}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <div className="topic-avatar-sm" style={{ background: decodeURIComponent(topicBg || "#E1F5EE") }}>
          {decodeURIComponent(topicEmoji || "📚")}
        </div>
        <div className="topic-header-info">
          <p>{decodeURIComponent(topicName || "Topic")}</p>
          <span>{resources.length} resources</span>
        </div>
        <button className="btn-icon" onClick={e => { e.stopPropagation(); goToInfo(); }}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>
          </svg>
        </button>
      </div>

      {allTags.length > 0 && (
        <div style={{ display: "flex", gap: 6, padding: "6px 14px", overflowX: "auto", flexShrink: 0, background: "var(--bg)", borderBottom: "1px solid var(--border)" }}>
          <span onClick={() => setActiveTag(null)} style={{ fontSize: 12, padding: "3px 10px", borderRadius: 10, cursor: "pointer", whiteSpace: "nowrap", background: !activeTag ? "var(--green)" : "var(--bg2)", color: !activeTag ? "#fff" : "var(--text3)", border: "1px solid var(--border)" }}>All</span>
          {allTags.map(tag => (
            <span key={tag} onClick={() => setActiveTag(activeTag === tag ? null : tag)}
              style={{ fontSize: 12, padding: "3px 10px", borderRadius: 10, cursor: "pointer", whiteSpace: "nowrap", background: activeTag === tag ? "var(--green)" : "var(--bg2)", color: activeTag === tag ? "#fff" : "var(--green)", border: "1px solid var(--green)" }}>
              {tag}
            </span>
          ))}
        </div>
      )}

      {pinnedResources.length > 0 && (
        <div style={{ background: "var(--bg2)", padding: "8px 14px", cursor: "pointer", borderBottom: "1px solid var(--border)", flexShrink: 0 }} onClick={() => setPinnedModal(true)}>
          <p style={{ fontSize: 11, color: "var(--text3)", marginBottom: 2 }}>📌 {pinnedResources.length} pinned message{pinnedResources.length > 1 ? "s" : ""}</p>
          <p style={{ fontSize: 13, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {pinnedResources[0]?.content || pinnedResources[0]?.fileName || ""}
          </p>
        </div>
      )}

      <div className="msg-feed">
        {sortedResources.length === 0 && (
          <div className="empty-chat">
            <span>📂</span>
            <p>{activeTag ? `No resources with ${activeTag}` : "Save anything here"}</p>
            <small>{!activeTag && "Text, links, images, PDFs — paste or attach"}</small>
          </div>
        )}
        {sortedResources.map(r => (
          <div key={r.id} id={`res-${r.id}`}>
            <ResourceBubble
              res={r}
              onDelete={deleteResource}
              onStar={toggleStar}
              onPin={togglePin}
              onEdit={editResource}
              onTag={addTag}
              onRemoveTag={removeTag}
            />
          </div>
        ))}
        {uploading && (
          <div className="bubble" style={{ opacity: 0.7, alignSelf: "flex-end" }}>
            <p style={{ fontSize: 13, color: "var(--text)" }}>Uploading... {uploadProgress}%</p>
            <div style={{height:3,background:"var(--border)",borderRadius:2,marginTop:6,width:160}}>
              <div style={{height:"100%",width:`${uploadProgress}%`,background:"var(--green)",borderRadius:2,transition:"width 0.3s"}}/>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="chat-input-bar">
        <button className="btn-icon" onClick={() => fileInputRef.current?.click()}>
          <svg viewBox="0 0 24 24" style={{width:22,height:22,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round"}}>
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
          </svg>
        </button>
        <input
          className="chat-input"
          placeholder="Note, link, or paste image..."
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendText()}
          onPaste={handlePaste}
        />
        <button className="send-btn" onClick={sendText} disabled={!text.trim() || uploading}>
          <svg viewBox="0 0 24 24" style={{width:18,height:18,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          style={{ display: "none" }}
          accept="image/*,.pdf,.doc,.docx,.txt,.zip"
          onChange={e => handleFile(e.target.files[0])}
        />
      </div>

      {pinnedModal && (
        <div className="modal-overlay" onClick={() => setPinnedModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <p style={{ fontSize: 15, fontWeight: 600, color: "var(--text)", marginBottom: 12 }}>📌 Pinned resources</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {pinnedResources.map(r => (
                <div key={r.id} style={{ padding: "10px 12px", background: "var(--bg2)", borderRadius: 10, cursor: "pointer", border: "1px solid var(--border)" }} onClick={() => scrollToResource(r.id)}>
                  <p style={{ fontSize: 13, color: "var(--text)" }}>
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