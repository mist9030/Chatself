import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection, query, onSnapshot, orderBy, getDocs,
} from "firebase/firestore";
import { auth, db } from "../firebase";

const TYPE_ICON  = { image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝", video:"🎬", audio:"🎵" };
const TYPE_COLOR = { image:"#E8FAF0", pdf:"#FFF0EF", file:"#E3F2FD", link:"#E8F4FD", text:"#FFF8E1", video:"#F3E5F5", audio:"#FFF3E0" };

export default function Starred() {
  const [starred, setStarred] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  // Cache topic metadata so we don't re-fetch it
  const topicCache = useRef({});

  useEffect(() => {
    if (!uid) return;
    // Listen to topics list once, then fetch resources per topic
    const unsub = onSnapshot(
      query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")),
      async (tSnap) => {
        // Update topic cache
        tSnap.docs.forEach(d => { topicCache.current[d.id] = { id:d.id, ...d.data() }; });
        const topics = tSnap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>!t.isArchived);

        // Fetch all resources in parallel (getDocs, not onSnapshot — cheaper)
        const allStarred = [];
        await Promise.all(topics.map(async topic => {
          try {
            const rSnap = await getDocs(
              query(collection(db,"users",uid,"topics",topic.id,"resources"), orderBy("createdAt","desc"))
            );
            rSnap.docs.forEach(rDoc => {
              const res = { id:rDoc.id, ...rDoc.data() };
              if (res.isStarred) allStarred.push({ res, topic });
            });
          } catch {}
        }));

        // Sort by createdAt desc
        allStarred.sort((a,b)=>(b.res.createdAt?.toMillis?.()??0)-(a.res.createdAt?.toMillis?.()??0));
        setStarred(allStarred);
        setLoading(false);
      }
    );
    return ()=>unsub();
  }, [uid]);

  const preview = r => {
    if (r.type==="text") return r.content?.slice(0,60);
    if (r.type==="link") return r.linkTitle || r.content?.slice(0,60);
    return r.fileName || "Resource";
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Starred</h1>
        <div style={{width:36}}/>
      </div>

      <div className="topic-list">
        {loading && (
          <div className="empty-state">
            <div className="splash-spinner"/>
            <p style={{fontSize:13,color:"var(--text3)"}}>Loading starred…</p>
          </div>
        )}
        {!loading && starred.length===0 && (
          <div className="empty-state">
            <div className="empty-icon">⭐</div>
            <p>No starred resources</p>
            <small>Long-press any bubble → "Star this"</small>
          </div>
        )}
        {starred.map(({res,topic},i)=>(
          <div key={i} className="list-item"
            onClick={()=>navigate(
              `/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}?scroll=${res.id}`
            )}>
            <div style={{width:46,height:46,borderRadius:14,background:TYPE_COLOR[res.type]||"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0,boxShadow:"var(--shadow-xs)"}}>
              {TYPE_ICON[res.type]||"📦"}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <p style={{fontSize:14,fontWeight:600,color:"var(--text)",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{preview(res)}</p>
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
        <button className="nav-item active">
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          Starred <div className="nav-dot"/>
        </button>
        <button className="nav-item" onClick={()=>navigate("/search", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          Search
        </button>
        <button className="nav-item" onClick={()=>navigate("/profile", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          Profile
        </button>
      </div>
    </div>
  );
}
