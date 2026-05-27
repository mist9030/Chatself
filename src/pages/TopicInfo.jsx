import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  collection, getDocs, query, orderBy,
  doc, updateDoc, deleteDoc, serverTimestamp
} from "firebase/firestore";
import { auth, db } from "../firebase";

export default function TopicInfo() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  const [resources, setResources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [renameModal, setRenameModal] = useState(false);
  const [renameName, setRenameName] = useState(decodeURIComponent(topicName || ""));
  const [activeTab, setActiveTab] = useState("all");

  const name = decodeURIComponent(topicName || "Topic");
  const emoji = decodeURIComponent(topicEmoji || "📚");
  const bg = decodeURIComponent(topicBg || "#E1F5EE");

  // encode helper — avoid double encoding
  const enc = (s) => encodeURIComponent(decodeURIComponent(s || ""));
  const topicPath = `/topic/${topicId}/${enc(topicName)}/${enc(topicEmoji)}/${enc(topicBg)}`;

  useEffect(() => {
    const fetchResources = async () => {
      const snap = await getDocs(
        query(collection(db, "users", uid, "topics", topicId, "resources"), orderBy("createdAt", "desc"))
      );
      setResources(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setLoading(false);
    };
    fetchResources();
  }, [topicId, uid]);

  const saveRename = async () => {
    if (!renameName.trim()) return;
    await updateDoc(doc(db, "users", uid, "topics", topicId), {
      name: renameName.trim(), updatedAt: serverTimestamp(),
    });
    setRenameModal(false);
    navigate(`/topic-info/${topicId}/${encodeURIComponent(renameName.trim())}/${enc(topicEmoji)}/${enc(topicBg)}`);
  };

  const deleteTopic = async () => {
    if (!window.confirm("Delete this topic and all its resources?")) return;
    const snap = await getDocs(collection(db, "users", uid, "topics", topicId, "resources"));
    for (const d of snap.docs) {
      await deleteDoc(doc(db, "users", uid, "topics", topicId, "resources", d.id));
    }
    await deleteDoc(doc(db, "users", uid, "topics", topicId));
    navigate("/");
  };

  const goToResource = (resId) => {
    navigate(`${topicPath}?scroll=${resId}`);
  };

  const stats = {
    all: resources.length,
    image: resources.filter(r => r.type === "image").length,
    pdf: resources.filter(r => r.type === "pdf" || r.type === "file").length,
    link: resources.filter(r => r.type === "link").length,
    text: resources.filter(r => r.type === "text").length,
    starred: resources.filter(r => r.isStarred).length,
  };

  const totalSize = resources.reduce((a, r) => a + (r.fileSize || 0), 0);
  const formatSize = (b) => b < 1024 * 1024 ? (b / 1024).toFixed(1) + " KB" : (b / 1024 / 1024).toFixed(1) + " MB";

  const filtered = activeTab === "all" ? resources :
    activeTab === "starred" ? resources.filter(r => r.isStarred) :
    activeTab === "pdf" ? resources.filter(r => r.type === "pdf" || r.type === "file") :
    resources.filter(r => r.type === activeTab);

  const typeIcon = (type) => {
    if (type === "image") return "🖼️";
    if (type === "pdf" || type === "file") return "📄";
    if (type === "link") return "🔗";
    return "📝";
  };

  const previewText = (r) => {
    if (r.type === "text") return r.content?.slice(0, 50) || "Note";
    if (r.type === "link") return r.linkTitle || r.content?.slice(0, 50) || "Link";
    if (r.type === "image") return "📷 Image";
    return r.fileName || "File";
  };

  return (
    <div className="home-page">
      <div className="topic-header">
        <button className="btn-icon" onClick={() => navigate(topicPath)}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <div style={{ flex: 1 }}>
          <p style={{ fontSize: 15, fontWeight: 600, color: "var(--text)" }}>Topic info</p>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: "auto" }}>

        {/* Hero */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "20px 16px 16px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ width: 64, height: 64, borderRadius: "50%", background: bg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, marginBottom: 10 }}>
            {emoji}
          </div>
          <p style={{ fontSize: 18, fontWeight: 600, color: "var(--text)", marginBottom: 4 }}>{name}</p>
          <p style={{ fontSize: 12, color: "var(--text3)" }}>{stats.all} resources · {totalSize > 0 ? formatSize(totalSize) : "0 KB"}</p>

          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            {[
              { icon: "✏️", label: "Rename", action: () => setRenameModal(true) },
              { icon: "💬", label: "Open", action: () => navigate(topicPath) },
              { icon: "🗑️", label: "Delete", action: deleteTopic, danger: true },
            ].map(btn => (
              <button key={btn.label} onClick={btn.action} style={{
                display: "flex", flexDirection: "column", alignItems: "center", gap: 3,
                padding: "8px 16px", borderRadius: 10, border: "1px solid var(--border)",
                background: "var(--bg2)", cursor: "pointer", fontSize: 10,
                color: btn.danger ? "#e53935" : "var(--text2)"
              }}>
                <span style={{ fontSize: 20 }}>{btn.icon}</span>
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Stats grid */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 1, background: "var(--border)", borderBottom: "1px solid var(--border)" }}>
          {[
            { label: "All", value: stats.all, key: "all" },
            { label: "Images", value: stats.image, key: "image" },
            { label: "Files", value: stats.pdf, key: "pdf" },
            { label: "Links", value: stats.link, key: "link" },
          ].map(s => (
            <div key={s.key} onClick={() => setActiveTab(s.key)} style={{
              background: activeTab === s.key ? "var(--bg2)" : "var(--bg)",
              padding: "10px 4px", textAlign: "center", cursor: "pointer"
            }}>
              <p style={{ fontSize: 18, fontWeight: 600, color: activeTab === s.key ? "var(--green)" : "var(--text)" }}>{s.value}</p>
              <p style={{ fontSize: 10, color: "var(--text3)" }}>{s.label}</p>
            </div>
          ))}
        </div>

        {/* Resource list */}
        <div style={{ padding: "8px 0" }}>
          {loading && <p style={{ textAlign: "center", color: "var(--text3)", padding: 20, fontSize: 13 }}>Loading...</p>}
          {!loading && filtered.length === 0 && (
            <div className="empty-state" style={{ height: 200 }}>
              <span style={{ fontSize: 32 }}>📭</span>
              <p style={{ fontSize: 14 }}>No resources here</p>
            </div>
          )}
          {filtered.map(r => (
            <div key={r.id} className="topic-item" onClick={() => goToResource(r.id)}>
              <div className="topic-avatar" style={{ background: bg, fontSize: 20, width: 40, height: 40 }}>
                {r.type === "image" && r.fileUrl
                  ? <img src={r.fileUrl} alt="" style={{ width: 40, height: 40, borderRadius: "50%", objectFit: "cover" }} />
                  : typeIcon(r.type)}
              </div>
              <div className="topic-info">
                <div className="topic-name" style={{ fontSize: 13 }}>{previewText(r)}</div>
                <div className="topic-preview">
                  {r.type}
                  {r.fileSize ? " · " + formatSize(r.fileSize) : ""}
                  {r.isStarred ? " · ⭐" : ""}
                  {r.isPinned ? " · 📌" : ""}
                  {r.tags?.length > 0 ? " · " + r.tags.join(" ") : ""}
                </div>
              </div>
              <svg viewBox="0 0 24 24" style={{width:16,height:16,stroke:"var(--text3)",fill:"none",strokeWidth:2,strokeLinecap:"round",flexShrink:0}}>
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </div>
          ))}
        </div>

      </div>

      {/* Rename modal */}
      {renameModal && (
        <div className="modal-overlay" onClick={() => setRenameModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title">Rename topic</div>
            <input className="modal-input" value={renameName}
              onChange={e => setRenameName(e.target.value)}
              onKeyDown={e => e.key === "Enter" && saveRename()} autoFocus />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setRenameModal(false)}>Cancel</button>
              <button className="btn-create" onClick={saveRename} disabled={!renameName.trim()}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}