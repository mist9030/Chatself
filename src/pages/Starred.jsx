import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, query, onSnapshot, orderBy, getDocs } from "firebase/firestore";
import { auth, db } from "../firebase";

export default function Starred() {
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    const fetchStarred = async () => {
      const topicsSnap = await getDocs(
        query(collection(db, "users", uid, "topics"), orderBy("updatedAt", "desc"))
      );
      const all = [];
      for (const topicDoc of topicsSnap.docs) {
        const topic = { id: topicDoc.id, ...topicDoc.data() };
        const resSnap = await getDocs(
          query(collection(db, "users", uid, "topics", topic.id, "resources"), orderBy("createdAt", "desc"))
        );
        for (const resDoc of resSnap.docs) {
          const res = { id: resDoc.id, ...resDoc.data() };
          if (res.isStarred) {
            all.push({ res, topic });
          }
        }
      }
      setStarred(all);
      setLoading(false);
    };
    fetchStarred();
  }, [uid]);

  const typeIcon = (type) => {
    if (type === "image") return "🖼️";
    if (type === "pdf") return "📕";
    if (type === "file") return "📄";
    if (type === "link") return "🔗";
    return "📝";
  };

  const preview = (res) => {
    if (res.type === "text") return res.content?.slice(0, 60);
    if (res.type === "link") return res.content?.slice(0, 60);
    if (res.fileName) return res.fileName;
    return "Resource";
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <h1 style={{ fontSize: 18 }}>Starred</h1>
        <div style={{ width: 36 }} />
      </div>

      <div className="topic-list">
        {loading && (
          <div className="empty-state"><p style={{ fontSize: 13 }}>Loading...</p></div>
        )}
        {!loading && starred.length === 0 && (
          <div className="empty-state">
            <span>⭐</span>
            <p>No starred resources yet</p>
          </div>
        )}
        {starred.map(({ res, topic }, i) => (
          <div
            key={i}
            className="topic-item"
            onClick={() => navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji || "📚")}/${encodeURIComponent(topic.bg || "#E1F5EE")}`)}
          >
            <div className="topic-avatar" style={{ background: topic.bg || "#E1F5EE", fontSize: 22 }}>
              {typeIcon(res.type)}
            </div>
            <div className="topic-info">
              <div className="topic-name" style={{ fontSize: 14 }}>
                {preview(res)}
              </div>
              <div className="topic-preview">
                {topic.emoji} {topic.name}
              </div>
            </div>
            <div style={{ fontSize: 11, color: "#aaa" }}>{res.type}</div>
          </div>
        ))}
      </div>
    </div>
  );
}