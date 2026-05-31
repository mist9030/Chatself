import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, query, onSnapshot, orderBy, getDocs } from "firebase/firestore";
import { auth, db } from "../firebase";

export default function Starred() {
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);
  // Fix: use useNavigate for back — don't rely on browser history (history.back loses state)
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    if (!uid) return;
    const fetchAll = async () => {
      const topicsSnap = await getDocs(
        query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"))
      );
      const all = [];
      for (const tDoc of topicsSnap.docs) {
        const topic = { id: tDoc.id, ...tDoc.data() };
        const rSnap = await getDocs(
          query(collection(db,"users",uid,"topics",topic.id,"resources"), orderBy("createdAt","desc"))
        );
        for (const rDoc of rSnap.docs) {
          const res = { id: rDoc.id, ...rDoc.data() };
          if (res.isStarred) all.push({ res, topic });
        }
      }
      setStarred(all);
      setLoading(false);
    };

    // Fix: real-time listener keeps starred list fresh after navigating back
    const unsub = onSnapshot(
      query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")),
      () => fetchAll()
    );
    return () => unsub();
  }, [uid]);

  const typeIcon = (type) => ({ image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝" }[type] || "📦");
  const typeColor = (type) => ({ image:"#E8FAF0", pdf:"#FFF0EF", file:"#E3F2FD", link:"#E8F4FD", text:"#FFF8E1" }[type] || "var(--bg2)");

  const preview = (res) => {
    if (res.type === "text") return res.content?.slice(0,60);
    if (res.type === "link") return res.linkTitle || res.content?.slice(0,60);
    if (res.fileName) return res.fileName;
    return "Resource";
  };

  return (
    <div className="home-page">
      <div className="home-header">
        {/* Fix: navigate("/", { replace: true }) instead of navigate(-1) so Starred always goes Home */}
        <button className="btn-icon" onClick={() => navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <h1 style={{ fontSize:18 }}>⭐ Starred</h1>
        <div style={{ width:36 }}/>
      </div>

      {/* Bottom nav — Fix: keep nav visible so user can switch tabs without losing state */}
      <div className="topic-list">
        {loading && (
          <div className="empty-state">
            <div className="splash-spinner"/>
            <p style={{ fontSize:13 }}>Loading...</p>
          </div>
        )}
        {!loading && starred.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-icon">⭐</div>
            <p>No starred resources</p>
            <small>Long-press any bubble and tap "Star this"</small>
          </div>
        )}
        {starred.map(({ res, topic }, i) => (
          <div
            key={i}
            className="starred-item"
            onClick={() => navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}?scroll=${res.id}`)}
          >
            <div style={{ width:46, height:46, borderRadius:14, background:typeColor(res.type), display:"flex", alignItems:"center", justifyContent:"center", fontSize:22, flexShrink:0, boxShadow:"0 2px 6px rgba(0,0,0,0.06)" }}>
              {typeIcon(res.type)}
            </div>
            <div style={{ flex:1, minWidth:0 }}>
              <p style={{ fontSize:14, fontWeight:600, color:"var(--text)", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>
                {preview(res)}
              </p>
              <p style={{ fontSize:12, color:"var(--text3)", marginTop:2 }}>
                {topic.emoji} {topic.name}
              </p>
            </div>
            <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:4, flexShrink:0 }}>
              <span style={{ fontSize:10, fontWeight:700, padding:"2px 7px", borderRadius:6, background:"var(--bg2)", color:"var(--text3)", textTransform:"uppercase", letterSpacing:0.4 }}>{res.type}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Fix: Bottom nav on Starred page so navigating away doesn't lose state */}
      <div className="bottom-nav">
        <button className="nav-item" onClick={() => navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          Topics
        </button>
        <button className="nav-item active">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
          </svg>
          Starred
        </button>
        <button className="nav-item" onClick={() => navigate("/search")}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          Search
        </button>
        <button className="nav-item" onClick={() => navigate("/profile")}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
          </svg>
          Profile
        </button>
      </div>
    </div>
  );
}
