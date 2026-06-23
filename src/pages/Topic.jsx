import { useState, useEffect, useRef, useCallback } from "react";
import { flushSync } from "react-dom";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, onSnapshot, query, orderBy,
  serverTimestamp, doc, updateDoc, increment, deleteDoc, getDocs
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getLinkPreview, getYouTubeTitle } from "../lib/linkPreview";
import { showToast } from "../lib/toast";
import { downloadFile, copyImageToClipboard } from "../lib/download";
import { ResourceSkeletonList } from "../components/Skeletons";
import usePullToRefresh from "../hooks/usePullToRefresh";
import { haptic } from "../lib/haptic";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";

const CLOUD_NAME   = "di0hvyxcl";
const UPLOAD_PRESET = "chatself_uploads";

function timeStr(ts) {
  if (!ts) return "";
  return ts.toDate().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
}

async function compressImage(file, maxWidthPx = 1280, qualityVal = 0.72) {
  if (!file.type.startsWith("image/")) return file;
  return new Promise(resolve => {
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

function resolveFileType(file) {
  if (file.type && file.type !== "") return file.type;
  const ext = (file.name || "").split(".").pop().toLowerCase();
  return ({
    jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", gif:"image/gif",
    webp:"image/webp", heic:"image/heic", heif:"image/heif",
    pdf:"application/pdf", doc:"application/msword",
    docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    txt:"text/plain", zip:"application/zip", mp4:"video/mp4", mov:"video/quicktime",
    // Fix #2: audio formats
    mp3:"audio/mpeg", m4a:"audio/mp4", wav:"audio/wav", ogg:"audio/ogg",
    aac:"audio/aac", flac:"audio/flac", opus:"audio/opus",
  })[ext] || "application/octet-stream";
}

async function fixFile(file) {
  const resolved = resolveFileType(file);
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], file.name, { type: resolved });
  } catch {
    return new File([file], file.name, { type: resolved });
  }
}

