import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, addDoc, onSnapshot, query, orderBy, deleteDoc, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";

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
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    const q = query(collection(db,"users",uid,"reminders"), orderBy("dueAt","asc"));
    return onSnapshot(q, snap => setRem(snap.docs.map(d=>({id:d.id,...d.data()}))));
  }, [uid]);

  // Browser notification on due
  useEffect(() => {
    const check = setInterval(() => {
      reminders.forEach(r => {
        if (isDue(r.dueAt) && !r.notified) {
          if ("Notification" in window && Notification.permission === "granted") {
            new Notification("⏰ Chatself Reminder", { body: r.text, icon: "/icon-192.png" });
          }
          showToast(`⏰ ${r.text}`);
          updateDoc(doc(db, "users", uid, "reminders", r.id), { notified: true }).catch(console.error);
        }
      });
    }, 30000);
    return () => clearInterval(check);
  }, [reminders, uid]);

  const requestNotifPerm = async () => {
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
  };

  const addReminder = async () => {
    if (!text.trim() || !datetime) { showToast("Enter text and date"); return; }
    await requestNotifPerm();
    const ref = await addDoc(collection(db,"users",uid,"reminders"), {
      text: text.trim(), dueAt: datetime,
      createdAt: serverTimestamp(), notified: false
    });
    // Schedule via Service Worker for background delivery
    if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: "SCHEDULE_REMINDER",
        id: ref.id,
        text: text.trim(),
        dueAt: datetime,
      });
    }
    setText(""); setDt(""); setAdd(false);
    showToast("⏰ Reminder set!");
  };

  const del = async (id) => {
    await deleteDoc(doc(db,"users",uid,"reminders",id));
    showToast("🗑️ Reminder deleted");
  };

  const upcoming = reminders.filter(r => !isDue(r.dueAt));
  const overdue  = reminders.filter(r => isDue(r.dueAt));

  const minDt = new Date(Date.now() + 60000).toISOString().slice(0,16);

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

      <div className="topic-list">
        {overdue.length > 0 && (
          <>
            <div className="section-label" style={{color:"var(--red)"}}>⚠️ Overdue</div>
            {overdue.map(r => (
              <div key={r.id} className="list-item" style={{borderLeft:"3px solid var(--red)"}}>
                <div style={{width:42,height:42,borderRadius:13,background:"var(--red-bg)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0}}>⏰</div>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:14,fontWeight:600,color:"var(--text)"}}>{r.text}</p>
                  <p style={{fontSize:12,color:"var(--red)",fontWeight:600}}>Overdue</p>
                </div>
                <button onClick={()=>del(r.id)} className="btn-icon"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--red)" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
              </div>
            ))}
          </>
        )}

        {upcoming.length > 0 && (
          <>
            <div className="section-label">📅 Upcoming</div>
            {upcoming.map(r => (
              <div key={r.id} className="list-item">
                <div style={{width:42,height:42,borderRadius:13,background:"var(--amber-bg)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0}}>⏰</div>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:14,fontWeight:600,color:"var(--text)"}}>{r.text}</p>
                  <p style={{fontSize:12,color:"var(--amber)",fontWeight:600}}>{formatDue(r.dueAt)}</p>
                </div>
                <button onClick={()=>del(r.id)} className="btn-icon"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
              </div>
            ))}
          </>
        )}

        {reminders.length===0 && (
          <div className="empty-state">
            <div className="empty-icon">⏰</div>
            <p>No reminders</p>
            <small>Tap + to add a reminder</small>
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
