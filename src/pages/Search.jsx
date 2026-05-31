import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs, query, orderBy } from "firebase/firestore";
import { auth, db } from "../firebase";

export default function Search() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [filter, setFilter] = useState("all");
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  const debounce = useRef(null);

  const doSearch = async (term) => {
    if (!term.trim()) { setResults([]); setSearched(false); return; }
    setSearching(true);
    const topicsSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
    const found = [];
    for (const tDoc of topicsSnap.docs) {
      const topic = { id: tDoc.id, ...tDoc.data() };
      const rSnap = await getDocs(collection(db,"users",uid,"topics",topic.id,"resources"));
      for (const rDoc of rSnap.docs) {
        const res = { id: rDoc.id, ...rDoc.data() };
        const haystack = [
          res.content, res.fileName, res.linkTitle,
          res.linkDomain, res.linkDescription,
          ...(res.tags||[])
        ].filter(Boolean).join(" ").toLowerCase();
        if (haystack.includes(term.toLowerCase())) found.push({ res, topic });
      }
    }
    setResults(found);
    setSearched(true);
    setSearching(false);
  };

  const handleChange = (val) => {
    setQ(val);
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => doSearch(val), 400);
  };

  const FILTERS = ["all","text","link","image","pdf","file"];
  const typeIcon  = (t) => ({ image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝" }[t]||"📦");
  const typeColor = (t) => ({ image:"#E8FAF0", pdf:"#FFF0EF", file:"#E3F2FD", link:"#E8F4FD", text:"#FFF8E1" }[t]||"var(--bg2)");

  const filtered = filter==="all" ? results : results.filter(r=>r.res.type===filter);

  const preview = (res) => {
    if (res.type==="text") return res.content?.slice(0,80);
    if (res.type==="link") return res.linkTitle || res.content;
    if (res.fileName) return res.fileName;
    return "Resource";
  };

  const highlight = (text, term) => {
    if (!text || !term) return text;
    const idx = text.toLowerCase().indexOf(term.toLowerCase());
    if (idx === -1) return text;
    return (
      <>
        {text.slice(0,idx)}
        <span style={{ background:"var(--gold)", color:"#000", borderRadius:2, padding:"0 1px" }}>{text.slice(idx, idx+term.length)}</span>
        {text.slice(idx+term.length)}
      </>
    );
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <h1 style={{ fontSize:18 }}>Search</h1>
        <div style={{ width:36 }}/>
      </div>

      {/* Search input */}
      <div className="search-wrap">
        <div className="search-input-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input
            className="search-input"
            placeholder="Search notes, links, files, tags..."
            value={q}
            onChange={e => handleChange(e.target.value)}
            autoFocus
          />
          {searching && <div className="splash-spinner" style={{ width:16, height:16, borderWidth:2, flexShrink:0 }}/>}
          {q && !searching && (
            <button onClick={() => { setQ(""); setResults([]); setSearched(false); }} style={{ background:"none", border:"none", cursor:"pointer", color:"var(--text3)", fontSize:16, padding:"0 4px" }}>✕</button>
          )}
        </div>
      </div>

      {/* Type filters */}
      {searched && results.length > 0 && (
        <div className="tag-filter-bar">
          {FILTERS.map(f => (
            <span key={f} className={`tag-filter-chip${filter===f?" active":""}`} onClick={() => setFilter(f)}>
              {f==="all" ? `All (${results.length})` : `${typeIcon(f)} ${f} (${results.filter(r=>r.res.type===f).length})`}
            </span>
          ))}
        </div>
      )}

      <div className="topic-list">
        {!searched && !q && (
          <div className="empty-state">
            <div className="empty-state-icon">🔍</div>
            <p>Search everything</p>
            <small>Find notes, links, files, and tags across all topics</small>
          </div>
        )}
        {searched && filtered.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-icon">🔍</div>
            <p>No results</p>
            <small>Try a different keyword or filter</small>
          </div>
        )}
        {filtered.map(({ res, topic }, i) => (
          <div
            key={i}
            className="starred-item"
            onClick={() => navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}?scroll=${res.id}`)}
          >
            <div style={{ width:46, height:46, borderRadius:14, background:typeColor(res.type), display:"flex", alignItems:"center", justifyContent:"center", fontSize:22, flexShrink:0 }}>
              {typeIcon(res.type)}
            </div>
            <div style={{ flex:1, minWidth:0 }}>
              <p style={{ fontSize:14, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                {highlight(preview(res), q)}
              </p>
              <p style={{ fontSize:12, color:"var(--text3)", marginTop:2 }}>
                {topic.emoji} {topic.name}
              </p>
              {res.tags?.length > 0 && (
                <div style={{ display:"flex", gap:4, marginTop:4, flexWrap:"wrap" }}>
                  {res.tags.map(t => (
                    <span key={t} style={{ fontSize:10, fontWeight:600, padding:"1px 6px", background:"var(--blue-bg)", color:"var(--blue)", borderRadius:5 }}>{t}</span>
                  ))}
                </div>
              )}
            </div>
            <span style={{ fontSize:10, fontWeight:700, padding:"2px 7px", borderRadius:6, background:"var(--bg2)", color:"var(--text3)", textTransform:"uppercase", letterSpacing:0.4, flexShrink:0 }}>{res.type}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
