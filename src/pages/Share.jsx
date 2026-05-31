import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, getDocs, query,
  orderBy, serverTimestamp, updateDoc, doc, increment
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getLinkPreview } from "../lib/linkPreview";
import { showToast } from "../lib/toast";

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
    const params = new URLSearchParams(location.search);
    const title = params.get("title") || "";
    const text  = params.get("text")  || "";
    const url   = params.get("url")   || "";
    if (!title && !text && !url) { navigate("/"); return; }
    setSharedData({ title, text, url });
    getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")))
      .then(snap => { setTopics(snap.docs.map(d=>({id:d.id,...d.data()}))); setLoading(false); });
  }, [uid, location.search, navigate]);

  const content = () => {
    if (!sharedData) return "";
    return sharedData.url || sharedData.text || sharedData.title;
  };

  const saveToTopic = async (topic) => {
    if (saving) return;
    setSaving(true); setSelectedTopic(topic.id);
    const c = content();
    const isLink = c.startsWith("http://") || c.startsWith("https://");
    try {
      if (isLink) {
        const docRef = await addDoc(collection(db,"users",uid,"topics",topic.id,"resources"), {
          type:"link", content:c,
          linkTitle: sharedData.title || c, linkDescription:"", linkImage:"",
          linkDomain: (() => { try { return new URL(c).hostname.replace("www.",""); } catch { return ""; } })(),
          isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
        });
        await updateDoc(doc(db,"users",uid,"topics",topic.id), {
          lastPreview:"🔗 "+c.slice(0,40), updatedAt:serverTimestamp(), resourceCount:increment(1)
        });
        getLinkPreview(c).then(p => {
          if (p) updateDoc(doc(db,"users",uid,"topics",topic.id,"resources",docRef.id), {
            linkTitle:p.title||c, linkDescription:p.description||"", linkImage:p.image||"", linkDomain:p.domain||"",
          });
        }).catch(()=>{});
      } else {
        await addDoc(collection(db,"users",uid,"topics",topic.id,"resources"), {
          type:"text", content:c, isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
        });
        await updateDoc(doc(db,"users",uid,"topics",topic.id), {
          lastPreview:c.slice(0,50), updatedAt:serverTimestamp(), resourceCount:increment(1)
        });
      }
      setDone(true);
      setTimeout(() => navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}`), 700);
    } catch(e) {
      console.error(e);
      showToast("❌ Failed to save");
      setSaving(false); setSelectedTopic(null);
    }
  };

  if (loading) return (
    <div className="splash">
      <div className="splash-logo">💬</div>
      <p className="splash-name">Saving...</p>
      <div className="splash-spinner" style={{ marginTop:12 }}/>
    </div>
  );

  const c = content();
  const isLink = c.startsWith("http://") || c.startsWith("https://");

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
        <h1 style={{ fontSize:18 }}>Save to Chatself</h1>
        <div style={{ width:36 }}/>
      </div>

      {/* Preview card */}
      <div style={{ margin:"14px 16px 4px", background:"var(--bg2)", borderRadius:"var(--radius)", padding:"14px 16px", border:"1px solid var(--border)" }}>
        <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:8 }}>
          <div style={{ width:32, height:32, borderRadius:10, background: isLink?"#E8F4FD":"#FFF8E1", display:"flex", alignItems:"center", justifyContent:"center", fontSize:16 }}>
            {isLink ? "🔗" : "📝"}
          </div>
          <div>
            <p style={{ fontSize:11, fontWeight:700, color:"var(--text3)", textTransform:"uppercase", letterSpacing:0.5 }}>Saving {isLink?"Link":"Note"}</p>
          </div>
        </div>
        <p style={{ fontSize:13, color:"var(--text)", wordBreak:"break-all", lineHeight:1.5 }}>
          {c.slice(0,140)}{c.length>140?"...":""}
        </p>
      </div>

      <p style={{ fontSize:12, fontWeight:700, color:"var(--text3)", padding:"12px 18px 6px", textTransform:"uppercase", letterSpacing:0.8 }}>
        Choose a topic
      </p>

      <div className="topic-list">
        {done && (
          <div className="empty-state">
            <div className="empty-state-icon">✅</div>
            <p>Saved!</p>
            <small>Opening topic...</small>
          </div>
        )}
        {!done && topics.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-icon">📂</div>
            <p>No topics yet</p>
            <small>Create a topic first from the home screen</small>
          </div>
        )}
        {!done && topics.map(topic => (
          <div
            key={topic.id}
            className="topic-item"
            onClick={() => saveToTopic(topic)}
            style={{ opacity: saving && selectedTopic!==topic.id ? 0.4 : 1 }}
          >
            <div className="topic-avatar" style={{ background:topic.bg||"#E1F5EE" }}>
              {saving && selectedTopic===topic.id ? "⏳" : topic.emoji||"📚"}
            </div>
            <div className="topic-info">
              <div className="topic-name">{topic.name}</div>
              <div className="topic-preview">{topic.resourceCount||0} resources</div>
            </div>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round">
              <polyline points="9 18 15 12 9 6"/>
            </svg>
          </div>
        ))}
      </div>
    </div>
  );
}
