import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection, addDoc, onSnapshot, query,
  orderBy, serverTimestamp, doc, updateDoc, deleteDoc
} from "firebase/firestore";
import { auth, db } from "../firebase";
import TopicItem from "../components/TopicItem";
import { showToast } from "../lib/toast";

const EMOJIS = ["📚","💻","🤖","🔬","🗒️","🎯","🧪","💡","📝","🗄️","🎨","🏆","🔐","⚡","🌍","🎵"];
const BG_COLORS = ["#E1F5EE","#EEEDFE","#FAEEDA","#FAECE7","#E6F1FB","#EAF3DE","#FBEAF0","#F1EFE8","#E8F4FD","#FFF3E0","#FCE4EC","#F3E5F5"];

export default function Home({ user }) {
  const navigate = useNavigate();
  const [topics, setTopics] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [topicName, setTopicName] = useState("");
  const [selectedEmoji, setSelectedEmoji] = useState("📚");
  const [selectedBg, setSelectedBg] = useState(BG_COLORS[0]);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [menuTopic, setMenuTopic] = useState(null);
  const [renameModal, setRenameModal] = useState(null);
  const [renameName, setRenameName] = useState("");
  const [deleteModal, setDeleteModal] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    const q = query(collection(db, "users", user.uid, "topics"), orderBy("updatedAt", "desc"));
    return onSnapshot(q, snap => setTopics(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
  }, [user.uid]);

  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuTopic(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const createTopic = async () => {
    if (!topicName.trim()) return;
    setCreating(true);
    await addDoc(collection(db, "users", user.uid, "topics"), {
      name: topicName.trim(), emoji: selectedEmoji, bg: selectedBg,
      resourceCount: 0, lastPreview: "No resources yet",
      isPinned: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    setTopicName(""); setSelectedEmoji("📚"); setSelectedBg(BG_COLORS[0]);
    setShowModal(false); setCreating(false);
    showToast("✅ Topic created!");
  };

  const deleteTopic = async (topicId) => {
    const snap = await (await import("firebase/firestore")).getDocs(
      collection(db, "users", user.uid, "topics", topicId, "resources")
    );
    for (const d of snap.docs)
      await deleteDoc(doc(db, "users", user.uid, "topics", topicId, "resources", d.id));
    await deleteDoc(doc(db, "users", user.uid, "topics", topicId));
    setDeleteModal(null); setMenuTopic(null);
    showToast("🗑️ Topic deleted");
  };

  const togglePin = async (topic) => {
    await updateDoc(doc(db, "users", user.uid, "topics", topic.id), {
      isPinned: !topic.isPinned, updatedAt: serverTimestamp(),
    });
    setMenuTopic(null);
    showToast(topic.isPinned ? "📌 Unpinned" : "📌 Pinned to top");
  };

  const saveRename = async () => {
    if (!renameName.trim()) return;
    await updateDoc(doc(db, "users", user.uid, "topics", renameModal.id), {
      name: renameName.trim(), updatedAt: serverTimestamp(),
    });
    setRenameModal(null);
    showToast("✅ Renamed");
  };

  const pinned   = topics.filter(t => t.isPinned);
  const unpinned = topics.filter(t => !t.isPinned);
  const filter   = arr => arr.filter(t => t.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="home-page">
      {/* Header */}
      <div className="home-header">
        <div className="header-logo">
          <div className="header-logo-icon">💬</div>
          <h1>Chatself</h1>
        </div>
        <button className="btn-icon" onClick={() => navigate("/profile")}>
          {user.photoURL
            ? <img src={user.photoURL} referrerPolicy="no-referrer" alt="" style={{ width: 30, height: 30, borderRadius: "50%", border: "2px solid var(--green)" }} />
            : <div style={{ width: 30, height: 30, borderRadius: "50%", background: "var(--green)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700 }}>
                {user.displayName?.[0] || "U"}
              </div>
          }
        </button>
      </div>

      {/* Search */}
      <div className="search-wrap">
        <div className="search-input-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input className="search-input" placeholder="Search topics..." value={search} onChange={e => setSearch(e.target.value)} />
          {search && (
            <button onClick={() => setSearch("")} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text3)", fontSize: 16, padding: "0 4px" }}>✕</button>
          )}
        </div>
      </div>

      {/* Topic list */}
      <div className="topic-list">
        {pinned.length > 0 && filter(pinned).length > 0 && (
          <>
            <div className="section-label">📌 Pinned</div>
            {filter(pinned).map(t => <TopicItem key={t.id} topic={t} onLongPress={() => setMenuTopic(t)} />)}
            <div className="section-label" style={{ marginTop: 4 }}>All Topics</div>
          </>
        )}
        {filter(unpinned).length === 0 && filter(pinned).length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">💬</div>
            <p>{search ? "No topics found" : "Create your first topic"}</p>
            <small>{search ? `No results for "${search}"` : "Tap ✏️ below to get started"}</small>
          </div>
        ) : (
          filter(unpinned).map(t => <TopicItem key={t.id} topic={t} onLongPress={() => setMenuTopic(t)} />)
        )}
      </div>

      <button className="fab" onClick={() => setShowModal(true)}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
      </button>

      {/* Bottom nav */}
      <div className="bottom-nav">
        <button className="nav-item active">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          Topics
        </button>
        <button className="nav-item" onClick={() => navigate("/starred")}>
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

      {/* Context menu */}
      {menuTopic && (
        <div className="modal-overlay" onClick={() => setMenuTopic(null)}>
          <div className="modal-sheet" ref={menuRef} onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "0 4px 16px", borderBottom: "1px solid var(--border)", marginBottom: 8 }}>
              <div style={{ width: 46, height: 46, borderRadius: 16, background: menuTopic.bg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 24, boxShadow: "0 2px 8px rgba(0,0,0,0.08)" }}>
                {menuTopic.emoji}
              </div>
              <div>
                <p style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>{menuTopic.name}</p>
                <p style={{ fontSize: 12, color: "var(--text3)" }}>{menuTopic.resourceCount || 0} resources</p>
              </div>
            </div>
            <div className="menu-list">
              {[
                { icon: "✏️", label: "Rename", action: () => { setRenameModal(menuTopic); setRenameName(menuTopic.name); setMenuTopic(null); }, bg: "var(--bg2)" },
                { icon: "📌", label: menuTopic.isPinned ? "Unpin" : "Pin to top", action: () => togglePin(menuTopic), bg: "var(--bg2)" },
                { icon: "🗑️", label: "Delete topic", action: () => { setDeleteModal(menuTopic); setMenuTopic(null); }, danger: true },
              ].map(item => (
                <div key={item.label} className={`menu-item${item.danger ? " menu-danger" : ""}`} onClick={item.action}>
                  <div className="menu-item-icon" style={{ background: item.danger ? "var(--red-bg)" : item.bg }}>{item.icon}</div>
                  {item.label}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm modal */}
      {deleteModal && (
        <div className="modal-overlay" onClick={() => setDeleteModal(null)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div style={{ textAlign: "center", padding: "8px 0 20px" }}>
              <div style={{ fontSize: 48, marginBottom: 12 }}>🗑️</div>
              <p style={{ fontSize: 17, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>Delete "{deleteModal.name}"?</p>
              <p style={{ fontSize: 13, color: "var(--text3)", lineHeight: 1.5 }}>All resources inside will be permanently deleted. This cannot be undone.</p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setDeleteModal(null)}>Cancel</button>
              <button onClick={() => deleteTopic(deleteModal.id)} style={{ flex: 1, padding: "13px", border: "none", borderRadius: "var(--radius)", fontSize: 14, fontWeight: 700, color: "#fff", background: "var(--red)", cursor: "pointer" }}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename modal */}
      {renameModal && (
        <div className="modal-overlay" onClick={() => setRenameModal(null)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title">Rename topic</div>
            <input className="modal-input" value={renameName} onChange={e => setRenameName(e.target.value)}
              onKeyDown={e => e.key === "Enter" && saveRename()} autoFocus />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setRenameModal(null)}>Cancel</button>
              <button className="btn-create" onClick={saveRename} disabled={!renameName.trim()}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Create topic modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title">New Topic</div>
            <input className="modal-input" placeholder="Topic name (e.g. OS Final, Project)"
              value={topicName} onChange={e => setTopicName(e.target.value)}
              onKeyDown={e => e.key === "Enter" && createTopic()} autoFocus />
            <p style={{ fontSize: 12, fontWeight: 600, color: "var(--text3)", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>Choose icon</p>
            <div className="emoji-row">
              {EMOJIS.map(em => (
                <div key={em} className={`emoji-opt${selectedEmoji === em ? " selected" : ""}`} onClick={() => setSelectedEmoji(em)}>{em}</div>
              ))}
            </div>
            <p style={{ fontSize: 12, fontWeight: 600, color: "var(--text3)", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>Choose color</p>
            <div className="color-row">
              {BG_COLORS.map(bg => (
                <div key={bg} className={`color-opt${selectedBg === bg ? " selected" : ""}`} style={{ background: bg }} onClick={() => setSelectedBg(bg)} />
              ))}
            </div>
            {/* Preview */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", background: "var(--bg2)", borderRadius: "var(--radius)", marginBottom: 16, border: "1px solid var(--border)" }}>
              <div style={{ width: 44, height: 44, borderRadius: 14, background: selectedBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>{selectedEmoji}</div>
              <div>
                <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>{topicName || "Topic name"}</p>
                <p style={{ fontSize: 12, color: "var(--text3)" }}>Preview</p>
              </div>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setShowModal(false)}>Cancel</button>
              <button className="btn-create" onClick={createTopic} disabled={!topicName.trim() || creating}>
                {creating ? "Creating..." : "Create Topic"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
