import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { SCHEDULE_TYPES, nextOccurrence, isUpcoming, formatOccurrence, isOngoing, todayOccurrenceStart } from "../lib/schedule";
import { routineIsRecurring, routineNextOccurrence, routineIsUpcoming, routineIsOngoing, routineTodayStart, routineTodayEnd } from "../lib/routine";
import ScheduleModal from "./ScheduleModal";

export default function ScheduleBar({ uid, topics }) {
  const [items, setItems] = useState([]);
  const [routineSlots, setRoutineSlots] = useState([]);
  const [now, setNow] = useState(new Date());
  const [modalItem, setModalItem] = useState(undefined); // undefined = closed, null = add-new, obj = edit
  const navigate = useNavigate();

  useEffect(() => {
    return onSnapshot(collection(db, "users", uid, "schedule"), snap => {
      setItems(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
  }, [uid]);

  // Weekly routine classes — merged into the same "upcoming" strip below so
  // today's/next class shows up automatically, not just manually-added
  // schedule entries (CT/assignment/report).
  useEffect(() => {
    return onSnapshot(collection(db, "users", uid, "routine"), snap => {
      setRoutineSlots(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
  }, [uid]);

  // Live-update every 60s so "Today"/"Tomorrow"/countdowns and ordering stay fresh
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  // Only surface the next 2 upcoming routine classes in this compact bar —
  // the full day/week is one tap away on the Routine page. A class that's
  // currently ONGOING (between startTime and endTime) is pinned in place
  // instead of being recalculated to next week's occurrence the instant its
  // start time passes — otherwise it would vanish mid-class and get replaced
  // by whatever comes next, even though it isn't actually over yet. Once
  // endTime passes, it naturally falls through to the normal "next
  // occurrence" logic below (re-evaluated every 60s via the `now` tick above).
  const routineAll = routineSlots
    .filter(s => routineIsUpcoming(s, now) || routineIsOngoing(s, now))
    .map(s => {
      const ongoing = routineIsOngoing(s, now);
      return {
        id: `routine-${s.id}`, type: "class",
        title: routineIsRecurring(s) ? "🔁 Every week" : "🔂 One-time",
        topicId: null, topicName: s.subject, topicEmoji: "🏫", topicBg: null,
        room: s.room, time: s.startTime, endTime: s.endTime,
        _occ: ongoing ? routineTodayStart(s, now) : routineNextOccurrence(s, now),
        _kind: "routine", _ongoing: ongoing,
      };
    })
    .filter(it => it._occ)
    .sort((a,b) => (b._ongoing - a._ongoing) || (a._occ - b._occ)); // ongoing class(es) first, then soonest-first

  const routineUpcoming = routineAll.slice(0, 2);
  const moreRoutineCount = Math.max(0, routineAll.length - routineUpcoming.length);

  const upcoming = [
    ...items
      .filter(it => isUpcoming(it, now) || isOngoing(it, now))
      .map(it => {
        const ongoing = isOngoing(it, now);
        return { ...it, _occ: ongoing ? todayOccurrenceStart(it, now) : nextOccurrence(it, now), _kind: "schedule", _ongoing: ongoing };
      }),
    ...routineUpcoming,
  ]
    .filter(it => it._occ) // drop anything with no computable occurrence (e.g. a slot mid-edit)
    .sort((a,b) => (b._ongoing - a._ongoing) || (a._occ - b._occ));

  const openTopic = (it) => {
    if (!it.topicId) return;
    navigate(`/topic/${it.topicId}/${encodeURIComponent(it.topicName||"Topic")}/${encodeURIComponent(it.topicEmoji||"📚")}/${encodeURIComponent(it.topicBg||"#E1F5EE")}`);
  };

  const customTopicNames = [...new Set(items.filter(it=>!it.topicId && it.topicName).map(it=>it.topicName))];

  if (upcoming.length === 0) {
    return (
      <>
        <div style={{display:"flex",gap:8,padding:"0 14px 10px"}}>
          <button onClick={()=>setModalItem(null)}
            style={{display:"flex",alignItems:"center",gap:6,padding:"9px 14px",borderRadius:20,border:"1.5px dashed var(--border2)",background:"transparent",color:"var(--text3)",fontSize:12.5,fontWeight:600,cursor:"pointer"}}>
            <span style={{fontSize:14}}>+</span> Add class, CT, assignment or report
          </button>
          <button onClick={()=>navigate("/schedule")}
            style={{padding:"9px 14px",borderRadius:20,border:"1px solid transparent",background:"var(--bg3)",color:"var(--text3)",fontSize:12.5,fontWeight:600,cursor:"pointer"}}>
            📋 See all
          </button>
        </div>
        {modalItem !== undefined && (
          <ScheduleModal uid={uid} topics={topics} customTopicNames={customTopicNames} editItem={modalItem} onClose={()=>setModalItem(undefined)}/>
        )}
      </>
    );
  }

  return (
    <>
      <div style={{display:"flex",gap:8,overflowX:"auto",padding:"0 14px 12px",WebkitOverflowScrolling:"touch"}}>
        {upcoming.map(it => {
          const meta = SCHEDULE_TYPES[it.type] || SCHEDULE_TYPES.class;
          const urgent = it._occ && (it._occ.getTime() - now.getTime()) <= 24*3600000;
          const timeStr = it.time ? it._occ.toLocaleTimeString("en", { hour:"numeric", minute:"2-digit" }) : "";
          const isRoutine = it._kind === "routine";
          const endTimeStr = it._ongoing && it.endTime
            ? routineTodayEnd({ endTime: it.endTime }, now).toLocaleTimeString("en", { hour:"numeric", minute:"2-digit" })
            : "";
          return (
            <div key={it.id} onClick={()=> isRoutine ? navigate("/routine") : setModalItem(it)}
              style={{
                flexShrink:0, minWidth:172, maxWidth:172, padding:"11px 13px", borderRadius:14,
                background: meta.bg, border: urgent ? `1.5px solid ${meta.color}` : "1px solid transparent",
                cursor:"pointer",
              }}>
              <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:6}}>
                <span style={{fontSize:14}}>{meta.icon}</span>
                <span style={{fontSize:10.5,fontWeight:800,color:meta.color,textTransform:"uppercase",letterSpacing:0.5}}>{meta.short}</span>
                {urgent && <span style={{fontSize:9,fontWeight:800,color:"#fff",background:meta.color,padding:"1px 6px",borderRadius:8,marginLeft:"auto"}}>{it._ongoing ? "NOW" : "SOON"}</span>}
              </div>
              {/* Topic / subject name — the main thing at a glance */}
              <p onClick={isRoutine ? undefined : (e)=>{e.stopPropagation();openTopic(it);}}
                style={{fontSize:13.5,fontWeight:800,color:"#FF0000",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                {it.topicEmoji} {it.topicName}
              </p>
              {/* Title (e.g. "CT-01") shown underneath */}
              <p style={{fontSize:11,fontWeight:600,color:"var(--text3)",marginTop:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                {it.title}
              </p>
              <p style={{fontSize:11.5,fontWeight:700,color:meta.color,marginTop:5}}>
                {it._ongoing ? `Ongoing${endTimeStr ? ` · until ${endTimeStr}` : ""}` : formatOccurrence(it._occ, now, timeStr)}{it.room ? ` · Room ${it.room}` : ""}
              </p>
            </div>
          );
        })}
        <button onClick={()=>setModalItem(null)}
          style={{flexShrink:0,width:44,borderRadius:14,border:"1.5px dashed var(--border2)",background:"transparent",color:"var(--text3)",fontSize:18,cursor:"pointer"}}>
          +
        </button>
        {moreRoutineCount > 0 && (
          <button onClick={()=>navigate("/routine")}
            style={{flexShrink:0,padding:"0 12px",height:44,borderRadius:14,border:"1px solid transparent",background:"var(--bg3)",color:"var(--text3)",fontSize:11.5,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"}}
            title="See full routine">
            🗓️ +{moreRoutineCount} more
          </button>
        )}
        <button onClick={()=>navigate("/schedule")}
          style={{flexShrink:0,width:44,borderRadius:14,border:"1px solid transparent",background:"var(--bg3)",color:"var(--text3)",fontSize:16,cursor:"pointer"}}
          title="See all schedule entries">
          📋
        </button>
      </div>
      {modalItem !== undefined && (
        <ScheduleModal uid={uid} topics={topics} customTopicNames={customTopicNames} editItem={modalItem} onClose={()=>setModalItem(undefined)}/>
      )}
    </>
  );
}