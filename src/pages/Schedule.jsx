import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";
import { SCHEDULE_TYPES, nextOccurrence, isUpcoming, formatWhen, DAY_NAMES } from "../lib/schedule";
import ScheduleModal from "../components/ScheduleModal";

export default function Schedule() {
  const [items, setItems] = useState([]);
  const [topics, setTopics] = useState([]);
  const [filter, setFilter] = useState("upcoming"); // upcoming | past | all
  const [editItem, setEditItem] = useState(undefined); // undefined = closed
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    const unsub1 = onSnapshot(collection(db,"users",uid,"schedule"), snap =>
      setItems(snap.docs.map(d=>({id:d.id,...d.data()}))));
    const unsub2 = onSnapshot(collection(db,"users",uid,"topics"), snap =>
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>!t.isArchived)));
    return () => { unsub1(); unsub2(); };
  }, [uid]);

  const now = new Date();
  const withOcc = items.map(it => ({ ...it, _occ: nextOccurrence(it, now) }));
  const upcoming = withOcc.filter(it => isUpcoming(it, now)).sort((a,b)=>a._occ-b._occ);
  const past     = withOcc.filter(it => !isUpcoming(it, now)).sort((a,b)=>b._occ-a._occ);
  const shown = filter === "upcoming" ? upcoming : filter === "past" ? past : [...upcoming, ...past];
  const customTopicNames = [...new Set(items.filter(it=>!it.topicId && it.topicName).map(it=>it.topicName))];

  const openTopic = (it, e) => {
    e.stopPropagation();
    if (!it.topicId) return;
    navigate(`/topic/${it.topicId}/${encodeURIComponent(it.topicName||"Topic")}/${encodeURIComponent(it.topicEmoji||"📚")}/${encodeURIComponent(it.topicBg||"#E1F5EE")}`);
  };

  const Row = ({ it }) => {
    const meta = SCHEDULE_TYPES[it.type] || SCHEDULE_TYPES.class;
    return (
      <div className="list-item" onClick={()=>setEditItem(it)} style={{cursor:"pointer"}}>
        <div style={{width:42,height:42,borderRadius:13,background:meta.bg,display:"flex",alignItems:"center",justifyContent:"center",fontSize:19,flexShrink:0}}>
          {meta.icon}
        </div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",alignItems:"center",gap:6}}>
            <span style={{fontSize:10,fontWeight:800,color:meta.color,textTransform:"uppercase",letterSpacing:0.5}}>{meta.short}</span>
            {it.recurring && <span style={{fontSize:10,color:"var(--text4)"}}>🔁 every {DAY_NAMES[it.dayOfWeek]}</span>}
          </div>
          <p onClick={(e)=>openTopic(it,e)} style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>
            {it.topicEmoji} {it.topicName}
          </p>
          <p style={{fontSize:12,color:"var(--text3)",marginTop:1}}>
            {it.title}{it.room ? ` · Room ${it.room}` : ""}
          </p>
        </div>
        <p style={{fontSize:12,fontWeight:700,color: filter==="past" ? "var(--text4)" : meta.color, flexShrink:0}}>
          {formatWhen(it, now)}
        </p>
      </div>
    );
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Schedule</h1>
        <button className="btn-icon" onClick={()=>setEditItem(null)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>

      <div style={{display:"flex",gap:8,padding:"10px 14px"}}>
        {[
          {k:"upcoming", l:`Upcoming (${upcoming.length})`},
          {k:"past",     l:`Past (${past.length})`},
          {k:"all",      l:"All"},
        ].map(t=>(
          <button key={t.k} onClick={()=>setFilter(t.k)}
            style={{padding:"7px 14px",borderRadius:20,border:"1.5px solid var(--border)",
              background:filter===t.k?"var(--green)":"var(--bg2)",color:filter===t.k?"#fff":"var(--text2)",
              fontSize:12.5,fontWeight:700,cursor:"pointer"}}>
            {t.l}
          </button>
        ))}
      </div>

      <div className="topic-list">
        {shown.map(it => <Row key={it.id} it={it}/>)}
        {shown.length===0 && (
          <div className="empty-state">
            <div className="empty-icon">📅</div>
            <p>Nothing here</p>
            <small>Tap + to add a class, CT, assignment or report</small>
          </div>
        )}
      </div>

      {editItem !== undefined && (
        <ScheduleModal uid={uid} topics={topics} customTopicNames={customTopicNames} editItem={editItem} onClose={()=>setEditItem(undefined)}/>
      )}
    </div>
  );
}