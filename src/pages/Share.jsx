import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, getDocs, query,
  orderBy, serverTimestamp, updateDoc, doc, increment
} from "firebase/firestore";
import { auth, db } from "../firebase";

export default function Share() {
  const navigate = useNavigate();
  const location = useLocation();
  const uid = auth.currentUser?.uid;
  const [topics, setTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState(null);
  const [sharedData, setSharedData] = useState(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    // Service worker POST /share -> GET /share?title=&text=&url= redirect করে
    const params = new URLSearchParams(location.search);
    const title = params.get("title") || "";
    const text = params.get("text") || "";
    const url = params.get("url") || "";

    if (!title && !text && !url) {
      navigate("/");
      return;
    }

    setSharedData({ title, text, url });

    getDocs(query(collection(db, "users", uid, "topics"), orderBy("updatedAt", "desc")))
      .then(snap => {
        setTopics(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setLoading(false);
      });
  }, [uid, location.search, navigate]);

  const getContent = () => {
    if (!sharedData) return "";
    const { title, text, url } = sharedData;
    if (url) return url;
    if (text) return text;
    return title;
  };

  const saveToTopic = async (topic) => {
    if (saving) return;
    setSaving(true);
    setSelectedTopic(topic.id);
    const content = getContent();
    const isLink = content.startsWith("http://") || content.startsWith("https://");

    try {
      if (isLink) {
        await addDoc(collection(db, "users", uid, "topics", topic.id, "resources"), {
          type: "link", content,
          linkTitle: sharedData.title || content,
          linkDescription: "", linkImage: "",
          linkDomain: (() => { try { return new URL(content).hostname.replace("www.", ""); } catch { return ""; } })(),
          isStarred: false, isPinned: false, tags: [],
          createdAt: serverTimestamp(),
        });
        await updateDoc(doc(db, "users", uid, "topics", topic.id), {
          lastPreview: "🔗 " + content.slice(0, 40),
          updatedAt: serverTimestamp(),
          resourceCount: increment(1),
        });
      } else {
        await addDoc(collection(db, "users", uid, "topics", topic.id, "resources"), {
          type: "text", content,
          isStarred: false, isPinned: false, tags: [],
          createdAt: serverTimestamp(),
        });
        await updateDoc(doc(db, "users", uid, "topics", topic.id), {
          lastPreview: content.slice(0, 50),
          updatedAt: serverTimestamp(),
          resourceCount: increment(1),
        });
      }
      setDone(true);
      setTimeout(() => {
        navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji || "📚")}/${encodeURIComponent(topic.bg || "#E1F5EE")}`);
      }, 700);
    } catch (err) {
      console.error(err);
      setSaving(false);
      setSelectedTopic(null);
    }
  };

  if (loading) return (
    <div className="splash">
      <div className="splash-logo">💬</div>
      <p className="splash-name">Loading...</p>
    </div>
  );

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
        <h1 style={{fontSize:18}}>Save to topic</h1>
        <div style={{width:36}}/>
      </div>

      {/* Preview of what's being shared */}
      <div style={{ padding: "12px 16px", background: "var(--bg2)", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <p style={{ fontSize: 11, color: "var(--text3)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>Saving</p>
        <p style={{ fontSize: 13, color: "var(--text)", wordBreak: "break-all", lineHeight: 1.4 }}>
          {getContent()?.slice(0, 120)}{getContent()?.length > 120 ? "..." : ""}
        </p>
      </div>

      <p style={{ fontSize: 12, color: "var(--text3)", padding: "10px 18px 4px", textTransform: "uppercase", letterSpacing: 0.5, flexShrink: 0 }}>
        Choose a topic
      </p>

      <div className="topic-list">
        {done && (
          <div className="empty-state">
            <span>✅</span>
            <p>Saved! Opening topic...</p>
          </div>
        )}
        {!done && topics.length === 0 && (
          <div className="empty-state">
            <span>📂</span>
            <p>No topics yet. Create one first.</p>
          </div>
        )}
        {!done && topics.map(topic => (
          <div
            key={topic.id}
            className="topic-item"
            onClick={() => saveToTopic(topic)}
            style={{ opacity: saving && selectedTopic !== topic.id ? 0.4 : 1 }}
          >
            <div className="topic-avatar" style={{ background: topic.bg || "#E1F5EE" }}>
              {saving && selectedTopic === topic.id ? "⏳" : topic.emoji || "📚"}
            </div>
            <div className="topic-info">
              <div className="topic-name">{topic.name}</div>
              <div className="topic-preview">{topic.resourceCount || 0} resources</div>
            </div>
            <svg viewBox="0 0 24 24" style={{width:16,height:16,stroke:"var(--text3)",fill:"none",strokeWidth:2,strokeLinecap:"round",flexShrink:0}}>
              <polyline points="9 18 15 12 9 6"/>
            </svg>
          </div>
        ))}
      </div>
    </div>
  );
}