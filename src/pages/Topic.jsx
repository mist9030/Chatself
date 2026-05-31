import { useState, useEffect, useRef } from "react";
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

// Fix: Client-side image compression before upload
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

function ResourceBubble({ res, topicId, uid, onDelete }) {
  const [showMenu, setShowMenu] = useState(false);
  const [imgPreview, setImgPreview] = useState(false);
  const [editModal, setEditModal] = useState(false);
  const [editText, setEditText] = useState("");
  const pressTimer = useRef(null);

  const startPress = (e) => {
    if (["IMG","A","BUTTON"].includes(e.target.tagName)) return;
    pressTimer.current = setTimeout(() => setShowMenu(true), 550);
  };
  const endPress = () => { clearTimeout(pressTimer.current); pressTimer.current = null; };

  const update = (data) => updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), data);

  // Fix: Web Share API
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
    if (res.type === "text") return (
      <div className="bubble-text"><p>{res.content}</p></div>
    );
    if (res.type === "image") return (
      <div className="bubble-img">
        {/* Fix: pinch-zoom via CSS touch-action + native zoom on tap */}
        <img src={res.fileUrl} alt="" onClick={() => setImgPreview(true)} style={{ cursor: "zoom-in" }} loading="lazy" />
      </div>
    );
    if (res.type === "pdf" || res.type === "file") return (
      <div className="bubble-file" onClick={() => { downloadFile(res.fileUrl, res.fileName); showToast("⬇️ Opening..."); }}>
        <div className={`file-icon-wrap${res.type === "pdf" ? " pdf" : ""}`}>{res.type === "pdf" ? "📕" : "📄"}</div>
        <div className="file-info">
          <p>{res.fileName}</p>
          <span>{res.fileSize ? (res.fileSize/1024/1024).toFixed(1)+" MB" : ""} · tap to open</span>
        </div>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
      </div>
    );
    if (res.type === "link") return (
      <div className="bubble-link" onClick={() => window.open(res.content, "_blank")}>
        {res.linkImage && <img src={res.linkImage} alt="" className="link-preview-img" onError={e => e.target.style.display="none"} />}
        <div className="link-domain-chip">🔗 {res.linkDomain || (() => { try { return new URL(res.content).hostname.replace("www.",""); } catch { return ""; } })()}</div>
        <div className="link-title">{res.linkTitle || res.content}</div>
        {res.linkDescription && <div className="link-desc">{res.linkDescription.slice(0,100)}</div>}
      </div>
    );
    return null;
  };

  return (
    <>
      <div
        className={`bubble${res.isStarred?" bubble-starred":""}${res.isPinned?" bubble-pinned":""}`}
        onContextMenu={e => { e.preventDefault(); setShowMenu(true); }}
        onTouchStart={startPress} onTouchEnd={endPress} onTouchMove={endPress}
      >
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
              <span key={tag} className="tag-chip" onClick={e => { e.stopPropagation(); update({ tags: res.tags.filter(t=>t!==tag) }); }}>{tag} ✕</span>
            ))}
          </div>
        )}
        <span className="bubble-time">{timeStr(res.createdAt)}</span>
      </div>

      {/* Fix: Custom right-click context menu (prevents browser default) */}
      {showMenu && (
        <div className="modal-overlay" onClick={() => setShowMenu(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <p style={{ fontSize: 13, color: "var(--text3)", textAlign: "center", marginBottom: 12, padding: "0 4px" }}>
              {res.type === "text" || res.type === "link"
                ? (res.content?.slice(0,50) + (res.content?.length > 50 ? "..." : ""))
                : res.fileName || "Resource"}
            </p>
            <div className="menu-list">
              {(res.type === "text" || res.type === "link") && (
                <div className="menu-item" onClick={() => { setEditText(res.content); setEditModal(true); setShowMenu(false); }}>
                  <div className="menu-item-icon">✏️</div> Edit
                </div>
              )}
              <div className="menu-item" onClick={() => {
                const tag = prompt("Tag name (e.g. Exam, Important):");
                if (tag?.trim()) {
                  const t = tag.trim().startsWith("#") ? tag.trim() : "#"+tag.trim();
                  update({ tags: [...(res.tags||[]).filter(x=>x!==t), t] });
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
              {/* Fix: Share to other apps via Web Share API */}
              <div className="menu-item" onClick={shareResource}>
                <div className="menu-item-icon">📤</div> Share
              </div>
              {res.fileUrl && (
                <div className="menu-item" onClick={() => { downloadFile(res.fileUrl, res.fileName||"file"); showToast("⬇️ Opening..."); setShowMenu(false); }}>
                  <div className="menu-item-icon">📥</div> Download
                </div>
              )}
              {res.type === "link" && (
                <div className="menu-item" onClick={() => { window.open(res.content, "_blank"); setShowMenu(false); }}>
                  <div className="menu-item-icon">🌐</div> Open link
                </div>
              )}
              <div className="menu-item menu-danger" onClick={() => { onDelete(res.id); setShowMenu(false); }}>
                <div className="menu-item-icon">🗑️</div> Delete
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full-screen image preview with pinch zoom support */}
      {imgPreview && (
        <div className="img-preview-overlay" onClick={() => setImgPreview(false)}>
          {/* Fix: touch-action: pinch-zoom for mobile pinch gesture */}
          <img src={res.fileUrl} alt="" onClick={e => e.stopPropagation()} style={{ touchAction: "pinch-zoom" }} />
          <button className="img-preview-close" onClick={() => setImgPreview(false)}>✕</button>
          <button className="img-preview-download" onClick={e => { e.stopPropagation(); downloadFile(res.fileUrl, res.fileName||"image.jpg"); showToast("⬇️ Downloading..."); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Download
          </button>
        </div>
      )}

      {/* Edit modal */}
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
  // Fix: Caption modal for file uploads
  const [pendingFile, setPendingFile] = useState(null);
  const [caption, setCaption] = useState("");
  const [uploadQuality, setUploadQuality] = useState("hd"); // hd | compressed
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const isFirstLoad = useRef(true);
  const textareaRef = useRef(null);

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

  useEffect(() => {
    isFirstLoad.current = true;
    const q = query(collection(db,"users",uid,"topics",topicId,"resources"), orderBy("createdAt","asc"));
    return onSnapshot(q, snap => {
      setResources(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      if (isFirstLoad.current) {
        isFirstLoad.current = false;
        const scrollTo = new URLSearchParams(location.search).get("scroll");
        if (scrollTo) {
          scrollToResource(scrollTo);
        } else {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "instant" }), 50);
        }
      } else {
        const hasNew = snap.docChanges().some(c => c.type === "added");
        if (hasNew) setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      }
    });
  }, [topicId, uid]);

  // React when location.search changes (mobile: navigate from TopicInfo)
  useEffect(() => {
    const scrollTo = new URLSearchParams(location.search).get("scroll");
    if (!scrollTo) return;
    scrollToResource(scrollTo);
  }, [location.search]);

  // React to custom event fired from TopicInfo (PC: overlay mode, no remount)
  useEffect(() => {
    const handler = (e) => scrollToResource(e.detail.id);
    window.addEventListener("chatself:scrollTo", handler);
    return () => window.removeEventListener("chatself:scrollTo", handler);
  }, []);

  const updateMeta = async (preview) => {
    await updateDoc(doc(db,uid && "users",uid,"topics",topicId), {
      lastPreview: preview, updatedAt: serverTimestamp(), resourceCount: increment(1)
    });
  };

  const updateMetaSafe = async (preview) => {
    try {
      await updateDoc(doc(db, "users", uid, "topics", topicId), {
        lastPreview: preview, updatedAt: serverTimestamp(), resourceCount: increment(1)
      });
    } catch(e) { console.error(e); }
  };

  const sendText = async () => {
    if (!text.trim()) return;
    const t = text.trim(); setText("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    const isLink = t.startsWith("http://") || t.startsWith("https://");
    if (isLink) {
      const docRef = await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type: "link", content: t, linkTitle: t, linkDescription: "", linkImage: "",
        linkDomain: (() => { try { return new URL(t).hostname.replace("www.",""); } catch { return ""; } })(),
        isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateMetaSafe("🔗 " + t.slice(0,40));
      getLinkPreview(t).then(p => {
        if (p) updateDoc(doc(db,"users",uid,"topics",topicId,"resources",docRef.id), {
          linkTitle: p.title||t, linkDescription: p.description||"", linkImage: p.image||"", linkDomain: p.domain||"",
        });
      }).catch(()=>{});
    } else {
      await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type: "text", content: t, isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateMetaSafe(t.slice(0,50));
    }
  };

  const doUpload = async (file, captionText = "") => {
    if (!file) return;
    setUploading(true); setUploadProgress(10);
    try {
      const isImage = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf";

      // Fix: Compress image if non-HD selected
      const finalFile = (isImage && uploadQuality === "compressed")
        ? await compressImage(file, 1280, 0.72)
        : file;

      const url = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${isImage?"image":"raw"}/upload`;
      const fd = new FormData();
      fd.append("file", finalFile);
      fd.append("upload_preset", UPLOAD_PRESET);
      // Fix: HD quality param for Cloudinary
      if (isImage && uploadQuality === "hd") fd.append("quality", "auto:best");
      setUploadProgress(30);
      const res = await fetch(url, { method: "POST", body: fd });
      setUploadProgress(80);
      if (!res.ok) throw new Error((await res.json()).error?.message || "Upload failed");
      const data = await res.json();
      setUploadProgress(100);
      await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type: isImage?"image":isPdf?"pdf":"file",
        fileUrl: data.secure_url, fileName: file.name, fileSize: file.size,
        caption: captionText || "",
        isStarred: false, isPinned: false, tags: [], createdAt: serverTimestamp(),
      });
      await updateMetaSafe(isImage?"📷 Image":"📄 "+file.name);
      showToast("✅ Uploaded!");
    } catch(e) {
      console.error(e); showToast("❌ Upload failed");
    }
    setUploading(false); setUploadProgress(0);
    setPendingFile(null); setCaption("");
  };

  // Fix: Show preview modal before upload (WhatsApp-style)
  const handleFile = (file) => {
    if (!file) return;
    setPendingFile(file);
    setCaption("");
  };

  const deleteResource = async (resId) => {
    await deleteDoc(doc(db,"users",uid,"topics",topicId,"resources",resId));
    await updateDoc(doc(db,"users",uid,"topics",topicId), { resourceCount: increment(-1), updatedAt: serverTimestamp() });
    showToast("🗑️ Deleted");
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith("image/")) { e.preventDefault(); handleFile(item.getAsFile()); return; }
    }
  };

  const allTags = [...new Set(resources.flatMap(r => r.tags||[]))];
  const filtered = activeTag ? resources.filter(r => r.tags?.includes(activeTag)) : resources;
  const sorted = [...filtered.filter(r=>r.isPinned), ...filtered.filter(r=>!r.isPinned)];
  const pinnedResources = resources.filter(r=>r.isPinned);

  const name  = decodeURIComponent(topicName || "Topic");
  const emoji = decodeURIComponent(topicEmoji || "📚");
  const bg    = decodeURIComponent(topicBg || "#E1F5EE");

  const goInfo = () => navigate(`/topic-info/${topicId}/${encodeURIComponent(name)}/${encodeURIComponent(emoji)}/${encodeURIComponent(bg)}`);

  return (
    <div className="topic-page"
      onDrop={e=>{e.preventDefault();handleFile(e.dataTransfer.files[0]);}}
      onDragOver={e=>e.preventDefault()}
    >
      <div className="topic-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <div className="topic-avatar-sm" style={{ background: bg }} onClick={goInfo} role="button">
          {emoji}
        </div>
        <div className="topic-header-info" onClick={goInfo} style={{ cursor: "pointer" }}>
          <p>{name}</p>
          <span>{resources.length} resources</span>
        </div>
        <button className="btn-icon" onClick={goInfo}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>
          </svg>
        </button>
      </div>

      {allTags.length > 0 && (
        <div className="tag-filter-bar">
          <span className={`tag-filter-chip${!activeTag?" active":""}`} onClick={() => setActiveTag(null)}>All</span>
          {allTags.map(tag => (
            <span key={tag} className={`tag-filter-chip${activeTag===tag?" active":""}`} onClick={() => setActiveTag(activeTag===tag?null:tag)}>{tag}</span>
          ))}
        </div>
      )}

      {pinnedResources.length > 0 && (
        <div className="pinned-bar" onClick={() => setPinnedModal(true)}>
          <span className="pinned-bar-icon">📌</span>
          <div className="pinned-bar-text">
            <p>{pinnedResources.length} pinned message{pinnedResources.length>1?"s":""}</p>
            <span>{pinnedResources[0]?.content || pinnedResources[0]?.fileName || "Pinned resource"}</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round">
            <polyline points="9 18 15 12 9 6"/>
          </svg>
        </div>
      )}

      <div className="msg-feed">
        {sorted.length === 0 && (
          <div className="empty-chat">
            <div className="empty-chat-icon">{emoji}</div>
            <p>{activeTag ? `No resources with ${activeTag}` : "Save anything here"}</p>
            <small>{!activeTag && "Notes, links, images, PDFs — just type or attach"}</small>
          </div>
        )}
        {sorted.map(r => (
          <div key={r.id} id={`res-${r.id}`} style={{ display: "flex", flexDirection: "column" }}>
            <ResourceBubble res={r} topicId={topicId} uid={uid} onDelete={deleteResource} />
          </div>
        ))}
        {uploading && (
          <div className="upload-bubble">
            <p style={{ fontSize: 13, color: "var(--text)", fontWeight: 500 }}>Uploading... {uploadProgress}%</p>
            <div className="upload-bar-bg"><div className="upload-bar-fill" style={{ width: `${uploadProgress}%` }}/></div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="chat-input-bar">
        <button className="btn-icon" onClick={() => fileInputRef.current?.click()} title="Attach file">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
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
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendText(); } }}
            onPaste={handlePaste}
          />
        </div>
        <button className="send-btn" onClick={sendText} disabled={!text.trim() || uploading}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
        </button>
        <input ref={fileInputRef} type="file" style={{ display:"none" }} accept="image/*,.pdf,.doc,.docx,.txt,.zip" onChange={e=>handleFile(e.target.files[0])} />
      </div>

      {/* Fix: WhatsApp-style send preview modal before upload */}
      {pendingFile && (
        <div className="modal-overlay" onClick={() => { setPendingFile(null); setCaption(""); }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={{ paddingBottom: "env(safe-area-inset-bottom, 16px)" }}>
            <div className="modal-handle"/>
            <div className="modal-title">Send File</div>

            {/* Preview */}
            <div style={{ borderRadius: "var(--radius)", overflow: "hidden", marginBottom: 14, background: "var(--bg2)", border: "1px solid var(--border)" }}>
              {pendingFile.type.startsWith("image/") ? (
                <img src={URL.createObjectURL(pendingFile)} alt="preview"
                  style={{ width:"100%", maxHeight:260, objectFit:"contain", display:"block" }} />
              ) : (
                <div style={{ display:"flex", alignItems:"center", gap:12, padding:"16px 14px" }}>
                  <div style={{ width:46, height:46, borderRadius:14, background: pendingFile.type==="application/pdf"?"#FFF0EF":"var(--bg3)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>
                    {pendingFile.type==="application/pdf"?"📕":"📄"}
                  </div>
                  <div>
                    <p style={{ fontSize:14, fontWeight:600, color:"var(--text)" }}>{pendingFile.name}</p>
                    <p style={{ fontSize:12, color:"var(--text3)" }}>{(pendingFile.size/1024/1024).toFixed(2)} MB</p>
                  </div>
                </div>
              )}
            </div>

            {/* Fix: Caption input */}
            <input
              className="modal-input"
              placeholder="Add a caption (optional)..."
              value={caption}
              onChange={e => setCaption(e.target.value)}
              style={{ marginBottom: 10 }}
            />

            {/* Fix: HD / Compressed quality selector (images only) */}
            {pendingFile.type.startsWith("image/") && (
              <div style={{ display:"flex", gap:8, marginBottom:14 }}>
                {["hd","compressed"].map(q => (
                  <button key={q} onClick={() => setUploadQuality(q)}
                    style={{ flex:1, padding:"9px", border:`2px solid ${uploadQuality===q?"var(--green)":"var(--border)"}`, borderRadius:10, background: uploadQuality===q?"var(--green-bg)":"var(--bg2)", fontSize:13, fontWeight:600, color: uploadQuality===q?"var(--green)":"var(--text2)", cursor:"pointer", transition:"all 0.15s" }}>
                    {q === "hd" ? "🔷 HD Quality" : "⚡ Compressed"}
                  </button>
                ))}
              </div>
            )}

            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => { setPendingFile(null); setCaption(""); }}>Cancel</button>
              <button className="btn-create" onClick={() => doUpload(pendingFile, caption)}>
                Send
              </button>
            </div>
          </div>
        </div>
      )}

      {pinnedModal && (
        <div className="modal-overlay" onClick={() => setPinnedModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <p style={{ fontSize:16, fontWeight:700, color:"var(--text)", marginBottom:14 }}>📌 Pinned</p>
            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              {pinnedResources.map(r => (
                <div key={r.id} style={{ padding:"12px 14px", background:"var(--bg2)", borderRadius:"var(--radius)", cursor:"pointer", border:"1px solid var(--border)" }}
                  onClick={() => { setPinnedModal(false); setTimeout(() => document.getElementById(`res-${r.id}`)?.scrollIntoView({ behavior:"smooth", block:"center" }), 100); }}>
                  <p style={{ fontSize:13, fontWeight:500, color:"var(--text)" }}>
                    {r.type==="image"?"📷 Image":r.type==="pdf"||r.type==="file"?"📄 "+r.fileName:r.content?.slice(0,60)||"Resource"}
                  </p>
                  <p style={{ fontSize:11, color:"var(--text3)", marginTop:2 }}>{r.type} · tap to jump</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
