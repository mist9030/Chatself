import { useEffect, useState, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, getDocs, query, orderBy,
  serverTimestamp, updateDoc, doc, increment,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getLinkPreview, getYouTubeTitle } from "../lib/linkPreview";
import { showToast } from "../lib/toast";
import { TopicSkeletonList } from "../components/Skeletons";
import { getStorageConfig } from "../lib/cloudinary";

// ── base64 → File helper ──────────────────────────────────────────────────────
function b64ToFile(base64, name, type) {
  const binary = atob(base64);
  const bytes   = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type });
}

// ── Preview card for shared content ──────────────────────────────────────────
function SharePreview({ sharedFiles, textContent, isLink, caption, onCaptionChange }) {
  const urlCache = useRef({});
  const getUrl = (f, i) => {
    if (!urlCache.current[i]) urlCache.current[i] = URL.createObjectURL(f);
    return urlCache.current[i];
  };
  useEffect(() => () => {
    Object.values(urlCache.current).forEach(URL.revokeObjectURL);
    urlCache.current = {};
  }, []);

  const [imgIdx, setImgIdx] = useState(0);
  const images = sharedFiles.filter(f => f.type.startsWith("image/"));
  const others = sharedFiles.filter(f => !f.type.startsWith("image/"));

  return (
    <div style={{ margin:"12px 14px 0", display:"flex", flexDirection:"column", gap:10 }}>

      {/* File preview */}
      {sharedFiles.length > 0 && (
        <div style={{ background:"var(--bg2)", border:"1px solid var(--border)", borderRadius:"var(--r)", overflow:"hidden" }}>
          {images.length > 0 && (
            <>
              <img
                src={getUrl(images[imgIdx], imgIdx)}
                alt="preview"
                style={{ width:"100%", maxHeight:260, objectFit:"contain", display:"block", background:"var(--bg3)" }}
              />
              {images.length > 1 && (
                <div style={{ display:"flex", gap:5, padding:8, overflowX:"auto" }}>
                  {images.map((f, i) => (
                    <img key={i} src={getUrl(f, i)} alt=""
                      onClick={() => setImgIdx(i)}
                      style={{ width:52, height:52, objectFit:"cover", borderRadius:9, flexShrink:0, cursor:"pointer",
                        border:`2.5px solid ${imgIdx===i?"var(--green)":"var(--border)"}`, transition:"border-color .15s" }}
                    />
                  ))}
                </div>
              )}
            </>
          )}
          {others.map((f, i) => (
            <div key={i} style={{ display:"flex", alignItems:"center", gap:12, padding:14 }}>
              <div style={{ width:42, height:42, borderRadius:12, background: f.type==="application/pdf"?"var(--red-bg)":f.type.startsWith("video/")?"var(--purple-bg)":f.type.startsWith("audio/")?"#FFF3E0":"var(--bg3)",
                display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>
                {f.type==="application/pdf"?"📕":f.type.startsWith("video/")?"🎬":f.type.startsWith("audio/")?"🎵":"📄"}
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <p style={{ fontSize:13, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{f.name}</p>
                <p style={{ fontSize:11, color:"var(--text3)" }}>{(f.size/1024/1024).toFixed(2)} MB · {f.type.split("/")[1]?.toUpperCase()}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Text / link preview */}
      {textContent && (
        <div style={{ background:"var(--bg2)", border:"1px solid var(--border)", borderRadius:"var(--r)", padding:"12px 14px" }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:isLink?"#E8F4FD":"#FFF8E1",
              display:"flex", alignItems:"center", justifyContent:"center", fontSize:13 }}>
              {isLink ? "🔗" : "📝"}
            </div>
            <p style={{ fontSize:11, fontWeight:700, color:"var(--text3)", textTransform:"uppercase", letterSpacing:.8 }}>
              {isLink ? "Link" : "Note"}
            </p>
          </div>
          <p style={{ fontSize:13, color:"var(--text)", wordBreak:"break-all", lineHeight:1.5 }}>
            {textContent.slice(0, 160)}{textContent.length > 160 ? "…" : ""}
          </p>
        </div>
      )}

      {/* Caption input */}
      <div style={{ position:"relative" }}>
        <input
          className="modal-input"
          style={{ margin:0, paddingRight:40 }}
          placeholder={sharedFiles.length > 0 ? "Add a caption… (optional)" : "Add a note… (optional)"}
          value={caption}
          onChange={e => onCaptionChange(e.target.value)}
          autoFocus={sharedFiles.length > 0}
        />
        {caption && (
          <button onClick={() => onCaptionChange("")}
            style={{ position:"absolute", right:10, top:"50%", transform:"translateY(-50%)",
              background:"none", border:"none", cursor:"pointer", color:"var(--text4)", fontSize:14 }}>✕</button>
        )}
      </div>
    </div>
  );
}

// ── Main Share page ───────────────────────────────────────────────────────────
export default function Share() {
  const navigate = useNavigate();
  const location = useLocation();
  const uid = auth.currentUser?.uid;

  const [topics,      setTopics]    = useState([]);
  const [topicsLoad,  setTLoad]     = useState(true);
  const [saving,      setSaving]    = useState(false);
  const [selTopic,    setSelTopic]  = useState(null);
  const [done,        setDone]      = useState(false);
  const [topicSearch, setSearch]    = useState("");
  const [caption,     setCaption]   = useState("");


  const [showNewTopic, setShowNewTopic] = useState(false);
const [newTopicName, setNewTopicName] = useState("");

const createAndSave = async () => {
  const trimmed = newTopicName.trim();
  if (!trimmed) return;
  try {
    const ref = await addDoc(collection(db,"users",uid,"topics"), {
      name: trimmed, emoji: "📚", bg: "#E1F5EE",
      resourceCount: 0, lastPreview: "No resources yet",
      isPinned: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await save({ id: ref.id, name: trimmed, emoji: "📚", bg: "#E1F5EE" });
  } catch (e) {
    showToast("❌ " + (e.message || "Failed to create topic"));
  }
};
  // Shared content
  const [textContent, setTextContent] = useState("");
  const [sharedFiles, setSharedFiles] = useState([]);  // File objects
  const [filesReady,  setFilesReady]  = useState(false);

  // ── Parse query params & load files from SW cache ──────────────────────────
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const title   = p.get("title") || "";
    const text    = p.get("text")  || "";
    const url     = p.get("url")   || "";
    const shareId = p.get("shareId") || "";

    // Combine text content
    const combined = url || text || title;
    if (combined) setTextContent(combined);

    // Retrieve shared files from SW cache
    if (shareId) {
      (async () => {
        try {
          const cache = await caches.open("cs-share-files");
          const resp  = await cache.match(`/share-files/${shareId}`);
          if (resp) {
            const arr = await resp.json();
            const files = arr.map(f => b64ToFile(f.base64, f.name, f.type));
            setSharedFiles(files);
            // Pre-fill caption from title if no file content
            if (title && !url && !text) setCaption(title);
            await cache.delete(`/share-files/${shareId}`);
          }
        } catch(e) { console.error("share file load:", e); }
        setFilesReady(true);
      })();
    } else {
      setFilesReady(true);
      if (!combined) { navigate("/"); return; }
    }

    // Load topics
    getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")))
      .then(snap => {
        setTopics(snap.docs.map(d => ({ id:d.id, ...d.data() })).filter(t => !t.isArchived));
        setTLoad(false);
      });
  }, [uid, location.search, navigate]);

  // ── Upload a single file to Cloudinary (per-user config, falls back to app default) ──
  const uploadFile = async (file) => {
    const { cloudName, uploadPreset } = await getStorageConfig(uid);
    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");
    // Fix #4: audio must use "raw" on Cloudinary, not "video"
    const isAudio = file.type.startsWith("audio/");
    const resType = isImage ? "image" : isVideo ? "video" : "raw";
    const fd = new FormData();
    fd.append("file", file);
    fd.append("upload_preset", uploadPreset);
    fd.append("folder", `users/${uid}`);
    const res  = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${resType}/upload`, { method:"POST", body:fd });
    const data = await res.json();
    if (!res.ok || !data.secure_url) {
      throw new Error(data?.error?.message || "Upload failed");
    }
    return data.secure_url;
  };

  // ── Save to topic ──────────────────────────────────────────────────────────
  const save = async (topic) => {
    if (saving) return;
    setSaving(true);
    setSelTopic(topic.id);

    try {
      const topicRef = doc(db,"users",uid,"topics",topic.id);
      const resCol   = collection(db,"users",uid,"topics",topic.id,"resources");
      let lastPreview = "";

      // Save files (parallel upload, batched Firestore writes)
      if (sharedFiles.length > 0) {
        const uploaded = await Promise.all(sharedFiles.map(async (f) => {
          const url = await uploadFile(f);
          const isImage = f.type.startsWith("image/");
          const isPdf   = f.type === "application/pdf";
          const isVideo = f.type.startsWith("video/");
          const isAudio = f.type.startsWith("audio/");
          const type = isImage?"image":isPdf?"pdf":isVideo?"video":isAudio?"audio":"file";
          return { type, fileUrl:url, fileName:f.name, fileSize:f.size, isImage };
        }));

        await Promise.all(uploaded.map((u, i) =>
          addDoc(resCol, {
            type:u.type, fileUrl:u.fileUrl, fileName:u.fileName, fileSize:u.fileSize,
            caption: i===uploaded.length-1 ? caption : "",
            isStarred:false, isPinned:false, tags:[],
            createdAt:serverTimestamp(),
          })
        ));

        await updateDoc(topicRef, { resourceCount:increment(uploaded.length), updatedAt:serverTimestamp() });
        lastPreview = uploaded.length > 1
          ? `📎 ${uploaded.length} files`
          : (uploaded[0].isImage ? "📷 Image" : `📄 ${uploaded[0].fileName}`);
      }

      // Save text / link
      if (textContent) {
        const isLink = textContent.startsWith("http://") || textContent.startsWith("https://");
        if (isLink) {
          const ref = await addDoc(resCol, {
            type:"link", content:textContent,
            linkTitle:textContent, linkDescription:"", linkImage:"",
            linkDomain:(()=>{ try { return new URL(textContent).hostname.replace("www.",""); } catch { return ""; } })(),
            linkPreviewDone:false,
            caption, isStarred:false, isPinned:false, tags:[],
            createdAt:serverTimestamp(),
          });
          await updateDoc(topicRef, { resourceCount:increment(1), updatedAt:serverTimestamp(), lastPreview:"🔗 "+textContent.slice(0,40) });
          getLinkPreview(textContent).then(async p => {
            const domFb = (()=>{try{return new URL(textContent).hostname.replace("www.","");}catch{return textContent;}})();
            let title = (p && !p.failed && p.title) ? p.title : domFb;
            if (p?._ytVideoId) {
              const yt = await getYouTubeTitle(p._ytVideoId).catch(()=>null);
              if (yt) title = yt;
            }
            updateDoc(doc(db,"users",uid,"topics",topic.id,"resources",ref.id), {
              linkTitle: title,
              linkDescription: p?.description || "",
              linkImage: p?.image || "",
              linkDomain: p?.domain || domFb,
              linkPreviewDone: true,
            });
          }).catch(()=>{
            updateDoc(doc(db,"users",uid,"topics",topic.id,"resources",ref.id), {
              linkPreviewDone: true,
              linkTitle: (()=>{try{return new URL(textContent).hostname.replace("www.","");}catch{return textContent;}})(),
            });
          });
        } else {
          const content = caption ? `${textContent}\n\n${caption}` : textContent;
          await addDoc(resCol, { type:"text", content, isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp() });
          await updateDoc(topicRef, { resourceCount:increment(1), updatedAt:serverTimestamp(), lastPreview:content.slice(0,50) });
        }
      }

      if (lastPreview) await updateDoc(topicRef, { lastPreview });

      setDone(true);
      showToast("✅ Saved!");
      setTimeout(() => navigate(
        `/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}`
      ), 800);

    } catch(e) {
      console.error("Share save error:", e);
      showToast("❌ " + (e.message || "Save failed"));
      setSaving(false);
      setSelTopic(null);
    }
  };

  const isLink    = textContent.startsWith("http://") || textContent.startsWith("https://");
  const hasContent = sharedFiles.length > 0 || textContent;
  const filtered  = topics.filter(t => t.name.toLowerCase().includes(topicSearch.toLowerCase()));

  if (!filesReady || topicsLoad) return (
    <div className="splash">
      <div className="splash-logo">💬</div>
      <p className="splash-name">Loading…</p>
      <div className="splash-spinner"/>
    </div>
  );

  return (
    <div className="home-page">
      {/* Header */}
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
        <h1 style={{ fontSize:18 }}>Save to Chatself</h1>
        <div style={{ width:36 }}/>
      </div>

      {/* Preview + caption */}
      {hasContent && !done && (
        <SharePreview
          sharedFiles={sharedFiles}
          textContent={textContent}
          isLink={isLink}
          caption={caption}
          onCaptionChange={setCaption}
        />
      )}

      {/* Topic picker */}
      <p style={{ fontSize:11, fontWeight:800, color:"var(--text4)", padding:"14px 16px 5px", textTransform:"uppercase", letterSpacing:1.2 }}>
        Choose a topic
      </p>
<div style={{ padding:"0 14px 8px" }}>
        {!showNewTopic ? (
          <div className="topic-item" onClick={() => setShowNewTopic(true)} style={{ background:"var(--bg3)" }}>
            <div className="topic-avatar" style={{ background:"var(--bg2)", border:"1.5px dashed var(--border2)" }}>➕</div>
            <div className="topic-info">
              <div className="topic-name">Create new topic</div>
              <div className="topic-preview">Save here instantly</div>
            </div>
          </div>
        ) : (
          <div style={{ display:"flex", gap:8, padding:"10px 12px", background:"var(--bg3)", borderRadius:14 }}>
            <input className="modal-input" style={{ margin:0, flex:1 }}
              placeholder="New topic name..." value={newTopicName}
              onChange={e => setNewTopicName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") createAndSave(); }}
              autoFocus
            />
            <button className="btn-create" style={{ flex:"none", padding:"0 16px", margin:0 }}
              disabled={!newTopicName.trim() || saving}
              onClick={createAndSave}>Create</button>
          </div>
        )}
      </div>
      
      {topics.length > 4 && (
        <div style={{ padding:"0 14px 6px" }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, padding:"8px 12px", background:"var(--bg3)", borderRadius:12 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input
              style={{ flex:1, border:"none", background:"transparent", fontSize:14, color:"var(--text)", outline:"none" }}
              placeholder="Search topics…"
              value={topicSearch}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="topic-list" style={{ paddingBottom:32 }}>
        {done && (
          <div style={{ display:"flex", flexDirection:"column", alignItems:"center", padding:"48px 32px", textAlign:"center", gap:12 }}>
            <div style={{ fontSize:52 }}>✅</div>
            <p style={{ fontSize:17, fontWeight:700, color:"var(--text)" }}>Saved!</p>
            <p style={{ fontSize:13, color:"var(--text3)" }}>Opening topic…</p>
          </div>
        )}

        {!done && topics.length === 0 && (
          <div style={{ display:"flex", flexDirection:"column", alignItems:"center", padding:"48px 32px", textAlign:"center", gap:12 }}>
            <div style={{ fontSize:40 }}>📂</div>
            <p style={{ fontSize:16, fontWeight:700, color:"var(--text)" }}>No topics yet</p>
            <p style={{ fontSize:13, color:"var(--text3)" }}>Create a topic first from the home screen.</p>
          </div>
        )}

        {!done && filtered.map(t => (
          <div key={t.id} className="topic-item"
            onClick={() => save(t)}
            style={{ opacity: saving && selTopic!==t.id ? 0.35 : 1, transition:"opacity .2s", pointerEvents: saving ? "none" : "auto" }}>
            <div className="topic-avatar" style={{ background:t.bg||"#E1F5EE" }}>
              {saving && selTopic===t.id
                ? <div className="splash-spinner" style={{ width:20, height:20, borderWidth:2 }}/>
                : t.emoji||"📚"
              }
            </div>
            <div className="topic-info">
              <div className="topic-name">{t.name}</div>
              <div className="topic-preview">{t.resourceCount||0} resources</div>
            </div>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--text4)" strokeWidth="2" strokeLinecap="round">
              <polyline points="9 18 15 12 9 6"/>
            </svg>
          </div>
        ))}
      </div>
    </div>
  );
}
