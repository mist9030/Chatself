import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, query, onSnapshot, orderBy, doc, updateDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";
import { TopicSkeletonList } from "../components/Skeletons";

export default function Archive() {
  const [topics, setTopics]   = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    const q = query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"));
    return onSnapshot(q, snap => {
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>t.isArchived));
      setLoading(false);
    });
  }, [uid]);

  const unarchive = async (id) => {
    await updateDoc(doc(db,"users",uid,"topics",id), { isArchived:false, updatedAt:serverTimestamp() });
    showToast("✅ Topic unarchived");
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Archive</h1>
        <div style={{width:36}}/>
      </div>

      <div className="topic-list">
        {loading && <TopicSkeletonList count={4}/>}

        {!loading && topics.length===0 && (
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"64px 32px",textAlign:"center",gap:14}}>
            <div style={{width:80,height:80,borderRadius:26,background:"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:36}}>📦</div>
            <p style={{fontSize:17,fontWeight:700,color:"var(--text)"}}>Nothing archived yet</p>
            <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,maxWidth:240}}>
              Long-press any topic on the home screen, then tap <strong>Archive</strong> to store it here.
            </p>
            <button onClick={()=>navigate("/", { replace: true })} style={{marginTop:8,padding:"11px 24px",background:"var(--green)",color:"#fff",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,cursor:"pointer"}}>
              Go to Topics
            </button>
          </div>
        )}

        {!loading && topics.map(t => (
          <div key={t.id} className="topic-item"
            onClick={()=>navigate(`/topic/${t.id}/${encodeURIComponent(t.name)}/${encodeURIComponent(t.emoji||"📚")}/${encodeURIComponent(t.bg||"#E1F5EE")}`,{ replace: true })}>
            <div className="topic-avatar" style={{background:t.bg||"#E1F5EE",opacity:0.7}}>{t.emoji||"📚"}</div>
            <div className="topic-info">
              <div className="topic-name" style={{color:"var(--text3)"}}>{t.name}</div>
              <div className="topic-preview">{t.resourceCount||0} resources · Archived</div>
            </div>
            <button onClick={e=>{e.stopPropagation();unarchive(t.id);}} style={{padding:"7px 12px",border:"1px solid var(--border2)",borderRadius:"var(--r-sm)",background:"var(--bg2)",color:"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer",flexShrink:0}}>
              Restore
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
