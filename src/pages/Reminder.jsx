import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, addDoc, onSnapshot, query, orderBy, deleteDoc, doc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";
import { requestNotifPerm, scheduleSwAlarm, markReminderDone, markReminderPending, deleteReminderLink } from "../lib/reminders";

function formatDue(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  const now = new Date();
  const diff = d - now;
  if (diff < 0) return "Overdue";
  if (diff < 3600000) return `In ${Math.floor(diff/60000)}m`;
  if (diff < 86400000) return `In ${Math.floor(diff/3600000)}h`;
  if (diff < 172800000) return "Tomorrow";
  return d.toLocaleDateString("en", { month:"short", day:"numeric" });
}

function isDue(dateStr) {
  return dateStr && new Date(dateStr) <= new Date();
}

export default function Reminder() {
  const [reminders, setRem] = useState([]);
  const [showAdd, setAdd]   = useState(false);
  const [text, setText]     = useState("");
  const [datetime, setDt]   = useState("");
  const [filter, setFilter] = useState("pending"); // pending | done | all
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    const q = query(collection(db,"users",uid,"reminders"), orderBy("dueAt","asc"));
    return onSnapshot(q, snap => setRem(snap.docs.map(d=>({id:d.id,...d.data()}))));
  }, [uid]);

  const addReminder = async () => {
    if (!text.trim() || !datetime) { showToast("Enter text and date"); return; }
    if (new Date(datetime) <= new Date()) { showToast("❌ Pick a time in the future"); return; }
    await requestNotifPerm(uid);
    // Normalize to a proper UTC ISO string (datetime-local gives a naive
    // "YYYY-MM-DDTHH:mm" local string) — keeps format consistent with
    // reminders created elsewhere, which matters for both Firestore's
    // orderBy("dueAt") and the Cloud Function's string-range query.
    const dueAt = new Date(datetime).toISOString();
    const ref = await addDoc(collection(db,"users",uid,"reminders"), {
      text: text.trim(), dueAt, status: "pending",
      createdAt: serverTimestamp(), notified: false, pushSent: false,
      topicId: null, topicName: null, topicEmoji: null, topicBg: null,
      resourceId: null, resourceCaption: null, resourceType: null,
    });
    await scheduleSwAlarm({ id: ref.id, text: text.trim(), dueAt, url: "/reminders" });
    setText(""); setDt(""); setAdd(false);
    showToast("⏰ Reminder set!");
  };

  const del = async (id) => {
    await deleteDoc(doc(db,"users",uid,"reminders",id));
    showToast("🗑️ Reminder deleted");
  };

  const toggleDone = async (r) => {
    if (r.status === "done") { await markReminderPending(uid, r.id); showToast("Marked pending"); }
    else { await markReminderDone(uid, r.id); showToast("✅ Marked done"); }
  };

  const pending = reminders.filter(r => (r.status||"pending") !== "done");
  const done    = reminders.filter(r => r.status === "done");
  const overdue = pending.filter(r => isDue(r.dueAt));
  const upcoming = pending.filter(r => !isDue(r.dueAt));

  const shown = filter === "done" ? done : filter === "all" ? reminders : pending;

  // datetime-local's min= must be a naive LOCAL string, not UTC — otherwise
  // this guard is off by the timezone offset (e.g. 6 hours in Bangladesh),
  // silently allowing past times to be picked without the browser blocking them.
  const oneMinFromNow = new Date(Date.now() + 60000);
  const minDt = new Date(oneMinFromNow.getTime() - oneMinFromNow.getTimezoneOffset()*60000).toISOString().slice(0,16);

  const Row = ({ r, overdueStyle }) => (
    <div className="list-item" style={overdueStyle ? {borderLeft:"3px solid var(--red)"} : undefined}>
      <div
        onClick={() => r.topicId ? navigate(deleteReminderLink(r)) : undefined}
        style={{width:42,height:42,borderRadius:13,background:r.status==="done"?"var(--green-bg)":overdueStyle?"var(--red-bg)":"var(--amber-bg)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0,cursor:r.topicId?"pointer":"default"}}
      >
        {r.status==="done" ? "✅" : r.topicEmoji || "⏰"}
      </div>
      <div style={{flex:1,minWidth:0,cursor:r.topicId?"pointer":"default"}} onClick={() => r.topicId ? navigate(deleteReminderLink(r)) : undefined}>
        <p style={{fontSize:14,fontWeight:600,color:"var(--text)"}}>{r.text}</p>
        <p style={{fontSize:12,color:r.status==="done"?"var(--green)":overdueStyle?"var(--red)":"var(--amber)",fontWeight:600}}>
          {r.status==="done" ? "Done" : formatDue(r.dueAt)}
        </p>
        {r.topicName && (
          <p style={{fontSize:11,color:"var(--text3)",marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
            {r.topicEmoji} {r.topicName}{r.resourceCaption ? ` · ${r.resourceCaption}` : ""}
          </p>
        )}
      </div>
      <button onClick={()=>toggleDone(r)} className="btn-icon" title={r.status==="done"?"Mark pending":"Mark done"}>
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke={r.status==="done"?"var(--green)":"var(--text3)"} strokeWidth="2" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
      </button>
      <button onClick={()=>del(r.id)} className="btn-icon"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
    </div>
  );

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Reminders</h1>
        <button className="btn-icon" onClick={()=>setAdd(true)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>

      {/* Filter tabs */}
      <div style={{display:"flex",gap:8,padding:"10px 14px"}}>
        {[
          {k:"pending", l:`Pending (${pending.length})`},
          {k:"done",    l:`Done (${done.length})`},
          {k:"all",     l:"All"},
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
        {filter==="pending" && overdue.length > 0 && (
          <>
            <div className="section-label" style={{color:"var(--red)"}}>⚠️ Overdue</div>
            {overdue.map(r => <Row key={r.id} r={r} overdueStyle/>)}
          </>
        )}
        {filter==="pending" && upcoming.length > 0 && (
          <>
            <div className="section-label">📅 Upcoming</div>
            {upcoming.map(r => <Row key={r.id} r={r}/>)}
          </>
        )}
        {filter!=="pending" && shown.map(r => <Row key={r.id} r={r} overdueStyle={r.status!=="done" && isDue(r.dueAt)}/>)}

        {shown.length===0 && (
          <div className="empty-state">
            <div className="empty-icon">⏰</div>
            <p>No reminders here</p>
            <small>Tap + to add one, or set one from any saved content</small>
          </div>
        )}
      </div>

      {showAdd && (
        <div className="modal-overlay" onClick={()=>setAdd(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">New Reminder</div>
            <input className="modal-input" placeholder='e.g. "Revise Chapter 5"'
              value={text} onChange={e=>setText(e.target.value)} autoFocus/>
            <p style={{fontSize:12,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:0.8,marginBottom:8}}>When</p>
            <input type="datetime-local" className="modal-input" value={datetime} min={minDt}
              onChange={e=>setDt(e.target.value)} style={{marginBottom:14}}/>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setAdd(false)}>Cancel</button>
              <button className="btn-create" onClick={addReminder} disabled={!text.trim()||!datetime}>Set Reminder</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}