// ── Inline Tag Modal ──────────────────────────────────────────────────────────
function TagModal({ existingTags, onAdd, onClose }) {
  const [val, setVal] = useState("");
  const QUICK = ["#Important","#Exam","#Assignment","#Revision","#Reference","#Todo","#Urgent","#Later"];
  const add = (t) => {
    const tag = t.trim().startsWith("#") ? t.trim() : "#" + t.trim();
    if (tag.length > 1) { onAdd(tag); onClose(); }
  };
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">Add Tag</div>
        <div style={{display:"flex",gap:8,marginBottom:12}}>
          <input
            className="modal-input"
            style={{margin:0,flex:1}}
            placeholder="Type tag name..."
            value={val}
            onChange={e=>setVal(e.target.value)}
            onKeyDown={e=>{ if(e.key==="Enter") add(val); }}
            autoFocus
          />
          <button className="btn-create" style={{flex:"none",padding:"0 18px",margin:0}} onClick={()=>add(val)} disabled={!val.trim()}>Add</button>
        </div>
        <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Quick Tags</p>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:4}}>
          {QUICK.filter(q=>!(existingTags||[]).includes(q)).map(q=>(
            <button key={q} onClick={()=>add(q)}
              style={{padding:"5px 12px",border:"1.5px solid var(--border)",borderRadius:20,background:"var(--bg3)",color:"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer",transition:"all 0.15s"}}>
              {q}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Bulk Delete Confirmation ──────────────────────────────────────────────────
function BulkDeleteModal({ count, onConfirm, onCancel }) {
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div style={{textAlign:"center",padding:"8px 0 22px"}}>
          <div style={{
            width:72, height:72,
            background:"var(--red-bg)",
            border:"1px solid rgba(220,38,38,0.18)",
            borderRadius:22, display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:32, margin:"0 auto 16px",
          }}>🗑️</div>
          <p style={{fontSize:17,fontWeight:800,color:"var(--text)",marginBottom:8,letterSpacing:"-0.3px"}}>Delete {count} item{count>1?"s":""}?</p>
          <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,maxWidth:260,margin:"0 auto"}}>This cannot be undone. All selected resources will be permanently removed.</p>
        </div>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onCancel}>Cancel</button>
          <button onClick={onConfirm} style={{flex:1,padding:"13px",border:"none",borderRadius:12,fontSize:14,fontWeight:700,color:"#fff",background:"linear-gradient(135deg,#dc2626,#b91c1c)",cursor:"pointer",boxShadow:"0 4px 14px rgba(220,38,38,0.32)"}}>Delete {count>1?count+" items":"item"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Selection bar ─────────────────────────────────────────────────────────────
function SelectionBar({ selected, onCopy, onDelete, onShare, onMove, onTag, onClear }) {
  return (
    <div className="selection-bar" style={{ overflowX:"auto", gap:4 }}>
      <button onClick={onClear} className="btn-icon" style={{ flexShrink:0 }}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
      <span style={{ flexShrink:0, fontSize:13, fontWeight:700, color:"var(--text)", marginRight:4 }}>{selected} selected</span>
      <button className="sel-btn tag"    onClick={onTag}   style={{ flexShrink:0 }}><span className="sel-btn-icon">🏷️</span>Tag</button>
      <button className="sel-btn move"   onClick={onMove}  style={{ flexShrink:0 }}><span className="sel-btn-icon">📂</span>Move</button>
      <button className="sel-btn"        onClick={onCopy}  style={{ flexShrink:0 }}><span className="sel-btn-icon">📋</span>Copy</button>
      <button className="sel-btn"        onClick={onShare} style={{ flexShrink:0 }}><span className="sel-btn-icon">📤</span>Share</button>
      <button className="sel-btn danger" onClick={onDelete} style={{ flexShrink:0 }}><span className="sel-btn-icon">🗑️</span>Delete</button>
    </div>
  );
}

// ── PC right-click context menu ───────────────────────────────────────────────
function PcContextMenu({ x, y, res, onClose, onSelect, onEdit, onStar, onPin, onTag, onMove, onCopy, onCopyText, onCopyImg, onShare, onDownload, onDelete, onOpenLink, onCopyCaption }) {
  const ref = useRef(null);

  useEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      if (x + rect.width > vw)  ref.current.style.left = (vw - rect.width - 8) + "px";
      if (y + rect.height > vh) ref.current.style.top  = (vh - rect.height - 8) + "px";
    }
    // Fix #4/#6: Use mousedown, not contextmenu, to close
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", close, { once: true });
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  const item = (icon, label, action, danger = false) => (
    <div className={`pc-context-item${danger ? " danger" : ""}`} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span style={{ fontSize: 14, width: 18, textAlign: "center" }}>{icon}</span> {label}
    </div>
  );

  return (
    <div ref={ref} className="pc-context-menu" style={{ left: x, top: y }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}>
      {item("☑️", "Select", onSelect)}
      {(res.type === "text" || res.type === "link") && item("✏️", "Edit", onEdit)}
      <div className="pc-context-sep"/>
      {item("📂", "Move to topic", onMove)}
      {item("🗂️", "Copy to topic", onCopy)}
      {item("🏷️", "Add tag", onTag)}
      {item(res.isStarred ? "💔" : "⭐", res.isStarred ? "Remove star" : "Star this", onStar)}
      {item("📌", res.isPinned ? "Unpin" : "Pin to top", onPin)}
      <div className="pc-context-sep"/>
      {res.type === "text" && item("📋", "Copy text", onCopyText)}
{res.type === "link" && item("🔗", "Copy link", onCopyText)}
      {res.type === "image" && item("📋", "Copy image", onCopyImg)}
      {item("📤", "Share", onShare)}
      {res.fileUrl && item("📥", "Download", onDownload)}
      {res.type === "link" && item("🌐", "Open link", onOpenLink)}
      {res.caption && item("💬", "Copy caption", onCopyCaption)}
      <div className="pc-context-sep"/>
      {item("🗑️", "Delete", onDelete, true)}
    </div>
  );
}

// ── Multi-file preview — WhatsApp style ───────────────────────────────────────
function MultiPreview({ files, quality, onQualityChange, onRemove, onSend, onCancel }) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [caption, setCaption]       = useState("");
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const cur = files[Math.min(currentIdx, files.length - 1)];
  const isImg = cur?.type.startsWith("image/");
  const isAudio = cur?.type.startsWith("audio/");

  const urlCache = useRef({});
  const getUrl = (f, i) => {
    if (!urlCache.current[i]) urlCache.current[i] = URL.createObjectURL(f);
    return urlCache.current[i];
  };
  useEffect(() => () => {
    Object.values(urlCache.current).forEach(URL.revokeObjectURL);
    urlCache.current = {};
  }, []);

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}
        style={{ paddingBottom:"max(16px,env(safe-area-inset-bottom))", maxHeight:"92dvh", display:"flex", flexDirection:"column" }}>
        <div className="modal-handle"/>
        <div className="modal-title" style={{ marginBottom:10 }}>
          {files.length > 1 ? `Send ${files.length} files` : "Send file"}
        </div>

        {/* Main preview */}
        <div style={{ borderRadius:"var(--r)", overflow:"hidden", marginBottom:10, background:"var(--bg3)", border:"1px solid var(--border)", flexShrink:0, minHeight:100 }}>
          {isImg
            ? <img src={getUrl(cur, currentIdx)} alt="preview" style={{ width:"100%", maxHeight:220, objectFit:"contain", display:"block" }}/>
            : cur?.type.startsWith("video/")
              ? <video src={getUrl(cur, currentIdx)} controls preload="metadata"
                  style={{ width:"100%", maxHeight:220, display:"block", background:"#000" }}/>
              : isAudio
                // Fix #2: Audio preview in upload modal
                ? <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:12, padding:20 }}>
                    <div style={{ width:54, height:54, borderRadius:16, background:"var(--purple-bg)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>🎵</div>
                    <p style={{ fontSize:13, fontWeight:600, color:"var(--text)", textAlign:"center", maxWidth:220, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{cur?.name}</p>
                    <audio src={getUrl(cur, currentIdx)} controls preload="metadata" style={{ width:"100%", maxWidth:260 }}/>
                  </div>
                : <div style={{ display:"flex", alignItems:"center", gap:12, padding:16 }}>
                    <div style={{ width:44, height:44, borderRadius:12,
                      background: cur?.type==="application/pdf" ? "var(--red-bg)" : "var(--bg3)",
                      display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>
                      {cur?.type==="application/pdf" ? "📕" : "📄"}
                    </div>
                    <div>
                      <p style={{ fontSize:14, fontWeight:600, color:"var(--text)" }}>{cur?.name}</p>
                      <p style={{ fontSize:12, color:"var(--text3)" }}>{cur ? (cur.size/1024/1024).toFixed(2)+" MB" : ""}</p>
                    </div>
                  </div>
          }
        </div>

        {/* Thumbnail strip */}
        {files.length > 1 && (
          <div style={{ display:"flex",gap:6,overflowX:"auto",marginBottom:10,paddingBottom:2,flexShrink:0 }}>
            {files.map((f, i) => (
              <div key={i} onClick={() => setCurrentIdx(i)}
                style={{ position:"relative",flexShrink:0,width:52,height:52,borderRadius:10,overflow:"hidden",cursor:"pointer",
                  border:`2.5px solid ${currentIdx===i?"var(--green)":"var(--border)"}`,transition:"border-color 0.15s" }}>
                {f.type.startsWith("image/")
                  ? <img src={getUrl(f,i)} alt="" style={{ width:"100%",height:"100%",objectFit:"cover" }}/>
                  : <div style={{ width:"100%",height:"100%",background:"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20 }}>
                      {f.type==="application/pdf"?"📕":f.type.startsWith("video/")?"🎬":f.type.startsWith("audio/")?"🎵":"📄"}
                    </div>
                }
                <button onClick={e => {
                  e.stopPropagation();
                  URL.revokeObjectURL(urlCache.current[i]);
                  delete urlCache.current[i];
                  onRemove(i);
                  setCurrentIdx(prev => Math.min(prev, files.length - 2));
                }} style={{ position:"absolute",top:2,right:2,width:16,height:16,borderRadius:"50%",background:"rgba(0,0,0,.65)",color:"#fff",border:"none",cursor:"pointer",fontSize:9,display:"flex",alignItems:"center",justifyContent:"center" }}>✕</button>
              </div>
            ))}
          </div>
        )}

        {/* Caption */}
        <input ref={inputRef} className="modal-input"
          placeholder="Add a caption (optional)..."
          value={caption} onChange={e => setCaption(e.target.value)}
          onKeyDown={e => { if (e.key==="Enter") { e.preventDefault(); onSend(caption); } }}
          style={{ marginBottom:10,flexShrink:0 }}
        />

        {/* HD / Compressed */}
        {files.some(f => f.type.startsWith("image/")) && (
          <div style={{ display:"flex",gap:8,marginBottom:12,flexShrink:0 }}>
            {["hd","compressed"].map(q => (
              <button key={q} onClick={() => onQualityChange(q)}
                style={{ flex:1,padding:"9px",border:`2px solid ${quality===q?"var(--green)":"var(--border)"}`,borderRadius:10,
                  background:quality===q?"var(--green-bg)":"var(--bg3)",fontSize:13,fontWeight:600,
                  color:quality===q?"var(--green)":"var(--text3)",cursor:"pointer",transition:"all 0.15s" }}>
                {q==="hd"?"🔷 HD (Original)":"⚡ Compressed"}
              </button>
            ))}
          </div>
        )}

        <div className="modal-actions" style={{ flexShrink:0 }}>
          <button className="btn-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-create" onClick={() => onSend(caption)}>
            Send{files.length>1?` (${files.length})`:""}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Audio Player bubble ───────────────────────────────────────────────────────
// Module-level registry so only one AudioPlayerBubble plays at a time across the whole app.
let _activeAudioEl = null;
let _activeAudioStop = null;

// Fix #2/#3: Full audio player with play/pause, duration, progress
function AudioPlayerBubble({ res }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent]   = useState(0);

  const toggle = (e) => {
    e.stopPropagation();
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause(); setPlaying(false);
      if (_activeAudioEl === a) { _activeAudioEl = null; _activeAudioStop = null; }
    } else {
      // Pause whichever other AudioPlayerBubble is currently playing, if any
      if (_activeAudioEl && _activeAudioEl !== a) {
        _activeAudioEl.pause();
        if (_activeAudioStop) _activeAudioStop();
      }
      a.play(); setPlaying(true);
      _activeAudioEl = a;
      _activeAudioStop = () => setPlaying(false);
    }
  };

  const fmt = (s) => {
    if (!s || !isFinite(s)) return "0:00";
    const m = Math.floor(s/60), sec = Math.floor(s%60);
    return `${m}:${sec.toString().padStart(2,"0")}`;
  };

  const pct = duration > 0 ? (current / duration) * 100 : 0;

  return (
    <div style={{ minWidth:210, padding:"2px 0" }} onClick={e=>e.stopPropagation()}>
      <div style={{ display:"flex", alignItems:"center", gap:10 }}>
        {/* Play/Pause button */}
        <button
          onClick={toggle}
          style={{
            width:38, height:38, borderRadius:"50%", border:"none",
            background: playing ? "var(--green)" : "var(--bg3)",
            color: playing ? "#fff" : "var(--text2)",
            display:"flex", alignItems:"center", justifyContent:"center",
            cursor:"pointer", flexShrink:0, fontSize:16,
            transition:"background 0.15s",
            boxShadow: playing ? "0 3px 10px var(--green-shadow)" : "none",
          }}
        >
          {playing ? "⏸" : "▶"}
        </button>

        {/* Waveform / progress */}
        <div style={{ flex:1 }}>
          <p style={{ fontSize:12, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", marginBottom:5 }}>{res.fileName}</p>
          <div
            style={{ height:4, background:"var(--border2)", borderRadius:2, overflow:"hidden", cursor:"pointer" }}
            onClick={e => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / rect.width;
              if (audioRef.current && duration) {
                audioRef.current.currentTime = ratio * duration;
              }
            }}
          >
            <div style={{ height:"100%", width:`${pct}%`, background:"var(--green)", borderRadius:2, transition:"width 0.1s linear" }}/>
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", marginTop:3 }}>
            <span style={{ fontSize:10, color:"var(--text4)" }}>{fmt(current)}</span>
            <span style={{ fontSize:10, color:"var(--text4)" }}>{fmt(duration)}</span>
          </div>
        </div>
      </div>

      {res.caption && <p className="bubble-caption" style={{ marginTop:6 }}>{res.caption}</p>}

      <audio
        ref={audioRef}
        src={res.fileUrl}
        preload="metadata"
        onLoadedMetadata={e => setDuration(e.target.duration)}
        onTimeUpdate={e => setCurrent(e.target.currentTime)}
        onEnded={() => { setPlaying(false); setCurrent(0); if (audioRef.current) audioRef.current.currentTime = 0; }}
        style={{ display:"none" }}
      />
    </div>
  );
}


// ── Group Bubble — WhatsApp-style gallery for multi-file uploads ──────────────
// Fix #7: Groups same-groupId resources into a single gallery card
// Fix: Full swipe-to-navigate image viewer
// ── Group context menu (whole group actions) ──────────────────────────────────
function GroupContextMenu({ x, y, items, onClose, onSelectAll, onShare, onDownloadAll, onDelete, onMove, onFavorite, isFav, onCopyCaption }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      if (x + rect.width > vw)  ref.current.style.left = (vw - rect.width - 8) + "px";
      if (y + rect.height > vh) ref.current.style.top  = (vh - rect.height - 8) + "px";
    }
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", close, { once: true });
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  const item = (icon, label, action, danger = false) => (
    <div className={`pc-context-item${danger ? " danger" : ""}`}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span style={{ fontSize:14, width:18, textAlign:"center" }}>{icon}</span> {label}
    </div>
  );

  return (
    <div ref={ref} className="pc-context-menu" style={{ left:x, top:y }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}>
      {item("☑️", `Select all (${items.length})`, onSelectAll)}
      <div className="pc-context-sep"/>
      {item(isFav ? "💔" : "⭐", isFav ? "Remove favorite" : "Favorite all", onFavorite)}
      {item("📂", "Move to topic", onMove)}
      {item("📤", "Share all", onShare)}
      {item("📥", "Download all", onDownloadAll)}
      {onCopyCaption && item("💬", "Copy caption", onCopyCaption)}
      <div className="pc-context-sep"/>
      {item("🗑️", `Delete group (${items.length})`, onDelete, true)}
    </div>
  );
}

// ── Single-file context menu (inside a group) ─────────────────────────────────
function FileContextMenu({ x, y, file, onClose, onOpen, onDownload, onShare, onCopy, onRename, onMove, onFavorite, onDelete, isFav }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      if (x + rect.width > vw)  ref.current.style.left = (vw - rect.width - 8) + "px";
      if (y + rect.height > vh) ref.current.style.top  = (vh - rect.height - 8) + "px";
    }
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", close, { once: true });
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  const item = (icon, label, action, danger = false) => (
    <div className={`pc-context-item${danger ? " danger" : ""}`}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span style={{ fontSize:14, width:18, textAlign:"center" }}>{icon}</span> {label}
    </div>
  );

  return (
    <div ref={ref} className="pc-context-menu" style={{ left:x, top:y }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}>
      {item("🔍", "Open", onOpen)}
      {item("📥", "Download", onDownload)}
      {item("📤", "Share", onShare)}
      <div className="pc-context-sep"/>
      {item(isFav ? "💔" : "⭐", isFav ? "Remove favorite" : "Favorite", onFavorite)}
      {item("📂", "Move to topic", onMove)}
      {item("✏️", "Rename", onRename)}
      {item("📋", "Copy link", onCopy)}
      <div className="pc-context-sep"/>
      {item("🗑️", "Delete", onDelete, true)}
    </div>
  );
}

// ── Group action bottom sheet (mobile long-press on group) ────────────────────
function GroupActionSheet({ items, onClose, onSelectAll, onShare, onDownloadAll, onDelete, onMove, onFavorite, isFav, onCopyCaption }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle"/>
        <div style={{ display:"flex", alignItems:"center", gap:12, padding:"0 4px 14px", borderBottom:"1px solid var(--border)", marginBottom:8 }}>
          <div style={{ width:46, height:46, borderRadius:16, background:"var(--bg3)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>📎</div>
          <div>
            <p style={{ fontSize:16, fontWeight:700, color:"var(--text)" }}>{items.length} files</p>
            <p style={{ fontSize:12, color:"var(--text3)" }}>Group · tap an action below</p>
          </div>
        </div>
        <div className="menu-list">
          <div className="menu-item" onClick={() => { onSelectAll(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>☑️</div> Select all files
          </div>
          <div className="menu-item" onClick={() => { onFavorite(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>{isFav ? "💔" : "⭐"}</div> {isFav ? "Remove favorites" : "Favorite all"}
          </div>
          <div className="menu-item" onClick={() => { onMove(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>📂</div> Move to topic
          </div>
          <div className="menu-item" onClick={() => { onShare(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>📤</div> Share all
          </div>
          <div className="menu-item" onClick={() => { onDownloadAll(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>📥</div> Download all
          </div>
          {onCopyCaption && (
            <div className="menu-item" onClick={() => { onCopyCaption(); onClose(); }}>
              <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>💬</div> Copy caption
            </div>
          )}
          <div className="menu-item menu-danger" onClick={() => { onDelete(); onClose(); }}>
            <div className="menu-item-icon">🗑️</div> Delete group
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Single-file action sheet (mobile long-press on one file inside group) ─────
function FileActionSheet({ file, onClose, onOpen, onDownload, onShare, onCopy, onRename, onMove, onFavorite, onDelete, isFav }) {
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(file.fileName || "");

  if (renaming) return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">Rename File</div>
        <input className="modal-input" value={newName} onChange={e => setNewName(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { onRename(newName); onClose(); } }} autoFocus/>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={() => setRenaming(false)}>Back</button>
          <button className="btn-create" disabled={!newName.trim()} onClick={() => { onRename(newName); onClose(); }}>Save</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle"/>
        <div style={{ display:"flex", alignItems:"center", gap:12, padding:"0 4px 14px", borderBottom:"1px solid var(--border)", marginBottom:8 }}>
          <div style={{ width:46, height:46, borderRadius:16,
            background: file.type==="image" ? "var(--green-bg)" : file.type==="pdf" ? "var(--red-bg)" : file.type==="audio" ? "var(--purple-bg)" : "var(--bg3)",
            display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>
            {file.type==="image" ? "🖼️" : file.type==="pdf" ? "📕" : file.type==="audio" ? "🎵" : file.type==="video" ? "🎬" : "📄"}
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <p style={{ fontSize:14, fontWeight:700, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{file.fileName}</p>
            <p style={{ fontSize:12, color:"var(--text3)" }}>{file.fileSize ? (file.fileSize/1024/1024).toFixed(1)+" MB" : file.type}</p>
          </div>
        </div>
        <div className="menu-list">
          <div className="menu-item" onClick={() => { onOpen(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>🔍</div> Open
          </div>
          <div className="menu-item" onClick={() => { onDownload(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>📥</div> Download
          </div>
          <div className="menu-item" onClick={() => { onShare(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>📤</div> Share
          </div>
          <div className="menu-item" onClick={() => { onCopy(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>
              {file.type === "image" ? "📋" : "🔗"}
            </div> {file.type === "image" ? "Copy image" : "Copy link"}
          </div>
          <div className="menu-item" onClick={() => { onFavorite(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>{isFav ? "💔" : "⭐"}</div> {isFav ? "Remove favorite" : "Favorite"}
          </div>
          <div className="menu-item" onClick={() => { onMove(); onClose(); }}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>📂</div> Move to topic
          </div>
          <div className="menu-item" onClick={() => setRenaming(true)}>
            <div className="menu-item-icon" style={{ background:"var(--bg3)" }}>✏️</div> Rename
          </div>
          <div className="menu-item menu-danger" onClick={() => { onDelete(); onClose(); }}>
            <div className="menu-item-icon">🗑️</div> Delete
          </div>
        </div>
      </div>
    </div>
  );
}

// ── GroupBubble — WhatsApp-style gallery for multi-file uploads ───────────────
function GroupBubble({ items, topicId, uid, onDelete, selectedIds, onSelect, selectionMode, allImagesFlat = [] }) {
  const [previewIdx, setPreviewIdx] = useState(null);
  const [groupMenu, setGroupMenu]   = useState(null);   // { x, y } | "sheet"
  const [fileMenu,  setFileMenu]    = useState(null);   // { file, x, y } | { file, sheet:true }
  const [moveModal, setMoveModal]   = useState(null);   // file | "group"
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);

  const allSelected = items.every(r => selectedIds.has(r.id));
  const someSelected = items.some(r => selectedIds.has(r.id));
  const firstTs = items[0]?.createdAt;

  const fmt = ts => ts ? ts.toDate().toLocaleTimeString("en", { hour:"2-digit", minute:"2-digit" }) : "";

const images = items.filter(r => r.type === "image");
const others = items.filter(r => r.type !== "image");
const viewerImages = allImagesFlat.length > 0 ? allImagesFlat : images;
  const caption = items.find(r => r.caption)?.caption || "";

  // ── Swipe + Pinch-to-zoom state ─────────────────────────────────────────
  const swipeStartX    = useRef(null);
  const swipeStartY    = useRef(null);
  const pinchStartDist = useRef(null);
  const pinchStartScale = useRef(1);
  const [swipeDelta, setSwipeDelta] = useState(0);
  const [swiping,    setSwiping]    = useState(false);
  const [zoom,       setZoom]       = useState(1);
  const [zoomOrigin, setZoomOrigin] = useState({ x:50, y:50 });

  const openPreview  = (idx) => { setPreviewIdx(idx); setSwipeDelta(0); setZoom(1); };
  const closePreview = () => { setPreviewIdx(null); setSwipeDelta(0); setSwiping(false); setZoom(1); };

  const goPrev = (e) => {
    if (zoom > 1) return;
    e?.stopPropagation();
    setPreviewIdx(i => (i - 1 + viewerImages.length) % viewerImages.length);
    setSwipeDelta(0); setZoom(1);
  };
  const goNext = (e) => {
    if (zoom > 1) return;
    e?.stopPropagation();
    setPreviewIdx(i => (i + 1) % viewerImages.length);
    setSwipeDelta(0); setZoom(1);
  };

  const onPreviewTouchStart = (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDist.current  = Math.hypot(dx, dy);
      pinchStartScale.current = zoom;
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      setZoomOrigin({ x:(mx/window.innerWidth)*100, y:(my/window.innerHeight)*100 });
      swipeStartX.current = null;
    } else {
      swipeStartX.current = e.touches[0].clientX;
      swipeStartY.current = e.touches[0].clientY;
      setSwiping(false); setSwipeDelta(0);
    }
  };
  const onPreviewTouchMove = (e) => {
    e.preventDefault();
    if (e.touches.length === 2 && pinchStartDist.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = Math.min(Math.max(pinchStartScale.current * (dist / pinchStartDist.current), 1), 5);
      setZoom(next);
    } else if (e.touches.length === 1 && swipeStartX.current !== null && zoom <= 1) {
      const dx = e.touches[0].clientX - swipeStartX.current;
      setSwiping(true);
      setSwipeDelta(dx);
    }
  };
  const onPreviewTouchEnd = (e) => {
    pinchStartDist.current = null;
    if (e.touches.length === 0) {
      if (zoom < 1.05) {
        if (Math.abs(swipeDelta) > 60) swipeDelta < 0 ? goNext() : goPrev();
      } else {
        if (Math.abs(swipeDelta) < 5) setZoom(1);
      }
      setSwipeDelta(0); setSwiping(false); swipeStartX.current = null;
    }
  };
  const lastTap = useRef(0);
  const onPreviewDoubleTap = (e) => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastTap.current < 300) {
      setZoom(prev => prev > 1 ? 1 : 2.5);
      const rect = e.currentTarget.getBoundingClientRect();
      setZoomOrigin({ x:((e.clientX-rect.left)/rect.width)*100, y:((e.clientY-rect.top)/rect.height)*100 });
    }
    lastTap.current = now;
  };
  useEffect(() => {
    if (previewIdx === null) return;
    const h = (e) => {
      if (e.key === "ArrowLeft")  goPrev();
      if (e.key === "ArrowRight") goNext();
      if (e.key === "Escape")     closePreview();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [previewIdx, zoom, viewerImages.length]);
  const onPreviewWheel = (e) => {
    e.preventDefault();
    setZoom(prev => Math.min(Math.max(prev - e.deltaY*0.004, 1), 5));
  };

  // ── Long-press timer for the whole group bubble ──────────────────────────
  const pressTimer = useRef(null);
  const pressDidLong = useRef(false);
  const startGroupPress = (e) => {
    if (e.touches.length > 1) return;
    pressDidLong.current = false;
    pressTimer.current = setTimeout(() => {
      pressDidLong.current = true;
      try { navigator.vibrate?.(50); } catch {}
      if (selectionMode) { items.forEach(r => onSelect(r.id)); }
      else               { setGroupMenu("sheet"); }
    }, 500);
  };
  const endGroupPress = () => clearTimeout(pressTimer.current);

  // ── Per-file long press ──────────────────────────────────────────────────
  const fileTimers = useRef({});
  const startFilePress = (file) => (e) => {
    if (e.touches.length > 1) return;
    fileTimers.current[file.id] = setTimeout(() => {
      try { navigator.vibrate?.(50); } catch {}
      setFileMenu({ file, sheet: true });
    }, 500);
  };
  const endFilePress = (file) => () => clearTimeout(fileTimers.current[file.id]);

  // ── Helpers ──────────────────────────────────────────────────────────────
  const openFile = (file) => {
    if (file.type === "image") {
      const idx = images.findIndex(i => i.id === file.id);
      if (idx >= 0) openPreview(idx);
    } else {
      window.open(file.fileUrl, "_blank");
    }
  };

  const downloadFile = (file) => { window.open(file.fileUrl, "_blank"); };

  const shareFile = async (file) => {
    const d = { url: file.fileUrl, title: file.fileName || "File" };
    if (navigator.share) { try { await navigator.share(d); } catch {} }
    else { navigator.clipboard.writeText(file.fileUrl); showToast("🔗 Link copied!"); }
  };

  const shareGroup = async () => {
    const urls = items.map(r => r.fileUrl).filter(Boolean).join("\n");
    if (navigator.share) { try { await navigator.share({ text: urls }); } catch {} }
    else { navigator.clipboard.writeText(urls); showToast("🔗 Links copied!"); }
  };

  const downloadAll = () => {
    items.forEach((r, i) => {
      setTimeout(() => window.open(r.fileUrl, "_blank"), i * 300);
    });
    showToast(`📥 Opening ${items.length} files…`);
  };

  const renameFile = async (file, newName) => {
    if (!newName.trim() || newName === file.fileName) return;
    try {
      await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",file.id), { fileName: newName.trim() });
      showToast("✅ Renamed");
    } catch { showToast("❌ Rename failed"); }
  };

  const favoriteFile = async (file) => {
    await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",file.id), { isStarred: !file.isStarred });
    showToast(file.isStarred ? "Star removed" : "⭐ Starred!");
  };

  const favoriteGroup = async () => {
    const allStarred = items.every(r => r.isStarred);
    await Promise.all(items.map(r =>
      updateDoc(doc(db,"users",uid,"topics",topicId,"resources",r.id), { isStarred: !allStarred })
    ));
    showToast(allStarred ? "Stars removed" : "⭐ All starred!");
  };

  const deleteFile = (file) => { onDelete([file.id]); };

  const deleteGroup = () => { onDelete(items.map(r => r.id)); };

  const copyCaption = () => {
    if (caption) { navigator.clipboard.writeText(caption); showToast("📋 Caption copied!"); }
  };

  const allStarred = items.every(r => r.isStarred);

  // ── Image grid ───────────────────────────────────────────────────────────
  const imgStyle = (extra={}) => ({
    width:"100%", height:"100%", objectFit:"cover", display:"block", cursor:"zoom-in", borderRadius:0, ...extra,
  });

  const renderImageGrid = () => {
    const n = images.length;
    if (n === 0) return null;

    const imgCell = (img, i, style={}) => (
      <img key={i} src={img.fileUrl} alt="" loading="lazy"
        style={{ ...imgStyle(), ...style }}
        onClick={e => { e.stopPropagation(); if (!selectionMode) { const gi = viewerImages.findIndex(x => x.id === img.id); openPreview(gi >= 0 ? gi : i); } }}
        onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setFileMenu({ file:img, x:e.clientX, y:e.clientY }); }}
        onTouchStart={startFilePress(img)}
        onTouchEnd={endFilePress(img)}
        onTouchCancel={endFilePress(img)}
      />
    );

    if (n === 1) return (
      <div style={{ maxWidth:240 }}>
        {imgCell(images[0], 0, { borderRadius:12, maxHeight:220, width:"100%", objectFit:"cover" })}
      </div>
    );

    if (n === 2) return (
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:2, borderRadius:12, overflow:"hidden", maxWidth:260 }}>
        {images.map((img, i) => (
          <div key={i} style={{ height:140, overflow:"hidden" }}>{imgCell(img, i)}</div>
        ))}
      </div>
    );

    if (n === 3) return (
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gridTemplateRows:"140px 140px", gap:2, borderRadius:12, overflow:"hidden", maxWidth:260 }}>
        <div style={{ gridRow:"1 / 3", overflow:"hidden" }}>{imgCell(images[0], 0, { height:"100%" })}</div>
        {images.slice(1).map((img, i) => (
          <div key={i} style={{ overflow:"hidden" }}>{imgCell(img, i+1)}</div>
        ))}
      </div>
    );

    const shown = images.slice(0, 4);
    const extra = images.length - 4;
    return (
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:2, borderRadius:12, overflow:"hidden", maxWidth:260 }}>
        {shown.map((img, i) => (
          <div key={i} style={{ height:120, overflow:"hidden", position:"relative" }}>
            {imgCell(img, i)}
            {i === 3 && extra > 0 && (
              <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.55)",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:22, fontWeight:800, color:"#fff", cursor:"pointer",
                pointerEvents:"none" }}>
                +{extra}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <>
      <div
        className={`bubble${allSelected ? " bubble-selected" : ""}`}
        style={{
          padding: images.length > 0 ? "4px" : "10px 12px",
          borderRadius:18, borderBottomRightRadius:4,
          maxWidth:"84%", alignSelf:"flex-end", position:"relative",
          WebkitTouchCallout:"none", WebkitUserSelect:"none", userSelect:"none",
          cursor:"pointer",
        }}
        onTouchStart={startGroupPress}
        onTouchEnd={endGroupPress}
        onTouchCancel={endGroupPress}
        onContextMenu={e => {
          e.preventDefault(); e.stopPropagation();
          if (selectionMode) { items.forEach(r => onSelect(r.id)); return; }
          const isPC = window.innerWidth >= 768;
          if (isPC) setGroupMenu({ x:e.clientX, y:e.clientY });
          else      setGroupMenu("sheet");
        }}
        onClick={() => { if (selectionMode && !pressDidLong.current) items.forEach(r => onSelect(r.id)); }}
      >
        {someSelected && (
          <div style={{ position:"absolute", top:6, right:6, zIndex:2,
            width:20, height:20, borderRadius:"50%",
            background:allSelected?"var(--green)":"var(--border2)",
            border:"2px solid #fff", display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:11, color:"#fff", fontWeight:700 }}>
            {allSelected ? "✓" : ""}
          </div>
        )}

        {renderImageGrid()}

        {others.length > 0 && (
          <div style={{ padding:images.length>0?"8px 6px 4px":"0", display:"flex", flexDirection:"column", gap:6 }}>
            {others.map((r, i) => (
              <div key={i}
                style={{ display:"flex", alignItems:"center", gap:10, cursor:"pointer",
                  padding:"6px 4px", borderRadius:10, transition:"background 0.12s" }}
                onClick={e => { e.stopPropagation(); if (!selectionMode) openFile(r); }}
                onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setFileMenu({ file:r, x:e.clientX, y:e.clientY }); }}
                onTouchStart={startFilePress(r)}
                onTouchEnd={endFilePress(r)}
                onTouchCancel={endFilePress(r)}
                onMouseEnter={e => e.currentTarget.style.background="var(--bg3)"}
                onMouseLeave={e => e.currentTarget.style.background="transparent"}
              >
                <div style={{ width:36, height:36, borderRadius:10, flexShrink:0,
                  background:r.type==="pdf"?"var(--red-bg)":r.type==="audio"?"var(--purple-bg)":r.type==="video"?"rgba(59,130,246,0.1)":"var(--bg3)",
                  display:"flex", alignItems:"center", justifyContent:"center", fontSize:17 }}>
                  {r.type==="pdf"?"📕":r.type==="audio"?"🎵":r.type==="video"?"🎬":"📄"}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <p style={{ fontSize:12, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{r.fileName}</p>
                  <p style={{ fontSize:10, color:"var(--text3)" }}>{r.fileSize?(r.fileSize/1024/1024).toFixed(1)+" MB":""}</p>
                </div>
                <button
                  style={{ background:"none", border:"none", padding:"4px 6px", cursor:"pointer", color:"var(--text3)", fontSize:13, borderRadius:6, flexShrink:0 }}
                  onClick={e => { e.stopPropagation(); setFileMenu({ file:r, x:e.clientX, y:e.clientY }); }}
                  onTouchStart={e => e.stopPropagation()}
                >⋯</button>
              </div>
            ))}
          </div>
        )}

        <div style={{ padding:images.length>0?"6px 8px 4px":"4px 0 0" }}>
          {caption && <p style={{ fontSize:13, color:"var(--text2)", marginBottom:4, lineHeight:1.4 }}>{caption}</p>}
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            <span style={{ fontSize:10, color:"var(--text4)", fontWeight:600 }}>📎 {items.length} files</span>
            <span className="bubble-time" style={{ margin:0 }}>{fmt(firstTs)}</span>
          </div>
        </div>
      </div>

      {/* ── Full-screen image viewer ── */}
      {previewIdx !== null && images.length > 0 && (
        <div
          id="img-overlay-active"
          className="img-overlay"
          onClick={zoom > 1 ? undefined : closePreview}
          onTouchStart={onPreviewTouchStart}
          onTouchMove={onPreviewTouchMove}
          onTouchEnd={onPreviewTouchEnd}
          onWheel={onPreviewWheel}
          style={{ flexDirection:"column", justifyContent:"center" }}
        >
          <div style={{ position:"relative", display:"flex", alignItems:"center", justifyContent:"center", width:"100%", height:"100%", overflow:"hidden" }}>
            <img
              src={viewerImages[previewIdx].fileUrl} alt=""
              onClick={onPreviewDoubleTap}
              style={{
                maxWidth:"92%", maxHeight:"82%", objectFit:"contain", borderRadius:8,
                transform: zoom > 1 ? `scale(${zoom})` : `translateX(${swiping ? swipeDelta : 0}px)`,
                transformOrigin: zoom > 1 ? `${zoomOrigin.x}% ${zoomOrigin.y}%` : "center center",
                transition: (swiping||zoom>1) ? "none" : "transform 0.22s cubic-bezier(.4,0,.2,1)",
                userSelect:"none", WebkitUserSelect:"none",
                cursor: zoom > 1 ? "zoom-out" : "zoom-in",
              }}
            />
            {viewerImages.length > 1 && (
              <button onClick={goPrev} style={{ position:"absolute", left:12, top:"50%", transform:"translateY(-50%)", width:38, height:38, borderRadius:"50%", background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", color:"#fff", fontSize:18, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", backdropFilter:"blur(8px)" }}>‹</button>
            )}
            {viewerImages.length > 1 && (
              <button onClick={goNext} style={{ position:"absolute", right:12, top:"50%", transform:"translateY(-50%)", width:38, height:38, borderRadius:"50%", background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", color:"#fff", fontSize:18, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", backdropFilter:"blur(8px)" }}>›</button>
            )}
          </div>

          <button className="img-close" onClick={closePreview}>✕</button>

          {zoom > 1 && (
            <button onClick={e => { e.stopPropagation(); setZoom(1); }}
              style={{ position:"absolute", top:16, left:16, background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", borderRadius:20, color:"#fff", fontSize:12, fontWeight:700, padding:"5px 13px", cursor:"pointer", backdropFilter:"blur(8px)" }}>
              {zoom.toFixed(1)}× · Reset
            </button>
          )}

          {viewerImages.length > 1 && (
            <div style={{ display:"flex", gap:6, justifyContent:"center", position:"absolute", bottom:72, left:0, right:0 }}>
              {viewerImages.map((_, i) => (
                <div key={i} onClick={e => { e.stopPropagation(); setPreviewIdx(i); }}
                  style={{ width:i===previewIdx?20:7, height:7, borderRadius:4, cursor:"pointer",
                    background:i===previewIdx?"#fff":"rgba(255,255,255,0.38)",
                    transition:"all 0.22s cubic-bezier(.4,0,.2,1)" }}/>
              ))}
            </div>
          )}

          {/* Per-image actions bar */}
          <div style={{ position:"absolute", bottom:16, left:0, right:0, display:"flex", justifyContent:"center", gap:10 }}>
            <button className="img-dl"
              onClick={e => { e.stopPropagation(); shareFile(viewerImages[previewIdx]); }}
              style={{ display:"flex", alignItems:"center", gap:6 }}>
              📤 Share
            </button>
            <button className="img-dl"
              onClick={e => { e.stopPropagation(); window.open(viewerImages[previewIdx].fileUrl,"_blank"); }}
              style={{ display:"flex", alignItems:"center", gap:6 }}>
              📥 Download
            </button>
          </div>

          <div style={{ position:"absolute", bottom:72, left:0, right:0, textAlign:"center", color:"rgba(255,255,255,0.75)", fontSize:12, fontWeight:600 }}>
            {viewerImages[previewIdx]?.fileName || ""}
            {viewerImages.length > 1 && <span style={{ marginLeft:8, opacity:0.6 }}>{previewIdx+1} / {viewerImages.length}</span>}
          </div>
        </div>
      )}

      {/* ── Group context menu (PC right-click) ── */}
      {groupMenu && groupMenu !== "sheet" && (
        <GroupContextMenu
          x={groupMenu.x} y={groupMenu.y} items={items}
          isFav={allStarred}
          onClose={() => setGroupMenu(null)}
          onSelectAll={() => items.forEach(r => onSelect(r.id))}
          onFavorite={favoriteGroup}
          onMove={() => setBulkMoveOpen(true)}
          onShare={shareGroup}
          onDownloadAll={downloadAll}
          onDelete={deleteGroup}
          onCopyCaption={caption ? copyCaption : undefined}
        />
      )}

      {/* ── Group action sheet (mobile long-press) ── */}
      {groupMenu === "sheet" && (
        <GroupActionSheet
          items={items}
          isFav={allStarred}
          onClose={() => setGroupMenu(null)}
          onSelectAll={() => items.forEach(r => onSelect(r.id))}
          onFavorite={favoriteGroup}
          onMove={() => { setGroupMenu(null); setBulkMoveOpen(true); }}
          onShare={shareGroup}
          onDownloadAll={downloadAll}
          onDelete={deleteGroup}
          onCopyCaption={caption ? copyCaption : undefined}
        />
      )}

      {/* ── Single-file context menu (PC right-click) ── */}
      {fileMenu && !fileMenu.sheet && (
        <FileContextMenu
          x={fileMenu.x} y={fileMenu.y} file={fileMenu.file}
          isFav={fileMenu.file.isStarred}
          onClose={() => setFileMenu(null)}
          onOpen={() => openFile(fileMenu.file)}
          onDownload={() => downloadFile(fileMenu.file)}
          onShare={() => shareFile(fileMenu.file)}
          onCopy={async () => {
            if (fileMenu.file.type === "image") {
              const ok = await copyImageToClipboard(fileMenu.file.fileUrl);
              showToast(ok ? "✅ Image copied!" : "🔗 URL copied");
            } else {
              navigator.clipboard.writeText(fileMenu.file.fileUrl || "");
              showToast("🔗 Link copied!");
            }
          }}
          onRename={name => renameFile(fileMenu.file, name)}
          onMove={() => { setMoveModal(fileMenu.file); setFileMenu(null); }}
          onFavorite={() => favoriteFile(fileMenu.file)}
          onDelete={() => deleteFile(fileMenu.file)}
        />
      )}

      {/* ── Single-file action sheet (mobile long-press) ── */}
      {fileMenu?.sheet && (
        <FileActionSheet
          file={fileMenu.file}
          isFav={fileMenu.file.isStarred}
          onClose={() => setFileMenu(null)}
          onOpen={() => openFile(fileMenu.file)}
          onDownload={() => downloadFile(fileMenu.file)}
          onShare={() => shareFile(fileMenu.file)}
          onCopy={async () => {
            if (fileMenu.file.type === "image") {
              const ok = await copyImageToClipboard(fileMenu.file.fileUrl);
              showToast(ok ? "✅ Image copied!" : "🔗 URL copied");
            } else {
              navigator.clipboard.writeText(fileMenu.file.fileUrl || "");
              showToast("🔗 Link copied!");
            }
          }}
          onRename={name => renameFile(fileMenu.file, name)}
          onMove={() => { setMoveModal(fileMenu.file); }}
          onFavorite={() => favoriteFile(fileMenu.file)}
          onDelete={() => deleteFile(fileMenu.file)}
        />
      )}

      {/* ── Move single file to topic ── */}
      {moveModal && moveModal !== "group" && (
        <MoveOrCopyModal mode="move" res={moveModal} uid={uid} currentTopicId={topicId}
          onClose={() => setMoveModal(null)}/>
      )}

      {/* ── Bulk move whole group ── */}
      {bulkMoveOpen && (
        <div className="modal-overlay" onClick={() => setBulkMoveOpen(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Move {items.length} files to…</div>
            <BulkMoveTopicList
              uid={uid} currentTopicId={topicId}
              selectedIds={items.map(r => r.id)}
              resources={items}
              onDone={msg => { showToast(msg); setBulkMoveOpen(false); }}
              onClose={() => setBulkMoveOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}
// ── Bulk Move — move multiple selected resources to another topic ─────────────
function BulkMoveTopicList({ uid, currentTopicId, selectedIds, resources, onDone, onClose }) {
  const [topics,  setTopics]  = useState([]);
  const [loading, setLoading] = useState(true);
  const [doing,   setDoing]   = useState(false);
  const [search,  setSearch]  = useState("");

  useEffect(() => {
    getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"))).then(snap => {
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>t.id!==currentTopicId&&!t.isArchived));
      setLoading(false);
    });
  }, []);

  const doMove = async (dest) => {
    setDoing(true);
    const toMove = resources.filter(r => selectedIds.includes(r.id));
    await Promise.all(toMove.map(async r => {
      const { id: _id, createdAt: _ca, ...data } = r;
      await addDoc(collection(db,"users",uid,"topics",dest.id,"resources"), { ...data, createdAt: serverTimestamp() });
      await deleteDoc(doc(db,"users",uid,"topics",currentTopicId,"resources",r.id));
    }));
    await updateDoc(doc(db,"users",uid,"topics",dest.id), {
      resourceCount: increment(toMove.length), updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db,"users",uid,"topics",currentTopicId), {
      resourceCount: increment(-toMove.length), updatedAt: serverTimestamp(),
    });
    onDone(`✅ Moved ${toMove.length} item${toMove.length>1?"s":""} to ${dest.name}`);
  };

  const filtered = topics.filter(t=>t.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <div className="search-box" style={{marginBottom:12}}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input className="search-input" placeholder="Filter topics..." value={search} onChange={e=>setSearch(e.target.value)} autoFocus style={{fontSize:14}}/>
      </div>
      <div style={{overflowY:"auto",maxHeight:"52dvh",margin:"0 -18px",padding:"0 18px"}}>
        {loading && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>Loading…</div>}
        {!loading && filtered.length===0 && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>No other topics</div>}
        {filtered.map(t=>(
          <div key={t.id} className="move-topic-item"
            onClick={()=>!doing&&doMove(t)}
            style={{opacity:doing?0.5:1,cursor:doing?"not-allowed":"pointer"}}>
            <div style={{width:44,height:44,borderRadius:14,background:t.bg||"#E1F5EE",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>
              {t.emoji||"📚"}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <p style={{fontSize:14,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.name}</p>
              <p style={{fontSize:12,color:"var(--text3)"}}>{t.resourceCount||0} resources</p>
            </div>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
          </div>
        ))}
      </div>
      <button className="btn-cancel" style={{width:"100%",marginTop:14}} onClick={onClose}>Cancel</button>
    </>
  );
}

// ── Move / Copy Resource to another topic ────────────────────────────────────
function MoveOrCopyModal({ mode, res, uid, currentTopicId, onClose }) {
  const [topics, setTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [doing, setDoing] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"))).then(snap => {
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>t.id!==currentTopicId&&!t.isArchived&&!t.parentId));
      setLoading(false);
    });
  }, []);

  const filtered = topics.filter(t => t.name.toLowerCase().includes(search.toLowerCase()));

  const doAction = async (destTopic) => {
    setDoing(true);
    try {
      // Build the resource data to copy
      const { id: _id, createdAt: _ca, ...resData } = res;
      await addDoc(collection(db,"users",uid,"topics",destTopic.id,"resources"), {
        ...resData,
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db,"users",uid,"topics",destTopic.id), {
        resourceCount: increment(1), updatedAt: serverTimestamp(),
        lastPreview: resData.type==="text" ? resData.content?.slice(0,50) :
                     resData.type==="link" ? "🔗 "+resData.linkTitle?.slice(0,40) :
                     "📎 "+resData.fileName,
      });
      if (mode === "move") {
        await deleteDoc(doc(db,"users",uid,"topics",currentTopicId,"resources",res.id));
        await updateDoc(doc(db,"users",uid,"topics",currentTopicId), {
          resourceCount: increment(-1), updatedAt: serverTimestamp(),
        });
        showToast("✅ Moved to " + destTopic.name);
      } else {
        showToast("✅ Copied to " + destTopic.name);
      }
      onClose();
    } catch(e) {
      showToast("❌ Failed: " + e.message);
      setDoing(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"82dvh"}}>
        <div className="modal-handle"/>
        <div className="modal-title">{mode==="move" ? "Move to topic" : "Copy to topic"}</div>
        <div className="search-box" style={{marginBottom:12}}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input className="search-input" placeholder="Filter topics..." value={search} onChange={e=>setSearch(e.target.value)} autoFocus style={{fontSize:14}}/>
        </div>
        <div style={{overflowY:"auto",maxHeight:"50dvh",margin:"0 -18px",padding:"0 18px"}}>
          {loading && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>Loading topics…</div>}
          {!loading && filtered.length===0 && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>No other topics found</div>}
          {filtered.map(t => (
            <div key={t.id}
              onClick={()=>!doing&&doAction(t)}
              style={{
                display:"flex", alignItems:"center", gap:13,
                padding:"11px 10px", cursor:doing?"not-allowed":"pointer",
                borderRadius:"var(--r-sm)", transition:"background 0.12s",
                opacity: doing ? 0.6 : 1,
              }}
              onMouseEnter={e=>e.currentTarget.style.background="var(--bg3)"}
              onMouseLeave={e=>e.currentTarget.style.background="transparent"}
            >
              <div style={{width:44,height:44,borderRadius:14,background:t.bg||"#E1F5EE",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>
                {t.emoji||"📚"}
              </div>
              <div style={{flex:1,minWidth:0}}>
                <p style={{fontSize:14,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.name}</p>
                <p style={{fontSize:12,color:"var(--text3)"}}>{t.resourceCount||0} resources</p>
              </div>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
            </div>
          ))}
        </div>
        <button className="btn-cancel" style={{width:"100%",marginTop:14}} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

// ── Resource bubble ───────────────────────────────────────────────────────────
function ResourceBubble({ res, topicId, uid, onDelete, isSelected, onSelect, selectionMode, allImages = [] }) {
  const [showMenu, setShowMenu]   = useState(false);
  const [pcMenu, setPcMenu]       = useState(null);
  const [imgPreview, setImgPreview] = useState(false);
  const [imgScale, setImgScale]     = useState(1);
  const [imgPan, setImgPan]         = useState({ x: 0, y: 0 });
  const [imgIdx, setImgIdx] = useState(0);
  const imgTouchRef                 = useRef({});
  const [editModal, setEditModal] = useState(false);
  const [editText, setEditText]   = useState("");
  const [tagModal, setTagModal]   = useState(false);
  const [ocrLoading, setOcrLoad] = useState(false);
  const [textScanMode, setTextScanMode] = useState(false); // true once OCR words are ready to show as a selectable layer
  const [textScanLoading, setTextScanLoading] = useState(false);
  const [scannedWords, setScannedWords] = useState(null); // [{text, x0,y0,x1,y1}] in the ORIGINAL image's pixel space
  const [scannedImgNaturalSize, setScannedImgNaturalSize] = useState(null); // {w,h} of the image these words belong to
  const cropImgElRef = useRef(null);
  const [moveModal, setMoveModal] = useState(false);   // Fix #9: Move resource
  const [copyModal, setCopyModal] = useState(false);   // Fix #10: Copy resource
  const [swipeX, setSwipeX]      = useState(0);
  const [swiping, setSwiping]    = useState(false);
  const pressTimer = useRef(null);
  const didLong    = useRef(false);
  const touchStartX = useRef(null);
  const touchStartY = useRef(null);

  // Full-image OCR that also keeps per-word positions, so we can lay a selectable
  // text layer over the image afterward (Google-Lens-style select & copy).
  const runOCR = async () => {
    setShowMenu(false);
    setOcrLoad(true);

    if (!navigator.onLine) {
      showToast("❌ OCR needs an internet connection — you appear to be offline");
      setOcrLoad(false);
      return;
    }

    showToast("🔍 Loading OCR engine...");
    let worker = null;
    try {
      const tesseractModule = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js");
      const createWorker = tesseractModule.createWorker || tesseractModule.default?.createWorker;
      if (typeof createWorker !== "function") {
        throw new Error("Tesseract.js failed to load correctly from CDN");
      }
      worker = await createWorker("eng", 1, {
        errorHandler: (err) => console.warn("Tesseract worker warning:", err),
      });
      showToast("🔍 Extracting text...");
      const { data } = await worker.recognize(res.fileUrl);
      const extracted = (data.text || "").trim();
      if (extracted) {
        await navigator.clipboard.writeText(extracted);
        await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",res.id), {
          ocrText: extracted.slice(0, 2000),
        });
        showToast("✅ Text copied! " + extracted.slice(0,30) + (extracted.length>30?"...":""));
      } else {
        showToast("⚠️ No text found in image");
      }
    } catch(e) {
      console.error("OCR failed:", e);
      const msg = String(e?.message || e || "");
      if (msg.includes("fetch") || msg.includes("Network") || msg.includes("Failed to load")) {
        showToast("❌ OCR engine failed to load — check your internet connection and try again");
      } else {
        showToast("❌ OCR failed — try a clearer image or try again");
      }
    } finally {
      if (worker) { try { await worker.terminate(); } catch {} }
      setOcrLoad(false);
    }
  };

  // Opens the full-screen image preview in "scan & select" mode: runs OCR once,
  // keeps the word bounding boxes, and overlays invisible-but-selectable <span>s
  // positioned exactly over each recognized word — so the user can drag-select
  // text on the image the same way they would select text on a webpage, then
  // copy it with the normal OS copy action. No image cropping/canvas involved,
  // so this works regardless of Cloudinary CORS headers.
  const startTextScan = async () => {
    setImgPreview(true);
    setTextScanMode(true);
    setScannedWords(null);
    setTextScanLoading(true);

    if (!navigator.onLine) {
      showToast("❌ Text scan needs an internet connection — you appear to be offline");
      setTextScanLoading(false);
      return;
    }

    let worker = null;
    try {
      showToast("🔍 Scanning text…");
      const tesseractModule = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js");
      const createWorker = tesseractModule.createWorker || tesseractModule.default?.createWorker;
      if (typeof createWorker !== "function") {
        throw new Error("Tesseract.js failed to load correctly from CDN");
      }
      worker = await createWorker("eng", 1, {
        errorHandler: (err) => console.warn("Tesseract worker warning:", err),
      });
      const targetUrl = (allImages[imgIdx] || res).fileUrl;
      const { data } = await worker.recognize(targetUrl);

      const words = (data.words || [])
        .filter(w => w.text && w.text.trim())
        .map(w => ({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));

      // We need the original image's pixel dimensions to scale word boxes onto
      // whatever size the <img> is actually rendered at on screen.
      const naturalSize = await new Promise(resolve => {
        const probe = new Image();
        probe.onload = () => resolve({ w: probe.naturalWidth, h: probe.naturalHeight });
        probe.onerror = () => resolve(null);
        probe.src = targetUrl;
      });

      setScannedWords(words);
      setScannedImgNaturalSize(naturalSize);
      if (words.length === 0) showToast("⚠️ No text found in this image");
      else showToast("✅ Drag over the text to select, then copy");
    } catch(e) {
      console.error("Text scan failed:", e);
      showToast("❌ Couldn't scan this image — try again");
      setTextScanMode(false);
    } finally {
      if (worker) { try { await worker.terminate(); } catch {} }
      setTextScanLoading(false);
    }
  };

  const endPress = () => { clearTimeout(pressTimer.current); pressTimer.current = null; };

  // Fix #4 #6: Long press opens custom context menu, not Google Search
  const startPress = e => {
    // Prevent browser's default long press behavior (text selection, callout)
    if (["IMG","A","BUTTON","VIDEO","AUDIO","INPUT","TEXTAREA"].includes(e.target.tagName)) return;
    if (e.touches.length > 1) return; 
    touchStartX.current = e.touches?.[0]?.clientX ?? null;
    touchStartY.current = e.touches?.[0]?.clientY ?? null;
    didLong.current = false;
    pressTimer.current = setTimeout(() => {
      didLong.current = true;
      haptic("medium");
      selectionMode ? onSelect(res.id) : setShowMenu(true);
    }, 500);
  };

  const onTouchMoveSwipe = e => {
    if (touchStartX.current === null) return;
    const dx = e.touches[0].clientX - touchStartX.current;
    const dy = e.touches[0].clientY - touchStartY.current;
    if (Math.abs(dy) > Math.abs(dx)) { endPress(); return; }
    clearTimeout(pressTimer.current);
    if (dx < -10) { setSwiping(true); setSwipeX(Math.max(dx, -80)); }
    else if (dx > 0 && swiping) { setSwipeX(0); setSwiping(false); }
  };

  const endSwipe = () => {
    clearTimeout(pressTimer.current);
    pressTimer.current = null;
    if (swipeX < -90) { onDelete([res.id]); }
    else { setSwipeX(0); setSwiping(false); }
    touchStartX.current = null;
    touchStartY.current = null;
  };

  const handleClick = () => { if (didLong.current) return; if (selectionMode) onSelect(res.id); };

  const upd = data => updateDoc(doc(db,"users",uid,"topics",topicId,"resources",res.id), data);

  const shareResource = async () => {
    const d = res.type==="text" ? { text:res.content, title:"Note from Chatself" }
            : res.type==="link" ? { url:res.content, title:res.linkTitle||"Link" }
            : res.fileUrl       ? { url:res.fileUrl, title:res.fileName||"File" }
            : null;
    if (!d) return;
    if (navigator.share && (d.text||d.url)) { try { await navigator.share(d); } catch {} }
    else { navigator.clipboard.writeText(d.url||d.text||""); showToast("📋 Copied!"); }
    setShowMenu(false);
  };

  // Auto-retry for stuck links — fires once when linkPreviewDone is still false
  // Runs at ResourceBubble top level so it follows Rules of Hooks
  // isStuckLink: true when preview hasn't been fetched yet
  // Catches both old saves (title===URL) and new saves (title===domain)

  useEffect(() => {
  if (!imgPreview) return;
  const h = (e) => {
    if (e.key === "Escape") { setImgPreview(false); setImgScale(1); setImgPan({x:0,y:0}); }
    if (e.key === "ArrowRight" && imgScale <= 1) setImgIdx(i => { if (i+1 >= allImages.length) return i; setImgScale(1); setImgPan({x:0,y:0}); return i+1; });
    if (e.key === "ArrowLeft"  && imgScale <= 1) setImgIdx(i => { if (i-1 < 0) return i; setImgScale(1); setImgPan({x:0,y:0}); return i-1; });
  };
  window.addEventListener("keydown", h);
  return () => window.removeEventListener("keydown", h);
}, [imgPreview, imgScale, allImages.length]);
  const isStuckLink = res.type === "link" && res.linkPreviewDone === false;

  useEffect(() => {
    if (!isStuckLink) return;
    let cancelled = false;
    const linkDomain = (() => { try { return new URL(res.content).hostname.replace("www.",""); } catch { return ""; } })();
    const retry = async () => {
      try {
        const p = await getLinkPreview(res.content);
        if (cancelled) return;
        let title = (p && !p.failed && p.title) ? p.title : linkDomain || res.content;
        // Upgrade YouTube title
        if (p?._ytVideoId) {
          const ytTitle = await getYouTubeTitle(p._ytVideoId).catch(() => null);
          if (ytTitle) title = ytTitle;
        }
        await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), {
          linkTitle:       title,
          linkDescription: p?.description || "",
          linkImage:       p?.image || "",
          linkDomain:      p?.domain || linkDomain,
          linkPreviewDone: true,
        });
      } catch {
        try {
          await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), {
            linkPreviewDone: true,
            linkTitle: (() => { try { return new URL(res.content).hostname.replace("www.",""); } catch { return res.content; } })(),
          });
        } catch {}
      }
    };
    retry();
    return () => { cancelled = true; };
  }, [res.id, isStuckLink]);

  const body = () => {
    if (res.type==="text") {
      return (
        <div className="bubble-text bubble-markdown">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkBreaks]}
            components={{
              pre({ children, ...props }) {
                const codeEl = Array.isArray(children) ? children[0] : children;
                const lang = /language-(\w+)/.exec(codeEl?.props?.className || "")?.[1] || "";
                return (
                  <div>
                    {lang && <div className="md-code-lang">{lang}</div>}
                    <pre {...props}>{children}</pre>
                  </div>
                );
              },
            }}
          >
            {res.content}
          </ReactMarkdown>
        </div>
      );
    }

    if (res.type==="image") {
      return (
        <div className="bubble-img">
          <div style={{position:"relative",display:"inline-block",maxWidth:"100%"}}>
            <img
              src={res.fileUrl} alt="" loading="lazy"
              onClick={() => { if (!selectionMode) { const idx = allImages.findIndex(x=>x.id===res.id); setImgIdx(idx>=0?idx:0); setImgPreview(true); } }}
              onLoad={e=>{ e.target.style.filter="none"; e.target.style.transform="scale(1)"; }}
              onError={e=>{ e.target.style.filter="none"; e.target.style.transform="scale(1)"; }}
              style={{
                cursor: selectionMode ? "pointer" : "zoom-in",
                display: "block",
                filter: "blur(6px)",
                transform: "scale(1.02)",
                transition: "filter 0.4s ease, transform 0.4s ease",
              }}
            />
          </div>
          {res.caption && <p className="bubble-caption">{res.caption}</p>}
        </div>
      );
    }

    if (res.type==="video") return (
      <div style={{maxWidth:280}}>
        <video
          src={res.fileUrl} controls preload="metadata"
          style={{width:"100%",borderRadius:12,display:"block",background:"#000",maxHeight:220}}
          onClick={e=>e.stopPropagation()}
        />
        {res.caption && <p className="bubble-caption">{res.caption}</p>}
        <p style={{fontSize:11,color:"var(--text4)",marginTop:4,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{res.fileName}</p>
      </div>
    );

    // Fix #2: Custom audio player with controls, duration, progress
    if (res.type==="audio") return <AudioPlayerBubble res={res} />;

    if (res.type==="pdf"||res.type==="file") return (
      <div>
        <div className="bubble-file" onClick={() => { if (!selectionMode) window.open(res.fileUrl,"_blank","noopener,noreferrer"); }}>
          <div className={`file-icon-wrap${res.type==="pdf"?" pdf":""}`}>{res.type==="pdf"?"📕":"📄"}</div>
          <div className="file-info">
            <p>{res.fileName}</p>
            <span>{res.fileSize?(res.fileSize/1024/1024).toFixed(1)+" MB":""} · tap to open</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round" style={{flexShrink:0}}>
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </div>
        {res.caption && <p className="bubble-caption" style={{padding:"6px 6px 2px"}}>{res.caption}</p>}
      </div>
    );

    if (res.type==="link") {
      const domain = res.linkDomain || (()=>{ try { return new URL(res.content).hostname.replace("www.",""); } catch { return ""; } })();
      // hasPreview: real title exists (not just domain or raw URL)
      const domainShort = domain; // e.g. "youtube.com"
      const hasRealTitle = res.linkTitle &&
        res.linkTitle !== res.content &&
        res.linkTitle !== domainShort &&
        res.linkTitle.length > domainShort.length + 2;

      // What to show as title:
      //   1. Real title if fetched
      //   2. Domain while still loading (never blank)
      //   3. Truncated URL as last resort
      const displayTitle = hasRealTitle
        ? res.linkTitle
        : (domainShort || res.content.slice(0,60));

      const stillLoading = isStuckLink;

      return (
        <div className="bubble-link" onClick={() => { if (!selectionMode) window.open(res.content,"_blank"); }}>
          {res.linkImage && (
            <img src={res.linkImage} alt="" className="link-img"
              onError={e => { e.target.style.display="none"; }}
            />
          )}
          <div className="link-chip">🔗 {domainShort || "link"}</div>
          <div className="link-title">{displayTitle}</div>
          {res.linkDescription && <div className="link-desc">{res.linkDescription.slice(0,120)}</div>}
          {stillLoading && (
            <div style={{display:"flex",alignItems:"center",gap:5,marginTop:6}}>
              <div style={{
                width:11,height:11,borderRadius:"50%",
                border:"1.5px solid var(--border2)",
                borderTopColor:"var(--green)",
                animation:"spin 0.7s linear infinite",
                flexShrink:0,
              }}/>
              <span style={{fontSize:10,color:"var(--text4)",fontWeight:500}}>Fetching preview…</span>
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  return (
    <>
      <div style={{position:"relative",alignSelf:"flex-end",maxWidth:"84%"}}>
        {/* Swipe-to-delete red reveal */}
        {swiping && (
          <div style={{
            position:"absolute", right:0, top:0, bottom:0,
            width:Math.abs(swipeX), background:"var(--red)",
            borderRadius:18, display:"flex", alignItems:"center", justifyContent:"center",
            overflow:"hidden",
          }}>
            {Math.abs(swipeX) > 40 && <span style={{fontSize:18,color:"#fff"}}>🗑️</span>}
          </div>
        )}
      <div
        className={`bubble${res.isStarred?" bubble-starred":""}${res.isPinned?" bubble-pinned":""}${isSelected?" bubble-selected":""}`}
        style={{
          ...(isSelected?{outline:"2px solid var(--green)",outlineOffset:2,background:"var(--green-bg)"}:{}),
          transform: swiping ? `translateX(${swipeX}px)` : "translateX(0)",
          transition: swiping ? "none" : "transform 0.25s cubic-bezier(.4,0,.2,1)",
          maxWidth:"100%",
        }}
        onClick={handleClick}
        onContextMenu={e=>{
          e.preventDefault();
          e.stopPropagation(); // Fix #4: Stop browser from doing anything else
          if (selectionMode) { onSelect(res.id); return; }
          const isPC = window.innerWidth >= 768;
          if (isPC) setPcMenu({ x: e.clientX, y: e.clientY });
          else setShowMenu(true);
        }}
        onTouchStart={startPress}
        onTouchMove={onTouchMoveSwipe}
        onTouchEnd={endSwipe}
        onTouchCancel={endPress}
        // Fix #4: Prevent callout and selection on touch
        style={{
          ...(isSelected?{outline:"2px solid var(--green)",outlineOffset:2,background:"var(--green-bg)"}:{}),
          transform: swiping ? `translateX(${swipeX}px)` : "translateX(0)",
          transition: swiping ? "none" : "transform 0.25s cubic-bezier(.4,0,.2,1)",
          maxWidth:"100%",
          WebkitTouchCallout: "none",
          WebkitUserSelect: "none",
          userSelect: "none",
        }}
      >
        {isSelected && (
          <div style={{position:"absolute",top:6,right:6,width:20,height:20,borderRadius:"50%",background:"var(--green)",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontSize:11,fontWeight:700,zIndex:1}}>✓</div>
        )}
        {(res.isStarred||res.isPinned) && (
          <div className="bubble-badge-row">
            {res.isPinned && <span className="bubble-badge">📌 Pinned</span>}
            {res.isStarred && <span className="bubble-badge">⭐ Starred</span>}
          </div>
        )}
        {body()}
        {res.tags?.length>0 && (
          <div className="tag-row">
            {res.tags.map(tag=>(
              <span key={tag} className="tag-chip" onClick={e=>{e.stopPropagation();upd({tags:res.tags.filter(t=>t!==tag)})}}>{tag} ✕</span>
            ))}
          </div>
        )}
        <span className="bubble-time">{timeStr(res.createdAt)}</span>
      </div>
      </div>

      {/* Fix #6: Custom long-press context menu — no browser interference */}
      {showMenu && (
        <div className="modal-overlay" onClick={()=>setShowMenu(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <p style={{fontSize:13,color:"var(--text3)",textAlign:"center",marginBottom:12,padding:"0 4px"}}>
              {(res.type==="text"||res.type==="link")
                ? res.content?.slice(0,50)+(res.content?.length>50?"...":"")
                : res.fileName||"Resource"}
            </p>
            <div className="menu-list">
              <div className="menu-item" onClick={()=>{onSelect(res.id);setShowMenu(false);}}>
                <div className="menu-item-icon">☑️</div> Select
              </div>
              {(res.type==="text"||res.type==="link") && (
                <div className="menu-item" onClick={()=>{setEditText(res.content);setEditModal(true);setShowMenu(false);}}>
                  <div className="menu-item-icon">✏️</div> Edit
                </div>
              )}
              <div className="menu-item" onClick={()=>{setShowMenu(false);setMoveModal(true);}}>
                <div className="menu-item-icon">📂</div> Move to topic
              </div>
              <div className="menu-item" onClick={()=>{setShowMenu(false);setCopyModal(true);}}>
                <div className="menu-item-icon">📋</div> Copy to topic
              </div>
              <div className="menu-item" onClick={()=>{setShowMenu(false);setTagModal(true);}}>
                <div className="menu-item-icon">🏷️</div> Add tag
              </div>
              <div className="menu-item" onClick={()=>{upd({isStarred:!res.isStarred});setShowMenu(false);showToast(res.isStarred?"Star removed":"⭐ Starred!");}}>
                <div className="menu-item-icon">{res.isStarred?"💔":"⭐"}</div> {res.isStarred?"Remove star":"Star this"}
              </div>
              <div className="menu-item" onClick={()=>{upd({isPinned:!res.isPinned});setShowMenu(false);showToast(res.isPinned?"Unpinned":"📌 Pinned!");}}>
                <div className="menu-item-icon">📌</div> {res.isPinned?"Unpin":"Pin to top"}
              </div>
              {res.type==="text" && (
                <div className="menu-item" onClick={()=>{navigator.clipboard.writeText(res.content);setShowMenu(false);showToast("✅ Copied!");}}>
                  <div className="menu-item-icon">📋</div> Copy text
                </div>
              )}
              {res.type==="link" && (
                <div className="menu-item" onClick={()=>{navigator.clipboard.writeText(res.content);setShowMenu(false);showToast("🔗 Link copied!");}}>
                  <div className="menu-item-icon">🔗</div> Copy link
                </div>
              )}
              {res.type==="image" && (
                <>
                  <div className="menu-item" onClick={async()=>{setShowMenu(false);const ok=await copyImageToClipboard(res.fileUrl);showToast(ok?"✅ Image copied!":"🔗 URL copied");}}>
                    <div className="menu-item-icon">📋</div> Copy image
                  </div>
                  <div className="menu-item" onClick={()=>{navigator.clipboard.writeText(res.fileUrl);setShowMenu(false);showToast("🔗 Link copied!");}}>
                    <div className="menu-item-icon">🔗</div> Copy link
                  </div>
                </>
              )}
              {(res.type==="pdf"||res.type==="file"||res.type==="audio"||res.type==="video") && (
                <div className="menu-item" onClick={()=>{navigator.clipboard.writeText(res.fileUrl||"");setShowMenu(false);showToast("🔗 Link copied!");}}>
                  <div className="menu-item-icon">🔗</div> Copy link
                </div>
              )}
              {res.type==="image" && (
                <div className="menu-item" onClick={runOCR} style={{opacity:ocrLoading?0.5:1}}>
                  <div className="menu-item-icon">🔍</div> {ocrLoading?"Extracting...":"Copy all text in image"}
                </div>
              )}
              {res.type==="image" && (
                <div className="menu-item" onClick={()=>{setShowMenu(false);startTextScan();}}>
                  <div className="menu-item-icon">🔎</div> Scan & select text
                </div>
              )}
              <div className="menu-item" onClick={shareResource}>
                <div className="menu-item-icon">📤</div> Share
              </div>
              {res.fileUrl && (
                <div className="menu-item" onClick={()=>{downloadFile(res.fileUrl,res.fileName||"file");showToast("⬇️ Opening...");setShowMenu(false);}}>
                  <div className="menu-item-icon">📥</div> Download
                </div>
              )}
              {res.type==="link" && (
                <div className="menu-item" onClick={()=>{window.open(res.content,"_blank");setShowMenu(false);}}>
                  <div className="menu-item-icon">🌐</div> Open link
                </div>
              )}
              <div className="menu-item menu-danger" onClick={()=>{onDelete([res.id]);setShowMenu(false);}}>
                <div className="menu-item-icon">🗑️</div> Delete
              </div>
            </div>
          </div>
        </div>
      )}

      {imgPreview && (
        <div
          className="img-overlay"
          id="img-overlay-single"
          ref={el => {
            if (el) {
              el._wheelHandler = el._wheelHandler || ((e) => {
                e.preventDefault();
                setImgScale(prev => {
                  const next = Math.min(Math.max(prev - e.deltaY * 0.003, 1), 5);
                  if (next === 1) setImgPan({ x: 0, y: 0 });
                  return next;
                });
              });
              el.addEventListener("wheel", el._wheelHandler, { passive: false });
            }
          }}
          onClick={e => {
            if (imgScale <= 1) { setImgPreview(false); setImgScale(1); setImgPan({ x:0, y:0 }); }
          }}
          onTouchStart={e => {
            const t = imgTouchRef.current;
            if (e.touches.length === 2) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              t.pinchDist = Math.hypot(dx, dy);
              t.pinchScale = imgScale;
              t.lastTap = 0;
            } else if (e.touches.length === 1) {
              t.dragStart = { x: e.touches[0].clientX - imgPan.x, y: e.touches[0].clientY - imgPan.y };
              t.swipeStartX = e.touches[0].clientX;
              t.swipeDx = 0;
              t.moved = false;
              // double tap
              const now = Date.now();
              if (now - (t.lastTap || 0) < 300) {
                e.preventDefault();
                if (imgScale > 1) { setImgScale(1); setImgPan({ x:0, y:0 }); }
                else { setImgScale(2.5); }
                t.lastTap = 0;
              } else {
                t.lastTap = now;
              }
            }
          }}
          onTouchMove={e => {
            e.preventDefault();
            const t = imgTouchRef.current;
            if (e.touches.length === 1 && imgScale <= 1 && t.dragStart) {
              t.swipeDx = e.touches[0].clientX - (t.swipeStartX || e.touches[0].clientX);
            }
            if (e.touches.length === 2 && t.pinchDist) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              const dist = Math.hypot(dx, dy);
              const next = Math.min(Math.max(t.pinchScale * (dist / t.pinchDist), 1), 5);
              setImgScale(next);
              if (next === 1) setImgPan({ x:0, y:0 });
            } else if (e.touches.length === 1 && imgScale > 1 && t.dragStart) {
              t.moved = true;
              setImgPan({
                x: e.touches[0].clientX - t.dragStart.x,
                y: e.touches[0].clientY - t.dragStart.y,
              });
            }
          }}
          onTouchEnd={e => {
            const t = imgTouchRef.current;
            if (e.touches.length === 0 && imgScale <= 1 && t.swipeDx !== undefined) {
              if (t.swipeDx < -60 && imgIdx < allImages.length - 1) {
                setImgIdx(i => i + 1); setImgScale(1); setImgPan({x:0,y:0});
              } else if (t.swipeDx > 60 && imgIdx > 0) {
                setImgIdx(i => i - 1); setImgScale(1); setImgPan({x:0,y:0});
              } else if (!t.moved && imgScale <= 1) {
                // single tap = close
              }
            }
            t.pinchDist = null; t.moved = false; t.swipeDx = undefined;
          }}
          style={{ touchAction: "none" }}
        >
          <img
            ref={cropImgElRef}
            src={(allImages[imgIdx]||res).fileUrl} alt=""
            onClick={e => e.stopPropagation()}
            style={{
              maxWidth: "92%", maxHeight: "82%",
              objectFit: "contain", borderRadius: 6,
              transform: textScanMode ? "none" : `scale(${imgScale}) translate(${imgPan.x / imgScale}px, ${imgPan.y / imgScale}px)`,
              transition: imgTouchRef.current.pinchDist ? "none" : "transform 0.2s cubic-bezier(.4,0,.2,1)",
              userSelect: "none", WebkitUserSelect: "none",
              cursor: textScanMode ? "text" : (imgScale > 1 ? "grab" : "zoom-in"),
            }}
          />

          {/* Selectable text layer — invisible spans positioned exactly over each
              recognized word, so the browser's native text selection/copy works
              directly on top of the image. This is what makes it behave like
              Google Lens's "select text" mode instead of a manual crop tool. */}
          {textScanMode && (
            <div
              style={{
                position:"absolute", inset:0,
                display:"flex", alignItems:"center", justifyContent:"center",
                zIndex:5, pointerEvents: textScanLoading ? "none" : "auto",
              }}
            >
              {textScanLoading && (
                <div style={{ color:"#fff", fontSize:14, fontWeight:600, background:"rgba(0,0,0,0.5)", padding:"10px 18px", borderRadius:20 }}>
                  🔍 Scanning…
                </div>
              )}

              {!textScanLoading && scannedWords && cropImgElRef.current && scannedImgNaturalSize && (() => {
                const imgEl = cropImgElRef.current;
                const renderedW = imgEl.clientWidth;
                const renderedH = imgEl.clientHeight;
                const scaleX = renderedW / scannedImgNaturalSize.w;
                const scaleY = renderedH / scannedImgNaturalSize.h;
                // Small hit-slop so the selectable area is a bit larger than the tight
                // OCR bounding box — this fixes imprecise double-tap-to-select-word,
                // since a tap that's a few px off the exact glyph edge still lands
                // inside the span instead of falling through to the wrapper.
                const PAD = 3;
                return (
                  <div
                    style={{ position:"relative", width:renderedW, height:renderedH, touchAction:"auto" }}
                    onClick={e => e.stopPropagation()}
                  >
                    {scannedWords.map((w, i) => (
                      <span
                        key={i}
                        style={{
                          position:"absolute",
                          left: w.x0 * scaleX - PAD,
                          top: w.y0 * scaleY - PAD,
                          width: (w.x1 - w.x0) * scaleX + PAD * 2,
                          height: (w.y1 - w.y0) * scaleY + PAD * 2,
                          fontSize: Math.max(8, (w.y1 - w.y0) * scaleY * 0.85),
                          lineHeight: 1,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: "transparent",
                          background: "rgba(255,255,0,0.18)",
                          borderRadius: 2,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          cursor: "text",
                          userSelect: "text",
                          WebkitUserSelect: "text",
                          touchAction: "auto",
                        }}
                      >{w.text}</span>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Text-scan mode action bar */}
          {textScanMode ? (
            <div style={{ position:"absolute", bottom:16, left:0, right:0, display:"flex", justifyContent:"center", gap:10, zIndex:6 }}>
              <button onClick={e => { e.stopPropagation(); setTextScanMode(false); setScannedWords(null); }}
                style={{ padding:"9px 18px", borderRadius:20, border:"1px solid rgba(255,255,255,0.3)", background:"rgba(0,0,0,0.4)", color:"#fff", fontSize:13, fontWeight:600, cursor:"pointer" }}>
                Done
              </button>
              {!textScanLoading && scannedWords?.length > 0 && (
                <button onClick={async e => {
                    e.stopPropagation();
                    const all = scannedWords.map(w => w.text).join(" ");
                    await navigator.clipboard.writeText(all);
                    showToast("✅ Copied all scanned text!");
                  }}
                  style={{ padding:"9px 18px", borderRadius:20, border:"none", background:"var(--green)", color:"#fff", fontSize:13, fontWeight:700, cursor:"pointer" }}>
                  📋 Copy All
                </button>
              )}
            </div>
          ) : (
            <button className="img-close" onClick={() => { setImgPreview(false); setImgScale(1); setImgPan({ x:0, y:0 }); }}>✕</button>
          )}
          {imgScale > 1 && !textScanMode && (
            <button onClick={e => { e.stopPropagation(); setImgScale(1); setImgPan({ x:0, y:0 }); }}
              style={{ position:"absolute", top:16, left:16, background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", borderRadius:20, color:"#fff", fontSize:12, fontWeight:700, padding:"5px 13px", cursor:"pointer" }}>
              {imgScale.toFixed(1)}× · Reset
            </button>
          )}
          {!textScanMode && (
            <button onClick={e => { e.stopPropagation(); startTextScan(); }}
              style={{ position:"absolute", top:16, right:16, background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", borderRadius:20, color:"#fff", fontSize:12, fontWeight:700, padding:"5px 13px", cursor:"pointer" }}>
              🔎 Select Text
            </button>
          )}
          {allImages.length > 1 && (
            <div style={{ position:"absolute", bottom:72, left:0, right:0, display:"flex", gap:6, justifyContent:"center" }}>
              {allImages.map((_, i) => (
                <div key={i} onClick={e => { e.stopPropagation(); setImgIdx(i); setImgScale(1); setImgPan({x:0,y:0}); }}
                  style={{ width:i===imgIdx?20:7, height:7, borderRadius:4, cursor:"pointer",
                    background:i===imgIdx?"#fff":"rgba(255,255,255,0.38)",
                    transition:"all 0.22s" }}/>
              ))}
            </div>
          )}
          <button className="img-dl" onClick={e => { e.stopPropagation(); downloadFile(res.fileUrl, res.fileName||"image.jpg"); showToast("⬇️ Downloading..."); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Download
          </button>
        </div>
      )}

      {pcMenu && (
        <PcContextMenu
          x={pcMenu.x} y={pcMenu.y} res={res}
          onClose={() => setPcMenu(null)}
          onSelect={() => onSelect(res.id)}
          onEdit={() => { setEditText(res.content); setEditModal(true); }}
          onStar={() => { upd({isStarred:!res.isStarred}); showToast(res.isStarred?"Star removed":"⭐ Starred!"); }}
          onPin={() => { upd({isPinned:!res.isPinned}); showToast(res.isPinned?"Unpinned":"📌 Pinned!"); }}
          onMove={() => { setMoveModal(true); }}
          onCopy={() => { setCopyModal(true); }}
          onCopyText={() => { navigator.clipboard.writeText(res.content); showToast("✅ Copied!"); }}
          onTag={() => { setTagModal(true); }}
          onCopyImg={async() => { const ok=await copyImageToClipboard(res.fileUrl); showToast(ok?"✅ Image copied!":"🔗 URL copied"); }}
          onShare={() => {
            const d = res.type==="text"?{text:res.content}:res.type==="link"?{url:res.content}:{url:res.fileUrl};
            if (navigator.share&&(d.text||d.url)) navigator.share(d).catch(()=>{});
            else { navigator.clipboard.writeText(d.url||d.text||""); showToast("📋 Copied!"); }
          }}
          onDownload={() => { downloadFile(res.fileUrl, res.fileName||"file"); showToast("⬇️ Opening..."); }}
          onDelete={() => onDelete([res.id])}
          onOpenLink={() => window.open(res.content, "_blank")}
          onCopyCaption={() => { navigator.clipboard.writeText(res.caption); showToast("📋 Caption copied!"); }}
        />
      )}

      {tagModal && (
        <TagModal
          existingTags={res.tags||[]}
          onAdd={tag => { upd({tags:[...(res.tags||[]).filter(x=>x!==tag),tag]}); showToast("🏷️ Tag added"); }}
          onClose={()=>setTagModal(false)}
        />
      )}

      {moveModal && (
        <MoveOrCopyModal mode="move" res={res} uid={uid} currentTopicId={topicId}
          onClose={()=>setMoveModal(false)}/>
      )}
      {copyModal && (
        <MoveOrCopyModal mode="copy" res={res} uid={uid} currentTopicId={topicId}
          onClose={()=>setCopyModal(false)}/>
      )}

      {editModal && (
        <div className="modal-overlay" onClick={()=>setEditModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Edit</div>
            <textarea className="modal-input" value={editText} onChange={e=>setEditText(e.target.value)} autoFocus rows={4}
              onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();upd({content:editText.trim()});setEditModal(false);showToast("✅ Saved");}}}
            />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setEditModal(false)}>Cancel</button>
              <button className="btn-create" disabled={!editText.trim()} onClick={()=>{upd({content:editText.trim()});setEditModal(false);showToast("✅ Saved");}}>Save</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Main Topic ────────────────────────────────────────────────────────────────
export default function Topic() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate   = useNavigate();
  const location   = useLocation();
  const uid        = auth.currentUser?.uid;

  const [resources,    setResources]  = useState([]);
  const [resourcesLoading, setResLoad] = useState(true);
  const [text,         setText]       = useState("");
  const [uploading,    setUploading]  = useState(false);
  const [uploadProgress, setProgress] = useState(0);
  const [uploadLabel,  setLabel]      = useState("");
  const [activeTag,    setActiveTag]  = useState(null);
  const [pinnedModal,  setPinnedModal]= useState(false);
  const [pendingFiles, setPending]    = useState([]);
  const [uploadQuality,setQuality]    = useState("hd");
  const [isRecording,  setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const recordChunksRef  = useRef([]);
  const recordTimerRef   = useRef(null);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      recordChunksRef.current = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) recordChunksRef.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        clearInterval(recordTimerRef.current);
        const blob = new Blob(recordChunksRef.current, { type: mimeType });
        const ext = mimeType === "audio/webm" ? "webm" : "m4a";
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mimeType });
        setIsRecording(false);
        setRecordSeconds(0);
        if (blob.size > 0) handleFiles([file]);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => setRecordSeconds(s => s + 1), 1000);
    } catch (e) {
      showToast("❌ Microphone access denied or unavailable");
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
  };

  const cancelRecording = () => {
    if (mediaRecorderRef.current) {
      recordChunksRef.current = [];
      mediaRecorderRef.current.onstop = () => {
        mediaRecorderRef.current?.stream?.getTracks?.().forEach(t => t.stop());
      };
      mediaRecorderRef.current.stop();
    }
    clearInterval(recordTimerRef.current);
    setIsRecording(false);
    setRecordSeconds(0);
  };

  const fmtRecordTime = (s) => `${Math.floor(s/60)}:${(s%60).toString().padStart(2,"0")}`;
  const [selectedIds,  setSelected]   = useState(new Set());
  const [bulkDelModal, setBulkDel]   = useState(false);
  const [bulkMoveModal,setBulkMove]  = useState(false);
  const [bulkTagModal, setBulkTag]   = useState(false);
  const [inputPreview, setInputPreview] = useState(null);
  const [inputPreviewLoading, setInputPreviewLoading] = useState(false);
  const previewDebounceRef = useRef(null);
  const lastPreviewUrl = useRef(null);

  const bottomRef  = useRef(null);
  const fileRef    = useRef(null);

  const { containerRef: feedRef, pullProps, PullIndicator } = usePullToRefresh(() => {
    return new Promise(r => setTimeout(r, 600));
  });
  const textareaRef = useRef(null);
  const isFirst    = useRef(true);
  const selMode    = selectedIds.size > 0;

  const scrollToBottom = useCallback((behavior = "instant") => {
    let tries = 0;
    const attempt = () => {
      if (bottomRef.current) {
        bottomRef.current.scrollIntoView({ behavior, block: "end" });
        if (behavior === "instant") setTimeout(() => bottomRef.current?.scrollIntoView({ behavior:"instant", block:"end" }), 120);
      } else if (tries++ < 30) {
        requestAnimationFrame(attempt);
      }
    };
    requestAnimationFrame(attempt);
  }, []);

  const scrollToResource = useCallback(id => {
    let tries = 0;
    const go = () => {
      const el = document.getElementById(`res-${id}`);
      if (el) {
        el.scrollIntoView({ behavior:"smooth", block:"center" });
        el.style.transition = "background 0.4s";
        el.style.background = "var(--green-bg)";
        setTimeout(() => { el.style.background = ""; }, 1800);
      } else if (tries++ < 12) setTimeout(go, 200);
    };
    setTimeout(go, 80);
  }, []);

  // Fix #10: Real-time Firebase listener
  useEffect(() => {
    if (!uid||!topicId) return;
    isFirst.current = true;
    const q = query(collection(db,"users",uid,"topics",topicId,"resources"), orderBy("createdAt","asc"));
    return onSnapshot(q, snap => {
      const docs = snap.docs.map(d => ({ id:d.id, ...d.data() }));
      setResources(docs);
      setResLoad(false);

      setTimeout(() => {
        if (isFirst.current) {
          isFirst.current = false;
          const scrollTo = new URLSearchParams(location.search).get("scroll");
          if (scrollTo) scrollToResource(scrollTo);
          else scrollToBottom("instant");
        } else {
          if (snap.docChanges().some(c => c.type === "added")) scrollToBottom("smooth");
        }
      }, 50);
    });
  }, [topicId, uid, scrollToBottom, scrollToResource]);

  useEffect(() => {
    const id = new URLSearchParams(location.search).get("scroll");
    if (id) scrollToResource(id);
  }, [location.search, scrollToResource]);

  useEffect(() => {
  const trimmed = text.trim();
  const isUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://");
  if (!isUrl) { setInputPreview(null); setInputPreviewLoading(false); return; }
  if (trimmed === lastPreviewUrl.current) return;
  clearTimeout(previewDebounceRef.current);
  setInputPreviewLoading(true);
  previewDebounceRef.current = setTimeout(async () => {
    lastPreviewUrl.current = trimmed;
    try {
      const p = await getLinkPreview(trimmed);
      const domain = (() => { try { return new URL(trimmed).hostname.replace("www.",""); } catch { return ""; } })();
      let title = (p && !p.failed && p.title) ? p.title : domain;
      if (p?._ytVideoId) { const yt = await getYouTubeTitle(p._ytVideoId).catch(()=>null); if (yt) title = yt; }
      setInputPreview({ ...p, title, domain: p?.domain || domain });
    } catch {}
    setInputPreviewLoading(false);
  }, 700);
  return () => clearTimeout(previewDebounceRef.current);
}, [text]);
  useEffect(() => {
    const h = e => scrollToResource(e.detail.id);
    window.addEventListener("chatself:scrollTo", h);
    return () => window.removeEventListener("chatself:scrollTo", h);
  }, [scrollToResource]);

  

  const updateMeta = async preview => {
    try {
      await updateDoc(doc(db,"users",uid,"topics",topicId), {
        lastPreview:preview, updatedAt:serverTimestamp(), resourceCount:increment(1)
      });
    } catch {}
  };

  // ── Send text/link ──────────────────────────────────────────────────────────
  const sendText = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    flushSync(() => setText(""));
    setInputPreview(null);
    lastPreviewUrl.current = null;
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.setSelectionRange(0, 0);
    }
    const isLink = trimmed.startsWith("http://")||trimmed.startsWith("https://");
    if (isLink) {
      const ref = await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type:"link", content:trimmed,
        linkTitle:(()=>{try{return new URL(trimmed).hostname.replace("www.","");}catch{return trimmed;}})() || trimmed,
        linkDescription:"", linkImage:"",
        linkDomain:(()=>{try{return new URL(trimmed).hostname.replace("www.","")}catch{return ""}})(),
        linkPreviewDone:false,
        isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
      });
      await updateMeta("🔗 "+trimmed.slice(0,40));
      // Fix #1: Reliable preview that always marks done
      // Fire and forget — getLinkPreview always resolves (never rejects)
      getLinkPreview(trimmed).then(async p => {
        const domainFallback = (()=>{ try { return new URL(trimmed).hostname.replace("www.",""); } catch { return trimmed; } })();
        let title = (p && !p.failed && p.title) ? p.title : domainFallback;

        // Upgrade YouTube title with real video name via oEmbed (no API key)
        if (p?._ytVideoId) {
          const ytTitle = await getYouTubeTitle(p._ytVideoId).catch(() => null);
          if (ytTitle) title = ytTitle;
        }

        await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",ref.id), {
          linkTitle:       title,
          linkDescription: p?.description || "",
          linkImage:       p?.image || "",
          linkDomain:      p?.domain || domainFallback,
          linkPreviewDone: true,
        });
      }).catch(() =>
        updateDoc(doc(db,"users",uid,"topics",topicId,"resources",ref.id), {
          linkPreviewDone: true,
          linkTitle: (()=>{ try { return new URL(trimmed).hostname.replace("www.",""); } catch { return trimmed; } })(),
        }).catch(() => {})
      );
    } else {
      await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type:"text", content:trimmed, isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
      });
      await updateMeta(trimmed.slice(0,50));
    }
  };

  // Fix #2/#3: Upload — supports audio formats, uses 'raw' type for audio (Cloudinary)
  const doUpload = useCallback(async (file, caption="", idx=0, total=1, quality=uploadQuality) => {
    if (!file) return;
    const f = await fixFile(file);

    const isDuplicate = resources.some(r =>
      r.fileName === f.name && Math.abs((r.fileSize||0) - f.size) < 1024
    );
    if (isDuplicate) {
      const proceed = await new Promise(resolve => {
        const overlay = document.createElement("div");
        overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);backdrop-filter:blur(6px);display:flex;align-items:flex-end;justify-content:center;z-index:9999;";
        overlay.innerHTML = `<div style="background:var(--bg);border-radius:24px 24px 0 0;padding:22px 18px 32px;width:100%;max-width:480px;border-top:1px solid var(--border);">
          <div style="width:36px;height:4px;background:var(--border2);border-radius:2px;margin:0 auto 18px;"></div>
          <div style="text-align:center;margin-bottom:20px;">
            <div style="font-size:32px;margin-bottom:10px;">📄</div>
            <p style="font-size:16px;font-weight:800;color:var(--text);margin-bottom:6px;">Duplicate File</p>
            <p style="font-size:13px;color:var(--text3);line-height:1.5;">"${f.name}" already exists in this topic.</p>
          </div>
          <div style="display:flex;gap:10px;">
            <button id="cs-dup-cancel" style="flex:1;padding:13px;border:1.5px solid var(--border);border-radius:12px;font-size:14px;font-weight:600;color:var(--text2);background:transparent;cursor:pointer;">Cancel</button>
            <button id="cs-dup-ok" style="flex:1;padding:13px;border:none;border-radius:12px;font-size:14px;font-weight:700;color:#fff;background:var(--green);cursor:pointer;">Upload Anyway</button>
          </div>
        </div>`;
        document.body.appendChild(overlay);
        overlay.querySelector("#cs-dup-ok").onclick = () => { document.body.removeChild(overlay); resolve(true); };
        overlay.querySelector("#cs-dup-cancel").onclick = () => { document.body.removeChild(overlay); resolve(false); };
      });
      if (!proceed) return;
    }
const isImageFile = f.type.startsWith("image/");
    const maxSizeMb = isImageFile ? 10 : 100; // Cloudinary free plan limits: images 10MB, video/raw 100MB
    if (f.size > maxSizeMb * 1024 * 1024) {
      showToast(`❌ File too large (max ${maxSizeMb}MB for ${isImageFile ? "images" : "this file type"})`);
      return;
    }
    setUploading(true);
    setProgress(10);
    setLabel(total>1?`Uploading ${idx+1}/${total}...`:"Uploading...");
    try {
      const isImage = f.type.startsWith("image/");
      const isPdf   = f.type === "application/pdf";
      const isVideo = f.type.startsWith("video/");
      // Fix #2: Detect audio properly
      const isAudio = f.type.startsWith("audio/");
      // Fix #2: Cloudinary uses 'raw' for audio (not 'video') for most audio formats
      const cloudinaryType = isImage ? "image" : isVideo ? "video" : "raw";
      const finalFile = isImage&&quality==="compressed" ? await compressImage(f) : f;
      const url = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${cloudinaryType}/upload`;
      const fd = new FormData();
      fd.append("file", finalFile);
      fd.append("upload_preset", UPLOAD_PRESET);
      if (isImage&&quality==="hd") fd.append("quality","auto:best");
      setProgress(30);
      const res = await fetch(url, {method:"POST", body:fd});
      setProgress(80);
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error?.message||`HTTP ${res.status}`);
      const data = await res.json();
      setProgress(100);
      // Fix #2/#3: Save audio with correct type
      await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type:isImage?"image":isPdf?"pdf":isVideo?"video":isAudio?"audio":"file",
        fileUrl:data.secure_url, fileName:f.name, fileSize:f.size,
        caption:caption||"",
        isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
      });
      await updateMeta(isImage?"📷 Image":isVideo?"🎬 "+f.name:isAudio?"🎵 "+f.name:"📄 "+f.name);
      if ("caches" in window) {
        caches.open("cloudinary-cache").then(c => c.add(data.secure_url).catch(()=>{})).catch(()=>{});
      }
      if (total===1) showToast("✅ Uploaded!");
    } catch(e) {
      showToast("❌ "+(e.message||"Upload failed"));
    }
    setProgress(0);
    if (idx===total-1) {
      setUploading(false);
      setLabel("");
      if (total>1) showToast(`✅ ${total} files uploaded!`);
    }
  }, [uid, topicId, uploadQuality]);

  // Fix #7: Batch upload keeps files visually grouped (same timestamp, gallery style)
  const doUploadBatch = useCallback(async (files, caption="", quality=uploadQuality) => {
    if (!files || files.length === 0) return;
    if (files.length === 1) { await doUpload(files[0], caption, 0, 1, quality); return; }

    setUploading(true);
    setProgress(10);
    setLabel(`Uploading ${files.length} files...`);

    try {
      const results = await Promise.allSettled(files.map(async (rawFile) => {
        const f = await fixFile(rawFile);
        const isImage = f.type.startsWith("image/");
        const isPdf   = f.type === "application/pdf";
        const isVideo = f.type.startsWith("video/");
        const isAudio = f.type.startsWith("audio/");
        const cloudinaryType = isImage ? "image" : isVideo ? "video" : "raw";
        const finalFile = isImage && quality==="compressed" ? await compressImage(f) : f;
        const fd = new FormData();
        fd.append("file", finalFile);
        fd.append("upload_preset", UPLOAD_PRESET);
        if (isImage && quality==="hd") fd.append("quality","auto:best");
        const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${cloudinaryType}/upload`, { method:"POST", body:fd });
        if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error?.message || `HTTP ${res.status}`);
        const data = await res.json();
        return {
          type: isImage?"image":isPdf?"pdf":isVideo?"video":isAudio?"audio":"file",
          fileUrl: data.secure_url, fileName: f.name, fileSize: f.size, isImage,
        };
      }));

      const uploaded = results.filter(r => r.status === "fulfilled").map(r => r.value);
      const failedCount = results.length - uploaded.length;

      setProgress(70);

      if (uploaded.length > 0) {
        // Fix #7: Write with same groupId and same timestamp for gallery grouping
        const groupId = `group_${Date.now()}`;
        await Promise.all(uploaded.map((u, i) =>
          addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
            type: u.type, fileUrl: u.fileUrl, fileName: u.fileName, fileSize: u.fileSize,
            caption: i === uploaded.length-1 ? caption : "",
            groupId,          // Fix #7: group identifier
            groupCount: uploaded.length,
            isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
          })
        ));

        setProgress(100);
        await updateDoc(doc(db,"users",uid,"topics",topicId), {
          lastPreview: `📎 ${uploaded.length} files`,
          updatedAt: serverTimestamp(),
          resourceCount: increment(uploaded.length),
        });

        if ("caches" in window) {
          caches.open("cloudinary-cache").then(c => {
            uploaded.forEach(u => c.add(u.fileUrl).catch(()=>{}));
          }).catch(()=>{});
        }
      }

      if (failedCount === 0) {
        showToast(`✅ ${uploaded.length} files uploaded!`);
      } else if (uploaded.length === 0) {
        showToast(`❌ Upload failed for all ${failedCount} file(s)`);
      } else {
        showToast(`⚠️ ${uploaded.length} uploaded, ${failedCount} failed`);
      }
    } catch(e) {
      showToast("❌ "+(e.message||"Upload failed"));
    }
    setProgress(0);
    setUploading(false);
    setLabel("");
  }, [uid, topicId, uploadQuality, doUpload]);

  const handleFiles = async rawFiles => {
    if (!rawFiles||rawFiles.length===0) return;
    const fixed = await Promise.all(Array.from(rawFiles).map(fixFile));
    setPending(fixed);
  };

  const handlePaste = e => {
    const items = e.clipboardData?.items||[];
    for (const item of items) {
      if (item.type.startsWith("image/")) { e.preventDefault(); handleFiles([item.getAsFile()]); return; }
    }
  };

  const [pendingDeleteIds, setPendingDelete] = useState(new Set());

  const deleteResources = async ids => {
    const isSingle = ids.length === 1;
    if (isSingle) {
      const deleted = resources.find(r => r.id === ids[0]);
      const undoTimer = { cancelled: false };
      setPendingDelete(prev => new Set([...prev, ids[0]]));
      setSelected(new Set());
      showToast(
        `🗑️ Deleted${deleted?.fileName ? " " + deleted.fileName.slice(0, 20) : ""}`,
        4000,
        { label: "Undo", onClick: () => { undoTimer.cancelled = true; } }
      );
      await new Promise(r => setTimeout(r, 4200));
      if (undoTimer.cancelled) {
        setPendingDelete(prev => { const n = new Set(prev); n.delete(ids[0]); return n; });
        showToast("↩️ Restored!");
        return;
      }
      setPendingDelete(prev => { const n = new Set(prev); n.delete(ids[0]); return n; });
    }

    for (const id of ids) {
      await deleteDoc(doc(db,"users",uid,"topics",topicId,"resources",id));
      await updateDoc(doc(db,"users",uid,"topics",topicId), {resourceCount:increment(-1), updatedAt:serverTimestamp()});
    }
    if (!isSingle) showToast(`🗑️ Deleted ${ids.length} items`);
    setSelected(new Set());
  };

  const toggleSel = id => setSelected(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const copySelected = () => {
    const txt = resources.filter(r=>selectedIds.has(r.id))
      .map(r=>r.type==="text"||r.type==="link"?r.content:r.fileUrl||r.fileName||"")
      .filter(Boolean).join("\n");
    navigator.clipboard.writeText(txt);
    showToast("📋 Copied!"); setSelected(new Set());
  };

  const shareSelected = async () => {
    const txt = resources.filter(r=>selectedIds.has(r.id))
      .map(r=>r.type==="text"||r.type==="link"?r.content:r.fileUrl||r.fileName||"")
      .filter(Boolean).join("\n");
    if (navigator.share&&txt) { try{await navigator.share({text:txt})}catch{} }
    else { navigator.clipboard.writeText(txt); showToast("📋 Copied!"); }
    setSelected(new Set());
  };

  const bulkAddTag = async (tag) => {
    const ids = [...selectedIds];
    await Promise.all(ids.map(id => {
      const res = resources.find(r=>r.id===id);
      if (!res) return;
      const tags = [...new Set([...(res.tags||[]), tag])];
      return updateDoc(doc(db,"users",uid,"topics",topicId,"resources",id), { tags });
    }));
    showToast(`🏷️ Tag added to ${ids.length} item${ids.length>1?"s":""}`);
    setSelected(new Set());
    setBulkTag(false);
  };

 const handleBack = () => {
  if (selMode) { setSelected(new Set()); return; }
  navigate("/", { replace: true });
};

  const allTags = [...new Set(resources.flatMap(r=>r.tags||[]))];
  const filtered = activeTag ? resources.filter(r=>r.tags?.includes(activeTag)) : resources;
  const visible  = filtered.filter(r => !pendingDeleteIds.has(r.id));
  const sorted   = [...visible.filter(r=>r.isPinned), ...visible.filter(r=>!r.isPinned)];

  // Fix #7: Collapse consecutive same-groupId resources into group rows
  const renderable = (() => {
    const rows = [];
    let i = 0;
    while (i < sorted.length) {
      const r = sorted[i];
      if (r.groupId) {
        // Collect all consecutive items sharing this groupId
        const grp = [r];
        let j = i + 1;
        while (j < sorted.length && sorted[j].groupId === r.groupId) {
          grp.push(sorted[j]); j++;
        }
        rows.push({ type:"group", id:r.groupId, items:grp });
        i = j;
      } else {
        rows.push({ type:"single", id:r.id, res:r });
        i++;
      }
    }
    return rows;
  })();
  const pinned   = resources.filter(r=>r.isPinned);

  const allImagesFlat = renderable.flatMap(row => {
  if (row.type === "group") return row.items.filter(r => r.type === "image");
  if (row.res?.type === "image") return [row.res];
  return [];
});
  const name  = decodeURIComponent(topicName||"Topic");
  const emoji = decodeURIComponent(topicEmoji||"📚");
  const bg    = decodeURIComponent(topicBg||"#E1F5EE");
  const goInfo = () => navigate(`/topic-info/${topicId}/${encodeURIComponent(name)}/${encodeURIComponent(emoji)}/${encodeURIComponent(bg)}`);

  return (
   <div className="topic-page"
      onDrop={e=>{e.preventDefault();handleFiles(e.dataTransfer.files)}}
      onDragOver={e=>e.preventDefault()}
      style={{
        display:"flex", flexDirection:"column",
        overflow:"hidden",
        position:"fixed",
        top:0, bottom:0,
        left:"50%",
        transform:"translateX(-50%)",
        width:"100%", maxWidth:480,
      }}
    >
      <div className="topic-header" style={{ flexShrink:0, position:"relative", zIndex:10 }}>
        <button className="btn-icon" onClick={handleBack}>
          {selMode
            ? <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            : <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
          }
        </button>
        <div className="topic-avatar-sm" style={{background:bg}} onClick={selMode?undefined:goInfo} role="button">{emoji}</div>
        <div className="topic-header-info" onClick={selMode?undefined:goInfo} style={{cursor:selMode?"default":"pointer"}}>
          {selMode ? <p>{selectedIds.size} selected</p> : <><p>{name}</p><span>{resources.length} resources</span></>}
        </div>
        <button className="btn-icon" onClick={selMode?undefined:goInfo}>
          {!selMode && <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>}
        </button>
      </div>

      {allTags.length>0 && (
        <div className="tag-bar">
          <span className={`tag-pill${!activeTag?" active":""}`} onClick={()=>setActiveTag(null)}>All</span>
          {allTags.map(tag=>(
            <span key={tag} className={`tag-pill${activeTag===tag?" active":""}`} onClick={()=>setActiveTag(activeTag===tag?null:tag)}>{tag}</span>
          ))}
        </div>
      )}

      {pinned.length>0 && (
        <div className="pinned-bar" onClick={()=>setPinnedModal(true)}>
          <span className="pinned-icon">📌</span>
          <div className="pinned-text">
            <p>{pinned.length} pinned message{pinned.length>1?"s":""}</p>
            <span>{pinned[0]?.content||pinned[0]?.fileName||"Pinned resource"}</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
        </div>
      )}

      <div className="msg-feed" ref={feedRef} style={{paddingBottom:selMode?"80px":"16px", position:"relative", flex:1, overflowY:"auto", minHeight:0}} {...pullProps}>
        <PullIndicator/>
        {resourcesLoading && <ResourceSkeletonList count={4}/>}
        {!resourcesLoading && sorted.length===0 && (
          <div className="empty-chat">
            <div className="empty-chat-icon">{emoji}</div>
            <p>{activeTag?`No resources with ${activeTag}`:"Save anything here"}</p>
            <small>{!activeTag&&"Notes, links, images, PDFs, audio — just type or attach"}</small>
          </div>
        )}
        {!resourcesLoading && renderable.map(row => {
          if (row.type === "group") return (
            <div key={row.id} id={`res-${row.id}`} style={{display:"flex",flexDirection:"column",alignItems:"flex-end"}}>
              <GroupBubble
  items={row.items}
  topicId={topicId} uid={uid}
  onDelete={deleteResources}
  selectedIds={selectedIds}
  onSelect={toggleSel}
  selectionMode={selMode}
  allImagesFlat={allImagesFlat}
/>
            </div>
          );
          const r = row.res;
          return (
            <div key={r.id} id={`res-${r.id}`} style={{display:"flex",flexDirection:"column",position:"relative"}}>
              <ResourceBubble res={r} topicId={topicId} uid={uid}
                onDelete={deleteResources} isSelected={selectedIds.has(r.id)}
                onSelect={toggleSel} selectionMode={selMode}
                allImages={allImagesFlat}
              />
            </div>
          );
        })}
        {uploading && (
          <div className="upload-bubble">
            <p style={{fontSize:13,color:"var(--text)",fontWeight:500}}>{uploadLabel||"Uploading..."} {uploadProgress}%</p>
            <div className="upload-track"><div className="upload-fill" style={{width:`${uploadProgress}%`}}/></div>
          </div>
        )}
        <div ref={bottomRef}/>
      </div>

        {(inputPreview || inputPreviewLoading) && !selMode && (
  <div style={{
    margin:"0 10px 6px", borderRadius:14,
    background:"var(--glass)", backdropFilter:"blur(16px)",
    border:"1px solid var(--glass-border)",
    overflow:"hidden", boxShadow:"var(--bubble-shadow)",
    animation:"fadeIn 0.2s ease",
  }}>
    {inputPreviewLoading && (
      <div style={{display:"flex",alignItems:"center",gap:8,padding:"10px 12px"}}>
        <div style={{width:11,height:11,borderRadius:"50%",border:"2px solid var(--border2)",borderTopColor:"var(--accent)",animation:"spin 0.7s linear infinite",flexShrink:0}}/>
        <span style={{fontSize:12,color:"var(--text3)"}}>Fetching preview…</span>
      </div>
    )}
    {inputPreview && !inputPreviewLoading && (
      <div style={{display:"flex",gap:10,padding:"10px 12px",alignItems:"center"}}>
        {inputPreview.image && (
          <img src={inputPreview.image} alt=""
            style={{width:52,height:52,borderRadius:10,objectFit:"cover",flexShrink:0}}
            onError={e=>e.target.style.display="none"}
          />
        )}
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:3}}>
            <span style={{fontSize:10,fontWeight:700,color:"var(--accent)"}}>🔗 {inputPreview.domain}</span>
          </div>
          <p style={{fontSize:13,fontWeight:700,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{inputPreview.title}</p>
          {inputPreview.description && (
            <p style={{fontSize:11,color:"var(--text3)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",marginTop:2}}>{inputPreview.description}</p>
          )}
        </div>
        <button onClick={()=>{setInputPreview(null);lastPreviewUrl.current=null;}}
          style={{background:"none",border:"none",color:"var(--text3)",fontSize:16,cursor:"pointer",padding:4,flexShrink:0}}>✕</button>
      </div>
    )}
  </div>
)}
      {!selMode && isRecording && (
        <div style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 14px", background:"var(--red-bg)", borderTop:"1px solid var(--border)" }}>
          <div style={{ width:10, height:10, borderRadius:"50%", background:"var(--red)", animation:"pulse 1s ease infinite", flexShrink:0 }}/>
          <span style={{ fontSize:14, fontWeight:700, color:"var(--red)", flex:1 }}>Recording… {fmtRecordTime(recordSeconds)}</span>
          <button onClick={cancelRecording} style={{ padding:"7px 14px", border:"1px solid var(--border)", borderRadius:10, background:"transparent", color:"var(--text2)", fontSize:13, fontWeight:600, cursor:"pointer" }}>Cancel</button>
          <button onClick={stopRecording} style={{ padding:"7px 16px", border:"none", borderRadius:10, background:"var(--red)", color:"#fff", fontSize:13, fontWeight:700, cursor:"pointer" }}>Stop & Send</button>
        </div>
      )}
      {!selMode && (
        <div className="chat-input-bar" onFocus={() => {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior:"smooth", block:"end" }), 350);
        }}>
          <button className="btn-icon" onClick={()=>fileRef.current?.click()} title="Attach file">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
            </svg>
          </button>
          <button className="btn-icon" onClick={startRecording} title="Record voice note" disabled={!text.trim() ? false : true} style={{ display: text.trim() ? "none" : "flex" }}>
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" y1="19" x2="12" y2="23"/>
              <line x1="8" y1="23" x2="16" y2="23"/>
            </svg>
          </button>
          <div className="chat-input-wrap">
          <textarea ref={textareaRef} className="chat-input"
              placeholder="Note, link, or paste image..."
              value={text} rows={1}
              onFocus={() => {
                setTimeout(() => {
                  bottomRef.current?.scrollIntoView({ behavior:"smooth", block:"end" });
                }, 400);
              }}
              autoComplete="off" autoCorrect="off" autoCapitalize="sentences"
              spellCheck="false" enterKeyHint="send" inputMode="text"
              onChange={e=>{
                setText(e.target.value);
                e.target.style.height="auto";
                e.target.style.height=Math.min(e.target.scrollHeight,120)+"px";
              }}
              onKeyDown={e=>{ if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendText();} }}
              onPaste={handlePaste}
            />
          </div>
          <button className="send-btn" onClick={sendText} disabled={!text.trim()||uploading}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
          {/* Fix #2: Accept audio formats explicitly */}
          <input ref={fileRef} type="file" style={{display:"none"}}
            accept="image/*,audio/*,video/*,application/pdf,.doc,.docx,.txt,.zip"
            multiple
            onChange={e=>{const f=Array.from(e.target.files||[]);e.target.value="";handleFiles(f);}}
          />
        </div>
      )}

      {selMode && (
        <SelectionBar
          selected={selectedIds.size}
          onCopy={copySelected}
          onDelete={()=>setBulkDel(true)}
          onShare={shareSelected}
          onMove={()=>setBulkMove(true)}
          onTag={()=>setBulkTag(true)}
          onClear={()=>setSelected(new Set())}
        />
      )}

      {pendingFiles.length>0 && (
        <MultiPreview
          files={pendingFiles}
          quality={uploadQuality}
          onQualityChange={setQuality}
          onRemove={i=>setPending(prev=>prev.filter((_,j)=>j!==i))}
          onSend={async caption=>{
            const files=[...pendingFiles];
            setPending([]);
            await doUploadBatch(files, caption, uploadQuality);
          }}
          onCancel={()=>setPending([])}
        />
      )}

      {bulkDelModal && (
        <BulkDeleteModal
          count={selectedIds.size}
          onConfirm={()=>{ setBulkDel(false); deleteResources([...selectedIds]); }}
          onCancel={()=>setBulkDel(false)}
        />
      )}

      {/* Bulk Move modal */}
      {bulkMoveModal && (
        <div className="modal-overlay" onClick={()=>setBulkMove(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Move {selectedIds.size} items to…</div>
            <BulkMoveTopicList
              uid={uid} currentTopicId={topicId}
              selectedIds={[...selectedIds]}
              resources={resources}
              onDone={(msg)=>{ showToast(msg); setSelected(new Set()); setBulkMove(false); }}
              onClose={()=>setBulkMove(false)}
            />
          </div>
        </div>
      )}

      {/* Bulk Tag modal */}
      {bulkTagModal && (
        <TagModal
          existingTags={[]}
          onAdd={bulkAddTag}
          onClose={()=>setBulkTag(false)}
        />
      )}

      {pinnedModal && (
        <div className="modal-overlay" onClick={()=>setPinnedModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <p style={{fontSize:16,fontWeight:700,color:"var(--text)",marginBottom:14}}>📌 Pinned</p>
            <div style={{display:"flex",flexDirection:"column",gap:8}}>
              {pinned.map(r=>(
                <div key={r.id}
                  style={{padding:"11px 13px",background:"var(--bg3)",borderRadius:"var(--r)",cursor:"pointer",border:"1px solid var(--border)"}}
                  onClick={()=>{setPinnedModal(false);setTimeout(()=>document.getElementById(`res-${r.id}`)?.scrollIntoView({behavior:"smooth",block:"center"}),100)}}
                >
                  <p style={{fontSize:13,fontWeight:500,color:"var(--text)"}}>
                    {r.type==="image"?"📷 Image":r.type==="video"?"🎬 "+r.fileName:r.type==="audio"?"🎵 "+r.fileName:r.type==="pdf"||r.type==="file"?"📄 "+r.fileName:r.content?.slice(0,60)||"Resource"}
                  </p>
                  <p style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{r.type} · tap to jump</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
