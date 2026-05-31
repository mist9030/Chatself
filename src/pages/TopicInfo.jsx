import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  collection, onSnapshot, query, orderBy,
  doc, deleteDoc, getDocs
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";

export default function TopicInfo() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  const [resources, setResources] = useState([]);
  const [tab, setTab] = useState("all");
  const [deleteModal, setDeleteModal] = useState(false);

  const name  = decodeURIComponent(topicName  || "Topic");
  const emoji = decodeURIComponent(topicEmoji || "📚");
  const bg    = decodeURIComponent(topicBg    || "#E1F5EE");

  useEffect(() => {
    if (!uid || !topicId) return;
    return onSnapshot(
      query(collection(db,"users",uid,"topics",topicId,"resources"), orderBy("createdAt","desc")),
      snap => setResources(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    );
  }, [topicId, uid]);

  const handleDelete = async () => {
    const snap = await getDocs(collection(db,"users",uid,"topics",topicId,"resources"));
    for (const d of snap.docs)
      await deleteDoc(doc(db,"users",uid,"topics",topicId,"resources",d.id));
    await deleteDoc(doc(db,"users",uid,"topics",topicId));
    setDeleteModal(false);
    showToast("🗑️ Topic deleted");
    navigate("/", { replace: true });
  };

  const goToTopic = (scrollId) => {
    const url = `/topic/${topicId}/${encodeURIComponent(name)}/${encodeURIComponent(emoji)}/${encodeURIComponent(bg)}`;
    navigate(scrollId ? `${url}?scroll=${scrollId}` : url);
  };

  const handleResourceClick = (r) => {
    if (r.type === "link") {
      window.open(r.content, "_blank");
      return;
    }
    // Navigate first — ?scroll=id in URL is the source of truth.
    // Topic's location.search useEffect fires after mount/update and scrolls.
    // The custom event is a secondary signal for cases where Topic stays mounted (PC).
    goToTopic(r.id);
    // Fire event slightly after navigation so Topic's listener is ready
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("chatself:scrollTo", { detail: { id: r.id } }));
    }, 300);
  };

  const TABS = [
    { key:"all",   label:"All",    icon:"📦" },
    { key:"image", label:"Images", icon:"🖼️" },
    { key:"pdf",   label:"PDFs",   icon:"📕" },
    { key:"link",  label:"Links",  icon:"🔗" },
    { key:"text",  label:"Notes",  icon:"📝" },
  ];

  const filtered = tab === "all"
    ? resources
    : resources.filter(r => r.type === tab || (tab === "pdf" && r.type === "file"));

  const counts = {
    all:   resources.length,
    image: resources.filter(r => r.type === "image").length,
    pdf:   resources.filter(r => r.type === "pdf" || r.type === "file").length,
    link:  resources.filter(r => r.type === "link").length,
    text:  resources.filter(r => r.type === "text").length,
  };

  const totalSize = resources.reduce((a, r) => a + (r.fileSize || 0), 0);
  const fmt = b => b < 1024 ? b+"B" : b < 1048576 ? (b/1024).toFixed(1)+"KB" : (b/1048576).toFixed(1)+"MB";

  const typeIcon  = (t) => ({ image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝" }[t] || "📦");
  const typeBg    = (t) => ({ image:"#E8FAF0", pdf:"#FFF0EF", file:"#FFF0EF", link:"#E3F2FD", text:"#FFF8E1" }[t] || "var(--bg3)");

  const previewText = (r) => {
    if (r.type === "text") return r.content?.slice(0, 55) || "Note";
    return r.fileName || r.linkTitle || r.content?.slice(0, 55) || "Resource";
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", height:"100%", background:"var(--bg)", overflow:"hidden" }}>

      {/* ── Header ── */}
      <div style={{
        display:"flex", alignItems:"center", gap:10,
        padding:"0 12px", height:56, flexShrink:0,
        background:"var(--header-bg)",
        borderBottom:"1px solid var(--border)",
      }}>
        <button className="btn-icon" onClick={() => goToTopic()}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <p style={{ flex:1, fontSize:17, fontWeight:700, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
          {emoji} {name}
        </p>
        <button className="btn-icon" onClick={() => setDeleteModal(true)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="var(--red)" strokeWidth="2" strokeLinecap="round">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
            <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
          </svg>
        </button>
      </div>

      {/* ── Hero stats ── */}
      <div style={{ padding:"18px 16px 16px", background:`linear-gradient(135deg,${bg}66,${bg}22)`, borderBottom:"1px solid var(--border)", flexShrink:0 }}>
        <div style={{ display:"flex", alignItems:"center", gap:14, marginBottom:14 }}>
          <div style={{ width:58, height:58, borderRadius:18, background:bg, display:"flex", alignItems:"center", justifyContent:"center", fontSize:28, flexShrink:0, boxShadow:"0 4px 14px rgba(0,0,0,0.10)" }}>
            {emoji}
          </div>
          <div>
            <p style={{ fontSize:20, fontWeight:800, color:"var(--text)", letterSpacing:"-0.3px" }}>{name}</p>
            <p style={{ fontSize:13, color:"var(--text3)", marginTop:2 }}>{resources.length} resources · {fmt(totalSize)}</p>
          </div>
        </div>

        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          {[
            { icon:"🖼️", count:counts.image, label:"Images" },
            { icon:"📕", count:counts.pdf,   label:"PDFs"   },
            { icon:"🔗", count:counts.link,  label:"Links"  },
            { icon:"📝", count:counts.text,  label:"Notes"  },
          ].map(s => (
            <div key={s.label} style={{ display:"flex", alignItems:"center", gap:6, padding:"6px 11px", background:"var(--bg)", borderRadius:10, border:"1px solid var(--border)" }}>
              <span style={{ fontSize:13 }}>{s.icon}</span>
              <span style={{ fontSize:13, fontWeight:700, color:"var(--text)" }}>{s.count}</span>
              <span style={{ fontSize:11, color:"var(--text3)" }}>{s.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Tabs ── */}
      <div style={{ display:"flex", borderBottom:"1px solid var(--border)", flexShrink:0, overflowX:"auto", background:"var(--bg)" }}>
        {TABS.filter(t => counts[t.key] > 0 || t.key === "all").map(t => (
          <button
            key={t.key}
            className={`info-tab${tab === t.key ? " active" : ""}`}
            onClick={() => setTab(t.key)}
          >
            {t.icon} {t.label}
            {counts[t.key] > 0 && (
              <span style={{ marginLeft:4, fontSize:10, fontWeight:700, color: tab===t.key ? "var(--green)" : "var(--text3)" }}>
                ({counts[t.key]})
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── Resource list ── */}
      <div style={{ flex:1, overflowY:"auto", padding:"8px 0" }}>
        {filtered.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-icon">📂</div>
            <p>No {tab === "all" ? "resources" : tab+"s"} yet</p>
          </div>
        )}

        {filtered.map(r => (
          <div
            key={r.id}
            onClick={() => handleResourceClick(r)}
            style={{
              display:"flex", alignItems:"center", gap:12,
              padding:"11px 16px", cursor:"pointer",
              borderBottom:"1px solid var(--border)",
              transition:"background 0.12s",
            }}
            onMouseEnter={e => e.currentTarget.style.background = "var(--bg2)"}
            onMouseLeave={e => e.currentTarget.style.background = "transparent"}
          >
            {/* Icon */}
            <div style={{ width:46, height:46, borderRadius:14, flexShrink:0,
              background: typeBg(r.type),
              display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>
              {typeIcon(r.type)}
            </div>

            {/* Text */}
            <div style={{ flex:1, minWidth:0 }}>
              {/* Fix: hardcode color so dark mode can't make it invisible */}
              <p style={{ fontSize:14, fontWeight:600, color:"var(--text)", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>
                {previewText(r)}
              </p>
              <p style={{ fontSize:12, color:"var(--text3)", marginTop:2 }}>
                {r.fileSize ? fmt(r.fileSize)+" · " : ""}{r.type}
                {r.isStarred ? " · ⭐" : ""}{r.isPinned ? " · 📌" : ""}
              </p>
            </div>

            {/* Thumbnail for images */}
            {r.type === "image" && r.fileUrl && (
              <img src={r.fileUrl} alt="" style={{ width:44, height:44, borderRadius:10, objectFit:"cover", flexShrink:0 }} />
            )}

            {/* Arrow */}
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--text3)" strokeWidth="2.5" strokeLinecap="round" style={{ flexShrink:0 }}>
              <polyline points="9 18 15 12 9 6"/>
            </svg>
          </div>
        ))}
      </div>

      {/* ── Delete modal ── */}
      {deleteModal && (
        <div className="modal-overlay" onClick={() => setDeleteModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{ textAlign:"center", padding:"8px 0 20px" }}>
              <div style={{ width:68, height:68, background:"var(--red-bg)", borderRadius:20, display:"flex", alignItems:"center", justifyContent:"center", fontSize:30, margin:"0 auto 14px" }}>🗑️</div>
              <p style={{ fontSize:18, fontWeight:800, color:"var(--text)", marginBottom:8 }}>Delete "{name}"?</p>
              <p style={{ fontSize:14, color:"var(--text3)", lineHeight:1.6 }}>
                All {resources.length} resources will be permanently deleted.
              </p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setDeleteModal(false)}>Cancel</button>
              <button onClick={handleDelete} style={{ flex:1, padding:"13px", border:"none", borderRadius:"var(--radius)", fontSize:14, fontWeight:700, color:"#fff", background:"var(--red)", cursor:"pointer" }}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
