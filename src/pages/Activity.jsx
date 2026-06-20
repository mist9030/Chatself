import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs, query, orderBy, limit } from "firebase/firestore";
import { auth, db } from "../firebase";

const TYPE_ICON  = { image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝", video:"🎬", audio:"🎵" };
const TYPE_COLOR = { image:"#E8FAF0", pdf:"#FFF0EF", file:"#E3F2FD", link:"#E8F4FD", text:"#FFF8E1", video:"#F3E5F5", audio:"#FFF3E0" };

function timeAgo(ts) {
  if (!ts) return "";
  const sec = Math.floor((Date.now() - ts.toMillis()) / 1000);
  if (sec < 60)     return "just now";
  if (sec < 3600)   return `${Math.floor(sec/60)}m ago`;
  if (sec < 86400)  return `${Math.floor(sec/3600)}h ago`;
  if (sec < 604800) return `${Math.floor(sec/86400)}d ago`;
  return ts.toDate().toLocaleDateString("en", { month:"short", day:"numeric" });
}

export default function Activity() {
  const [items, setItems]   = useState([]);
  const [loading, setLoad]  = useState(true);
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    (async () => {
      const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
      const topics = tSnap.docs.map(tDoc => ({ id:tDoc.id, ...tDoc.data() }));

      const perTopicResults = await Promise.all(topics.map(async (topic) => {
        const rSnap = await getDocs(
          query(collection(db,"users",uid,"topics",topic.id,"resources"), orderBy("createdAt","desc"), limit(5))
        );
        return rSnap.docs.map(rDoc => ({ res:{ id:rDoc.id, ...rDoc.data() }, topic }));
      }));

      const all = perTopicResults.flat();
      // Sort by createdAt desc, take top 50
      all.sort((a,b) => (b.res.createdAt?.toMillis()||0) - (a.res.createdAt?.toMillis()||0));
      setItems(all.slice(0,50));
      setLoad(false);
    })();
  }, [uid]);

  const preview = r => {
    if (r.type==="text") return r.content?.slice(0,60)||"Note";
    if (r.type==="link") return r.linkTitle||r.content?.slice(0,60);
    return r.fileName||"Resource";
  };

  // Group by date
  const groups = {};
  items.forEach(({res,topic}) => {
    const d = res.createdAt?.toDate?.();
    if (!d) return;
    const key = d.toDateString();
    if (!groups[key]) groups[key] = [];
    groups[key].push({res,topic});
  });

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Recent Activity</h1>
        <div style={{width:36}}/>
      </div>

      <div className="topic-list">
        {loading && <div style={{padding:"20px 16px",display:"flex",flexDirection:"column",gap:12}}>
          {Array.from({length:5}).map((_,i)=>(
            <div key={i} style={{display:"flex",gap:12,padding:"10px 0"}}>
              <div style={{width:36,height:36,borderRadius:12,flexShrink:0,background:"var(--bg3)",animation:"shimmer 1.4s infinite",backgroundSize:"200% 100%",backgroundImage:"linear-gradient(90deg,var(--bg3) 25%,var(--bg4) 50%,var(--bg3) 75%)"}}/>
              <div style={{flex:1,display:"flex",flexDirection:"column",gap:6}}>
                <div style={{height:12,width:"65%",borderRadius:4,background:"var(--bg3)",animation:"shimmer 1.4s infinite",backgroundSize:"200% 100%",backgroundImage:"linear-gradient(90deg,var(--bg3) 25%,var(--bg4) 50%,var(--bg3) 75%)"}}/>
                <div style={{height:10,width:"40%",borderRadius:4,background:"var(--bg3)",animation:"shimmer 1.4s infinite",backgroundSize:"200% 100%",backgroundImage:"linear-gradient(90deg,var(--bg3) 25%,var(--bg4) 50%,var(--bg3) 75%)"}}/>
              </div>
            </div>
          ))}
        </div>}
        {!loading && items.length===0 && (
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"64px 32px",textAlign:"center",gap:14}}>
            <div style={{width:72,height:72,borderRadius:22,background:"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:32}}>🕐</div>
            <p style={{fontSize:16,fontWeight:700,color:"var(--text)"}}>No recent activity</p>
            <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,maxWidth:220}}>Resources you add to any topic will show up here, grouped by date.</p>
          </div>
        )}
        {Object.entries(groups).map(([date, group]) => (
          <div key={date}>
            <div className="section-label">{date === new Date().toDateString() ? "Today" : date === new Date(Date.now()-86400000).toDateString() ? "Yesterday" : date}</div>
            {group.map(({res,topic},i) => (
              <div key={i} className="list-item"
                onClick={()=>navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}?scroll=${res.id}`, { replace: true })}>
                <div style={{width:44,height:44,borderRadius:13,background:TYPE_COLOR[res.type]||"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0}}>
                  {TYPE_ICON[res.type]||"📦"}
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:14,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{preview(res)}</p>
                  <p style={{fontSize:12,color:"var(--text3)",marginTop:2}}>{topic.emoji} {topic.name}</p>
                </div>
                <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:3,flexShrink:0}}>
                  <span style={{fontSize:10,fontWeight:700,padding:"2px 7px",borderRadius:6,background:"var(--bg3)",color:"var(--text3)",textTransform:"uppercase"}}>{res.type}</span>
                  <span style={{fontSize:11,color:"var(--text4)"}}>{timeAgo(res.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
