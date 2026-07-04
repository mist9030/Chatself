import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebase";
import { showToast } from "../lib/toast";
import { registerPush } from "../lib/push";
import {
  playAlarm, stopAlarm, markReminderDone, markReminderNotified,
  snoozeReminder, deleteReminderLink,
} from "../lib/reminders";

function isDue(dateStr) {
  return dateStr && new Date(dateStr) <= new Date();
}

// Mobile/PWA (installed) contexts throw "Illegal constructor" if you call
// `new Notification()` directly — must go through the active ServiceWorkerRegistration.
// This wrapper handles both cases and never throws.
async function showLocalNotification(title, options) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(title, options);
        return;
      }
    }
    // Fallback for desktop browsers where the direct constructor is fine
    new Notification(title, options);
  } catch (err) {
    console.warn("showLocalNotification failed:", err);
  }
}

export default function ReminderEngine({ uid }) {
  const [reminders, setReminders] = useState([]);
  const [queue, setQueue] = useState([]); // due reminders waiting to be shown, one at a time
  const firedRef   = useRef(new Set()); // ids already surfaced this session (avoid re-queueing)
  const playedRef  = useRef(null);      // id we've already played the alarm for
  const navigate = useNavigate();

  const current = queue[0] || null;

  useEffect(() => {
    if (!uid) return;
    if ("Notification" in window && Notification.permission === "granted") {
      registerPush(uid).catch(() => {}); // silent — no permission prompt, just keeps token fresh
    }
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, "users", uid, "reminders"), where("status", "==", "pending"));
    return onSnapshot(q, snap => setReminders(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
  }, [uid]);

  // Poll for anything newly due. Everything due gets queued (and notified) —
  // nothing is silently dropped if multiple reminders come due close together.
  useEffect(() => {
    if (!uid) return;
    const check = () => {
      const newlyDue = reminders.filter(r => isDue(r.dueAt) && !firedRef.current.has(r.id));
      if (newlyDue.length === 0) return;
      newlyDue.forEach(r => {
        firedRef.current.add(r.id);
        showLocalNotification("⏰ Chatself Reminder", { body: r.text, icon: "/icon-192.png" });
        markReminderNotified(uid, r.id).catch(() => {});
      });
      setQueue(q => [...q, ...newlyDue]);
    };
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, [reminders, uid]);

  // Play the alarm once per item as it reaches the front of the queue
  useEffect(() => {
    if (current && playedRef.current !== current.id) {
      playAlarm();
      playedRef.current = current.id;
    }
    if (!current) playedRef.current = null;
  }, [current]);

  if (!current) return null;

  const advance = () => { stopAlarm(); setQueue(q => q.slice(1)); };

  const handleDone = async () => {
    await markReminderDone(uid, current.id);
    showToast("✅ Marked as done!");
    advance();
  };

  const handleSnooze = async (mins) => {
    await snoozeReminder(uid, current, mins);
    firedRef.current.delete(current.id);
    showToast(`⏰ Snoozed ${mins < 60 ? mins + "m" : (mins/60)+"h"}`);
    advance();
  };

  const handleOpen = () => {
    navigate(deleteReminderLink(current));
    advance();
  };

  return (
    <div className="modal-overlay" style={{zIndex:99999}} onClick={()=>{}}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div style={{textAlign:"center",padding:"6px 0 18px"}}>
          <div style={{width:68,height:68,background:"var(--amber-bg)",borderRadius:22,display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,margin:"0 auto 14px",animation:"pulse 1s ease-in-out infinite"}}>⏰</div>
          <p style={{fontSize:18,fontWeight:800,color:"var(--text)",marginBottom:6}}>Reminder{queue.length>1 ? ` (1 of ${queue.length})` : ""}</p>
          <p style={{fontSize:14,color:"var(--text2)",lineHeight:1.6,padding:"0 8px"}}>{current.text}</p>
          {current.topicName && (
            <p style={{fontSize:12,color:"var(--text3)",marginTop:8}}>
              {current.topicEmoji||"📚"} {current.topicName}
              {current.resourceCaption ? ` · ${current.resourceCaption}` : ""}
            </p>
          )}
        </div>

        <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Did you complete this?</p>
        <div style={{display:"flex",gap:10,marginBottom:10}}>
          <button onClick={handleDone} style={{flex:1,padding:"13px",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,color:"#fff",background:"var(--green)",cursor:"pointer"}}>✅ Yes, done</button>
          {current.topicId && (
            <button onClick={handleOpen} style={{flex:1,padding:"13px",border:"1.5px solid var(--border)",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,color:"var(--text2)",background:"transparent",cursor:"pointer"}}>Open content</button>
          )}
        </div>

        <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Not yet? Snooze</p>
        <div style={{display:"flex",gap:8}}>
          {[{l:"10m",v:10},{l:"30m",v:30},{l:"1h",v:60},{l:"Tomorrow",v:1440}].map(s=>(
            <button key={s.v} onClick={()=>handleSnooze(s.v)} style={{flex:1,padding:"10px 4px",border:"1.5px solid var(--border)",borderRadius:"var(--r-sm)",fontSize:12.5,fontWeight:700,color:"var(--text2)",background:"var(--bg2)",cursor:"pointer"}}>{s.l}</button>
          ))}
        </div>

        <button onClick={advance} style={{width:"100%",marginTop:14,padding:"12px",border:"none",background:"transparent",color:"var(--text4)",fontSize:13,fontWeight:600,cursor:"pointer"}}>Dismiss (keep pending)</button>
      </div>
    </div>
  );
}