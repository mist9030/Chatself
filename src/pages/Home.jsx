import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import {
  collection, addDoc, onSnapshot, query,
  orderBy, serverTimestamp, doc, updateDoc, deleteDoc
} from "firebase/firestore";
import { auth, db } from "../firebase";
import TopicItem from "../components/TopicItem";

const EMOJIS = ["📚","💻","🤖","🔬","🗒️","🎯","🧪","💡","📝","🗄️","🎨","🏆"];
const BG_COLORS = ["#E1F5EE","#EEEDFE","#FAEEDA","#FAECE7","#E6F1FB","#EAF3DE","#FBEAF0","#F1EFE8"];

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
  const menuRef = useRef(null);

  useEffect(() => {
    const q = query(
      collection(db, "users", user.uid, "topics"),
      orderBy("updatedAt", "desc")
    );
    const unsub = onSnapshot(q, snap => {
      setTopics(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, [user.uid]);

  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuTopic(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const createTopic = async () => {
    if (!topicName.trim()) return;
    setCreating(true);
    await addDoc(collection(db, "users", user.uid, "topics"), {
      name: topicName.trim(),
      emoji: selectedEmoji,
      bg: selectedBg,
      resourceCount: 0,
      lastPreview: "No resources yet",
      isPinned: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setTopicName("");
    setSelectedEmoji("📚");
    setSelectedBg(BG_COLORS[0]);
    setShowModal(false);
    setCreating(false);
  };

  const deleteTopic = async (topicId) => {
    if (!window.confirm("Delete this topic? All resources will be lost.")) return;
    await deleteDoc(doc(db, "users", user.uid, "topics", topicId));
    setMenuTopic(null);
  };

  const togglePin = async (topic) => {
    await updateDoc(doc(db, "users", user.uid, "topics", topic.id), {
      isPinned: !topic.isPinned,
      updatedAt: serverTimestamp(),
    });
    setMenuTopic(null);
  };

  const openRename = (topic) => {
    setRenameModal(topic);
    setRenameName(topic.name);
    setMenuTopic(null);
  };

  const saveRename = async () => {
    if (!renameName.trim()) return;
    await updateDoc(doc(db, "users", user.uid, "topics", renameModal.id), {
      name: renameName.trim(),
      updatedAt: serverTimestamp(),
    });
    setRenameModal(null);
  };

  const pinned = topics.filter(t => t.isPinned);
  const unpinned = topics.filter(t => !t.isPinned);
  const filtered = (arr) => arr.filter(t =>
    t.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="home-page">
      <div className="home-header">
        <h1>Chatself</h1>
        <div style={{ display: "flex", gap: 4 }}>
          <button className="btn-icon">
            <img src={user.photoURL} alt="" style={{ width: 28, height: 28, borderRadius: "50%" }} />
          </button>
          <button className="btn-icon" onClick={() => signOut(auth)}>
            <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round",strokeLinejoin:"round"}}>
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          </button>
        </div>
      </div>

      <div className="search-wrap">
        <input
          className="search-input"
          placeholder="Search topics..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="topic-list">
        {pinned.length > 0 && filtered(pinned).length > 0 && (
          <>
            <div className="section-label">📌 Pinned</div>
            {filtered(pinned).map(topic => (
              <TopicItem
                key={topic.id}
                topic={topic}
                onLongPress={() => setMenuTopic(topic)}
              />
            ))}
            <div className="section-label">All topics</div>
          </>
        )}
        {filtered(unpinned).length === 0 && filtered(pinned).length === 0 ? (
          <div className="empty-state">
            <span>💬</span>
            <p>{search ? "No topics found" : "Tap ✏️ to create your first topic"}</p>
          </div>
        ) : (
          filtered(unpinned).map(topic => (
            <TopicItem
              key={topic.id}
              topic={topic}
              onLongPress={() => setMenuTopic(topic)}
            />
          ))
        )}
      </div>

      <button className="fab" onClick={() => setShowModal(true)}>✏️</button>

      <div className="bottom-nav">
        <button className="nav-item active">
          <svg viewBox="0 0 24 24" style={{width:22,height:22,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round"}}>
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          Topics
        </button>
        <button className="nav-item" onClick={() => navigate("/starred")}>
  <svg viewBox="0 0 24 24" style={{width:22,height:22,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round"}}>
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
  </svg>
  Starred
</button>
        <button className="nav-item" onClick={() => navigate("/search")}>
          <svg viewBox="0 0 24 24" style={{width:22,height:22,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round"}}>
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          Search
        </button>
        <button className="nav-item" onClick={() => navigate("/profile")}>          <svg viewBox="0 0 24 24" style={{width:22,height:22,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round"}}>
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
            <circle cx="12" cy="7" r="4"/>
          </svg>
          Profile
        </button>
      </div>

      {/* Context menu */}
      {menuTopic && (
        <div className="modal-overlay" onClick={() => setMenuTopic(null)}>
          <div className="modal-sheet" ref={menuRef} onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 4px 14px" }}>
              <div style={{ width: 40, height: 40, borderRadius: "50%", background: menuTopic.bg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>
                {menuTopic.emoji}
              </div>
              <p style={{ fontSize: 15, fontWeight: 600, color: "#111" }}>{menuTopic.name}</p>
            </div>
            <div className="menu-list">
              <div className="menu-item" onClick={() => openRename(menuTopic)}>
                <span>✏️</span> Rename
              </div>
              <div className="menu-item" onClick={() => togglePin(menuTopic)}>
                <span>📌</span> {menuTopic.isPinned ? "Unpin" : "Pin to top"}
              </div>
              <div className="menu-item menu-danger" onClick={() => deleteTopic(menuTopic.id)}>
                <span>🗑️</span> Delete topic
              </div>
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
            <input
              className="modal-input"
              value={renameName}
              onChange={e => setRenameName(e.target.value)}
              onKeyDown={e => e.key === "Enter" && saveRename()}
              autoFocus
            />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setRenameModal(null)}>Cancel</button>
              <button className="btn-create" onClick={saveRename} disabled={!renameName.trim()}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Create modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title">New topic</div>
            <input
              className="modal-input"
              placeholder="Topic name (e.g. OS Final, Project)"
              value={topicName}
              onChange={e => setTopicName(e.target.value)}
              onKeyDown={e => e.key === "Enter" && createTopic()}
              autoFocus
            />
            <div className="emoji-row">
              {EMOJIS.map(em => (
                <div key={em} className={`emoji-opt${selectedEmoji === em ? " selected" : ""}`} onClick={() => setSelectedEmoji(em)}>{em}</div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
              {BG_COLORS.map(bg => (
                <div key={bg} onClick={() => setSelectedBg(bg)} style={{ width: 24, height: 24, borderRadius: "50%", background: bg, cursor: "pointer", border: selectedBg === bg ? "2.5px solid #25D366" : "2px solid #e8e8e8" }} />
              ))}
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setShowModal(false)}>Cancel</button>
              <button className="btn-create" onClick={createTopic} disabled={!topicName.trim() || creating}>{creating ? "Creating..." : "Create topic"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}