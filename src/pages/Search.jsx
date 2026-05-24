import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, query, getDocs, orderBy } from "firebase/firestore";
import { auth, db } from "../firebase";

export default function Search() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  const doSearch = async (val) => {
    setQ(val);
    if (val.trim().length < 2) { setResults([]); setSearched(false); return; }
    setLoading(true);
    const keyword = val.toLowerCase();
    const found = [];

    const topicsSnap = await getDocs(
      query(collection(db, "users", uid, "topics"), orderBy("updatedAt", "desc"))
    );

    for (const topicDoc of topicsSnap.docs) {
      const topic = { id: topicDoc.id, ...topicDoc.data() };

      // topic name match
      if (topic.name.toLowerCase().includes(keyword)) {
        found.push({ kind: "topic", topic, label: topic.name, sub: "Topic" });
      }

      // resources inside topic
      const resSnap = await getDocs(
        query(collection(db, "users", uid, "topics", topic.id, "resources"), orderBy("createdAt", "desc"))
      );
      for (const resDoc of resSnap.docs) {
        const res = { id: resDoc.id, ...resDoc.data() };
        const searchable = [res.content, res.fileName, res.linkTitle].filter(Boolean).join(" ").toLowerCase();
        if (searchable.includes(keyword)) {
          found.push({
            kind: "resource",
            topic,
            res,
            label: res.content || res.fileName || res.linkTitle || "Resource",
            sub: topic.name,
          });
        }
      }
    }

    setResults(found);
    setSearched(true);
    setLoading(false);
  };

  const goTo = (item) => {
    navigate(`/topic/${item.topic.id}/${encodeURIComponent(item.topic.name)}/${encodeURIComponent(item.topic.emoji || "📚")}/${encodeURIComponent(item.topic.bg || "#E1F5EE")}`);
  };

  const typeIcon = (item) => {
    if (item.kind === "topic") return item.topic.emoji || "📚";
    const t = item.res?.type;
    if (t === "image") return "🖼️";
    if (t === "pdf") return "📄";
    if (t === "link") return "🔗";
    if (t === "file") return "📎";
    return "📝";
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <h1 style={{fontSize:18}}>Search</h1>
        <div style={{width:36}}/>
      </div>

      <div className="search-wrap" style={{paddingTop:12}}>
        <input
          className="search-input"
          placeholder="Search topics, notes, links, files..."
          value={q}
          onChange={e => doSearch(e.target.value)}
          autoFocus
        />
      </div>

      <div className="topic-list" style={{padding:"8px 0"}}>
        {loading && (
          <div className="empty-state"><p style={{fontSize:13}}>Searching...</p></div>
        )}
        {!loading && searched && results.length === 0 && (
          <div className="empty-state">
            <span>🔍</span>
            <p>No results for "{q}"</p>
          </div>
        )}
        {!loading && !searched && (
          <div className="empty-state">
            <span>🔍</span>
            <p>Type to search everything</p>
          </div>
        )}
        {results.map((item, i) => (
          <div key={i} className="topic-item" onClick={() => goTo(item)}>
            <div className="topic-avatar" style={{ background: item.topic.bg || "#E1F5EE", fontSize: 20 }}>
              {typeIcon(item)}
            </div>
            <div className="topic-info">
              <div className="topic-name" style={{fontSize:14}}>
                {item.label.slice(0, 60)}{item.label.length > 60 ? "..." : ""}
              </div>
              <div className="topic-preview">
                {item.kind === "topic" ? "Topic" : `In: ${item.sub}`}
              </div>
            </div>
            <div style={{fontSize:11,color:"#aaa",flexShrink:0}}>
              {item.kind === "resource" ? item.res.type : "topic"}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}