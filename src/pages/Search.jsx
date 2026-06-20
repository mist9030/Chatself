import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs, query, orderBy } from "firebase/firestore";
import { auth, db } from "../firebase";

const TYPE_ICON  = { image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝", video:"🎬", audio:"🎵" };
const TYPE_COLOR = { image:"#E8FAF0", pdf:"#FFF0EF", file:"#E3F2FD", link:"#E8F4FD", text:"#FFF8E1", video:"#F3E5F5", audio:"#FFF3E0" };
const FILTERS    = ["all","text","link","image","pdf","video","audio","file"];
const HINTS      = ["#Exam","#Important","#Assignment","PDF","screenshot","https://","youtube","notes"];

export default function Search() {
  const [q, setQ]           = useState("");
  const [results, setR]     = useState([]);
  const [loading, setL]     = useState(false);
  const [done, setD]        = useState(false);
  const [filter, setF]      = useState("all");
  const [dateFilter, setDF] = useState("all");
  const navigate = useNavigate();
  const uid      = auth.currentUser?.uid;
  const timer    = useRef(null);
  const inputRef = useRef(null);
  const cache    = useRef(null);  // full resource index cache

  // Fix #8: Invalidate cache when topic list changes (user added/deleted)
  const buildIndex = async (forceRefresh = false) => {
    if (cache.current && !forceRefresh) return cache.current;
    const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
    const activeTopics = tSnap.docs
      .map(tDoc => ({ id:tDoc.id, ...tDoc.data() }))
      .filter(topic => !topic.isArchived);

    const perTopicResults = await Promise.all(activeTopics.map(async (topic) => {
      const rSnap = await getDocs(collection(db,"users",uid,"topics",topic.id,"resources"));
      return rSnap.docs.map(rDoc => {
        const res = { id:rDoc.id, ...rDoc.data() };
        const hay = [
          res.content, res.fileName, res.linkTitle, res.linkDomain,
          res.linkDescription, res.ocrText, ...(res.tags||[]),
        ].filter(Boolean).join(" ").toLowerCase();
        return { res, topic, hay };
      });
    }));

    const index = perTopicResults.flat();
    cache.current = index;
    return index;
  };

  const doSearch = async (term, forceRefresh = false) => {
    if (!term.trim()) { setR([]); setD(false); return; }
    setL(true);
    try {
      const index = await buildIndex(forceRefresh);
      const lc = term.toLowerCase();
      const found = index
        .filter(({ hay }) => hay.includes(lc))
        .map(({ res, topic }) => ({ res, topic }));
      setR(found); setD(true);
    } catch(e) {
      if (e.name !== "AbortError") console.error(e);
    }
    setL(false);
  };

  const onChange = v => {
    setQ(v);
    clearTimeout(timer.current);
    if (!v.trim()) { cache.current = null; setR([]); setD(false); return; }
    timer.current = setTimeout(() => doSearch(v), 380);
  };

  // Fix #4: Hint buttons actually fill the search input and trigger search
  const applyHint = (hint) => {
    setQ(hint);
    inputRef.current?.focus();
    clearTimeout(timer.current);
    doSearch(hint, true);
  };

  const hl = (text, term) => {
    if (!text || !term) return text;
    const idx = text.toLowerCase().indexOf(term.toLowerCase());
    if (idx === -1) return text;
    return (
      <>{text.slice(0,idx)}
        <mark style={{background:"var(--amber-bg)",color:"var(--amber)",borderRadius:2,padding:"0 1px"}}>
          {text.slice(idx,idx+term.length)}
        </mark>
        {text.slice(idx+term.length)}
      </>
    );
  };

  const preview = r => {
    if (r.type==="text") return r.content?.slice(0,80);
    if (r.type==="link") return r.linkTitle || r.content;
    return r.fileName || "Resource";
  };

  const dateMs = { today:86400000, week:604800000, month:2592000000 };
  const dateFiltered = dateFilter==="all" ? results : results.filter(({res}) => {
    const ts = res.createdAt?.toMillis?.();
    return ts && (Date.now() - ts) <= dateMs[dateFilter];
  });
  const filtered = filter==="all" ? dateFiltered : dateFiltered.filter(r=>r.res.type===filter||(filter==="pdf"&&r.res.type==="file"));
  const counts = {
    all: results.length,
    ...Object.fromEntries(FILTERS.slice(1).map(f=>[f, results.filter(r=>r.res.type===f||(f==="pdf"&&r.res.type==="file")).length]))
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Search</h1>
        {/* Fix: Refresh cache button */}
        <button className="btn-icon" onClick={()=>{ cache.current=null; if(q.trim()) doSearch(q,true); }} title="Refresh index">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
          </svg>
        </button>
      </div>

      <div className="search-wrap">
        <div className="search-box">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input ref={inputRef} className="search-input"
            placeholder="Search notes, links, files, tags..."
            value={q} onChange={e=>onChange(e.target.value)}
            autoFocus autoComplete="off" autoCorrect="off" spellCheck="false"
            onKeyDown={e=>{ if(e.key==="Enter"&&q.trim()) doSearch(q,true); }}
          />
          {loading && <div className="splash-spinner" style={{width:16,height:16,borderWidth:2,flexShrink:0}}/>}
          {q && !loading && <button className="search-clear" onClick={()=>{setQ("");setR([]);setD(false);cache.current=null;}}>✕</button>}
        </div>
      </div>

      {done && results.length>0 && (
        <>
          <div className="tag-bar">
            {FILTERS.filter(f=>f==="all"||counts[f]>0).map(f=>(
              <span key={f} className={`tag-pill${filter===f?" active":""}`} onClick={()=>setF(f)}>
                {f==="all" ? `All (${counts.all})` : `${TYPE_ICON[f]||"📦"} ${f} (${counts[f]})`}
              </span>
            ))}
          </div>
          <div className="tag-bar" style={{borderTop:"1px solid var(--border)",paddingTop:6}}>
            {[["all","Any time"],["today","Today"],["week","This week"],["month","This month"]].map(([val,label])=>(
              <span key={val} className={`tag-pill${dateFilter===val?" active":""}`} onClick={()=>setDF(val)}>
                📅 {label}
              </span>
            ))}
          </div>
        </>
      )}

      <div className="topic-list">
        {!done && !q && (
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",padding:"48px 32px",textAlign:"center",gap:12}}>
            <div style={{width:72,height:72,borderRadius:22,background:"var(--bg3)",border:"1px solid var(--border)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:32}}>🔍</div>
            <p style={{fontSize:17,fontWeight:700,color:"var(--text)"}}>Search everything</p>
            <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,maxWidth:240}}>Find notes, links, files, and tags across all your topics instantly.</p>
            {/* Fix #4: Hint buttons actually work now */}
            <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:4,justifyContent:"center"}}>
              {HINTS.map(hint=>(
                <button key={hint} onClick={()=>applyHint(hint)}
                  style={{padding:"6px 14px",border:"1.5px solid var(--border2)",borderRadius:20,
                    background:"var(--bg2)",color:"var(--text3)",fontSize:12,fontWeight:600,
                    cursor:"pointer",transition:"all 0.15s"}}
                  onMouseEnter={e=>{e.target.style.background="var(--bg3)";e.target.style.color="var(--text)";}}
                  onMouseLeave={e=>{e.target.style.background="var(--bg2)";e.target.style.color="var(--text3)";}}>
                  {hint}
                </button>
              ))}
            </div>
          </div>
        )}

        {done && filtered.length===0 && (
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",padding:"48px 32px",textAlign:"center",gap:12}}>
            <div style={{width:72,height:72,borderRadius:22,background:"var(--bg3)",border:"1px solid var(--border)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:32}}>😶</div>
            <p style={{fontSize:17,fontWeight:700,color:"var(--text)"}}>No results for "{q}"</p>
            <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,maxWidth:240}}>Try a different keyword, a tag like #Exam, or tap refresh to re-index.</p>
          </div>
        )}

        {filtered.map(({res,topic},i)=>(
          <div key={i} className="list-item"
            onClick={()=>navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}?scroll=${res.id}`, { replace: true })}>
            <div style={{width:46,height:46,borderRadius:14,background:TYPE_COLOR[res.type]||"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>
              {TYPE_ICON[res.type]||"📦"}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <p style={{fontSize:14,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{hl(preview(res),q)}</p>
              <p style={{fontSize:12,color:"var(--text3)",marginTop:2}}>{topic.emoji} {topic.name}</p>
              {res.tags?.length>0 && (
                <div style={{display:"flex",gap:4,marginTop:4,flexWrap:"wrap"}}>
                  {res.tags.map(t=><span key={t} style={{fontSize:10,fontWeight:700,padding:"1px 6px",background:"var(--accent-bg)",color:"var(--accent)",borderRadius:5}}>{t}</span>)}
                </div>
              )}
            </div>
            <span style={{fontSize:10,fontWeight:700,padding:"2px 7px",borderRadius:6,background:"var(--bg3)",color:"var(--text3)",textTransform:"uppercase",letterSpacing:0.4,flexShrink:0}}>{res.type}</span>
          </div>
        ))}
      </div>

      <div className="bottom-nav">
        <button className="nav-item" onClick={()=>navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          Topics
        </button>
        <button className="nav-item" onClick={()=>navigate("/starred", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          Starred
        </button>
        <button className="nav-item active">
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          Search <div className="nav-dot"/>
        </button>
        <button className="nav-item" onClick={()=>navigate("/profile", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          Profile
        </button>
      </div>
    </div>
  );
}
