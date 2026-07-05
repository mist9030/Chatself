import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { collection, addDoc, onSnapshot, query, orderBy,
         deleteDoc, doc, updateDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";
import { routineOccursOnDay, routineIsRecurring, routineIsOngoing } from "../lib/routine";

const DAYS  = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const DAYS_FULL = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const COLORS = ["#059669","#6366f1","#f59e0b","#ef4444","#0ea5e9","#8b5cf6","#ec4899","#14b8a6"];

function timeToMins(t) {
  const [h,m] = t.split(":").map(Number);
  return h*60+m;
}

function fmtTime(t) {
  if (!t) return "";
  const [h,m] = t.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  return `${h%12||12}:${String(m).padStart(2,"0")} ${ampm}`;
}

// Local calendar date (not UTC) for the one-time date picker's default value
function localToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}

function fmtDateShort(dateStr) {
  if (!dateStr) return "";
  return new Date(`${dateStr}T00:00:00`).toLocaleDateString("en", { month:"short", day:"numeric" });
}

export default function Routine() {
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  const [slots,      setSlots]      = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [activeDay,  setActiveDay]  = useState(new Date().getDay());
  const [showAdd,    setShowAdd]    = useState(false);
  const [editSlot,   setEditSlot]   = useState(null);
  const [now,        setNow]        = useState(new Date());
  const [viewMode,   setViewMode]   = useState("day"); // "day" | "week"
  const [form, setForm] = useState({
    subject:"", room:"", teacher:"",
    startTime:"08:00", endTime:"09:00",
    days:[], color:COLORS[0], note:"",
    recurring:true, date:localToday(),
  });

  // Tick every minute
  useEffect(() => {
    const iv = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(iv);
  }, []);

  // Load routine slots
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db,"users",uid,"routine"), orderBy("startTime","asc"));
    return onSnapshot(q, snap => {
      setSlots(snap.docs.map(d => ({ id:d.id, ...d.data() })));
      setLoading(false);
    });
  }, [uid]);

  const resetForm = () => setForm({
    subject:"", room:"", teacher:"",
    startTime:"08:00", endTime:"09:00",
    days:[], color:COLORS[0], note:"",
    recurring:true, date:localToday(),
  });

  const openAdd = () => { resetForm(); setEditSlot(null); setShowAdd(true); };
  const openEdit = (s) => {
    setForm({ subject:s.subject||"", room:s.room||"", teacher:s.teacher||"",
      startTime:s.startTime||"08:00", endTime:s.endTime||"09:00",
      days:s.days||[], color:s.color||COLORS[0], note:s.note||"",
      recurring:s.recurring!==false, date:s.date||localToday() });
    setEditSlot(s); setShowAdd(true);
  };

  const save = async () => {
    if (!form.subject.trim()) { showToast("⚠️ Subject name required"); return; }
    if (form.recurring && form.days.length === 0) { showToast("⚠️ Select at least one day"); return; }
    if (!form.recurring && !form.date) { showToast("⚠️ Pick a date"); return; }
    // Overnight classes (e.g. 11:33 PM → 12:04 AM) are valid — end "before"
    // start just means it wraps past midnight. Only a genuine zero-duration
    // slot (same start and end) is invalid.
    if (timeToMins(form.startTime) === timeToMins(form.endTime)) {
      showToast("⚠️ Start and end time can't be the same"); return;
    }
    const data = { ...form, subject: form.subject.trim(),
      room: form.room.trim(), teacher: form.teacher.trim(),
      days: form.recurring ? form.days : [],
      date: form.recurring ? null : form.date };
    if (editSlot) {
      await updateDoc(doc(db,"users",uid,"routine",editSlot.id), data);
      showToast("✅ Updated!");
    } else {
      await addDoc(collection(db,"users",uid,"routine"), {
        ...data, createdAt: serverTimestamp()
      });
      showToast("✅ Class added!");
    }
    setShowAdd(false); resetForm(); setEditSlot(null);
  };

  const del = async (id) => {
    await deleteDoc(doc(db,"users",uid,"routine",id));
    showToast("🗑️ Deleted");
  };

  const toggleDay = (d) => setForm(f => ({
    ...f, days: f.days.includes(d) ? f.days.filter(x=>x!==d) : [...f.days, d]
  }));

  // Current class detection — for a one-time slot this must check the
  // actual calendar date, not just weekday (otherwise a one-time class
  // would look "on" every week forever, on whichever day it started on).
  const nowMins = now.getHours()*60 + now.getMinutes();
  const todayIdx = now.getDay();
  const todayStr = localToday();
  const occursToday = (s) => routineIsRecurring(s) ? !!s.days?.includes(todayIdx) : s.date === todayStr;
  const isOngoing = (s) => routineIsOngoing(s, now);
  const isUpcoming = (s) => occursToday(s) &&
    timeToMins(s.startTime) > nowMins &&
    timeToMins(s.startTime) - nowMins <= 60;
  const isPastOneTime = (s) => !routineIsRecurring(s) &&
    (s.date < todayStr || (s.date === todayStr && timeToMins(s.endTime) < nowMins));

  // Day view slots — placed under the weekday tab they occur on, whether
  // that's a recurring weekly day or the weekday a one-time date falls on.
  const daySlots = slots
    .filter(s => routineOccursOnDay(s, activeDay))
    .sort((a,b) => timeToMins(a.startTime) - timeToMins(b.startTime));

  // Week view
  const weekGrid = DAYS.map((d,i) => ({
    day:d, idx:i,
    slots: slots.filter(s => routineOccursOnDay(s, i))
      .sort((a,b) => timeToMins(a.startTime) - timeToMins(b.startTime))
  }));

  // Today's next class
  const nextClass = slots
    .filter(s => occursToday(s) && timeToMins(s.startTime) > nowMins)
    .sort((a,b) => timeToMins(a.startTime) - timeToMins(b.startTime))[0];
  const currentClass = slots.find(isOngoing);

  return (
    <div className="home-page">
      {/* ── Header ── */}
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
            strokeWidth="2.3" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div style={{display:"flex",alignItems:"center",gap:8,flex:1,justifyContent:"center"}}>
          <div style={{width:30,height:30,borderRadius:10,background:"var(--green-bg)",
            border:"1px solid rgba(5,150,105,0.2)",
            display:"flex",alignItems:"center",justifyContent:"center",fontSize:15}}>🗓️</div>
          <p style={{fontSize:15,fontWeight:800,color:"var(--text)",letterSpacing:"-0.3px"}}>
            Weekly Routine
          </p>
        </div>
        <button className="btn-icon" onClick={openAdd}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
            strokeWidth="2.5" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
        </button>
      </div>

      {/* ── View toggle ── */}
      <div style={{display:"flex",gap:6,padding:"8px 14px 4px",background:"var(--bg3)",margin:"0 14px 10px",borderRadius:12}}>
        {[["day","📅 Day"],["week","📆 Week"]].map(([key,lbl])=>(
          <button key={key} onClick={()=>setViewMode(key)}
            style={{flex:1,padding:"8px",borderRadius:9,border:"none",cursor:"pointer",
              fontWeight:700,fontSize:13,
              background:viewMode===key?"var(--bg2)":"transparent",
              color:viewMode===key?"var(--text)":"var(--text3)",
              boxShadow:viewMode===key?"0 1px 4px rgba(0,0,0,0.08)":"none"}}>
            {lbl}
          </button>
        ))}
      </div>

      <div style={{flex:1,overflowY:"auto",padding:"0 14px 80px"}}>

        {/* ── Current / Next class banner ── */}
        {currentClass && (
          <div style={{background:`${currentClass.color}18`,border:`1px solid ${currentClass.color}40`,
            borderRadius:14,padding:"12px 14px",marginBottom:10,
            display:"flex",alignItems:"center",gap:10}}>
            <div style={{width:10,height:10,borderRadius:"50%",flexShrink:0,
              background:currentClass.color,boxShadow:`0 0 8px ${currentClass.color}`}}/>
            <div style={{flex:1}}>
              <p style={{fontSize:12,fontWeight:700,color:currentClass.color}}>🟢 Ongoing now</p>
              <p style={{fontSize:14,fontWeight:800,color:"var(--text)"}}>{currentClass.subject}</p>
              <p style={{fontSize:11,color:"var(--text3)"}}>
                {fmtTime(currentClass.startTime)} – {fmtTime(currentClass.endTime)}
                {currentClass.room ? ` · ${currentClass.room}` : ""}
              </p>
            </div>
            <div style={{fontSize:11,fontWeight:700,color:currentClass.color}}>
              Ends {fmtTime(currentClass.endTime)}
            </div>
          </div>
        )}
        {!currentClass && nextClass && (
          <div style={{background:"var(--bg2)",border:"1px solid var(--border)",
            borderRadius:14,padding:"12px 14px",marginBottom:10,
            display:"flex",alignItems:"center",gap:10}}>
            <div style={{width:10,height:10,borderRadius:"50%",flexShrink:0,
              background:"var(--amber)"}}/>
            <div style={{flex:1}}>
              <p style={{fontSize:12,fontWeight:700,color:"var(--amber)"}}>⏳ Next class</p>
              <p style={{fontSize:14,fontWeight:800,color:"var(--text)"}}>{nextClass.subject}</p>
              <p style={{fontSize:11,color:"var(--text3)"}}>
                {fmtTime(nextClass.startTime)}
                {nextClass.room ? ` · ${nextClass.room}` : ""}
              </p>
            </div>
            <div style={{fontSize:11,fontWeight:700,color:"var(--amber)"}}>
              In {timeToMins(nextClass.startTime)-nowMins}m
            </div>
          </div>
        )}

        {/* ── Day View ── */}
        {viewMode === "day" && (
          <>
            {/* Day selector */}
            <div style={{display:"flex",gap:5,marginBottom:12,overflowX:"auto",
              scrollbarWidth:"none",paddingBottom:2}}>
              {DAYS.map((d,i) => (
                <button key={d} onClick={()=>setActiveDay(i)}
                  style={{flexShrink:0,minWidth:42,padding:"7px 6px",borderRadius:11,border:"none",
                    cursor:"pointer",fontWeight:700,fontSize:12,
                    background:activeDay===i
                      ? "linear-gradient(135deg,var(--green),var(--green-deep))"
                      : i===todayIdx ? "var(--green-bg)" : "var(--bg2)",
                    color:activeDay===i?"#fff":i===todayIdx?"var(--green)":"var(--text3)",
                    border:i===todayIdx&&activeDay!==i?"1px solid rgba(5,150,105,0.3)":"1px solid var(--border)",
                    boxShadow:activeDay===i?"0 2px 8px var(--green-shadow)":"none"}}>
                  {d}
                  {i===todayIdx && <div style={{width:4,height:4,borderRadius:"50%",
                    background:activeDay===i?"rgba(255,255,255,0.7)":"var(--green)",
                    margin:"3px auto 0"}}/>}
                </button>
              ))}
            </div>

            {loading ? (
              <p style={{textAlign:"center",color:"var(--text3)",padding:"32px 0"}}>Loading…</p>
            ) : daySlots.length === 0 ? (
              <div style={{textAlign:"center",padding:"40px 16px"}}>
                <p style={{fontSize:28,marginBottom:8}}>😴</p>
                <p style={{fontSize:14,fontWeight:700,color:"var(--text)",marginBottom:4}}>
                  No classes on {DAYS_FULL[activeDay]}
                </p>
                <button onClick={openAdd}
                  style={{marginTop:8,padding:"9px 20px",borderRadius:20,border:"none",
                    background:"var(--green)",color:"#fff",fontSize:13,fontWeight:700,cursor:"pointer"}}>
                  + Add Class
                </button>
              </div>
            ) : (
              <div style={{display:"flex",flexDirection:"column",gap:8}}>
                {daySlots.map(s => {
                  const ongoing = isOngoing(s);
                  const upcoming = isUpcoming(s);
                  return (
                    <div key={s.id}
                      onClick={()=>openEdit(s)}
                      style={{display:"flex",gap:12,alignItems:"stretch",cursor:"pointer",
                        opacity:isPastOneTime(s)?0.55:1}}>
                      {/* Time column */}
                      <div style={{width:52,flexShrink:0,textAlign:"right",paddingTop:4}}>
                        <p style={{fontSize:11,fontWeight:700,color:"var(--text3)"}}>{fmtTime(s.startTime)}</p>
                        <p style={{fontSize:10,color:"var(--text4)"}}>{fmtTime(s.endTime)}</p>
                      </div>
                      {/* Color bar */}
                      <div style={{width:4,borderRadius:4,flexShrink:0,background:s.color||"var(--green)",
                        boxShadow:ongoing?`0 0 8px ${s.color}80`:""}}/>
                      {/* Content */}
                      <div style={{flex:1,background:"var(--bg2)",borderRadius:14,padding:"12px 14px",
                        border:`1px solid ${ongoing?s.color+"50":"var(--border)"}`,
                        boxShadow:ongoing?`0 0 0 1px ${s.color}30`:""}}>
                        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
                          <p style={{fontSize:14,fontWeight:800,color:"var(--text)"}}>{s.subject}</p>
                          {ongoing && <span style={{fontSize:10,fontWeight:700,color:s.color,
                            background:s.color+"18",borderRadius:20,padding:"2px 8px"}}>Now</span>}
                          {upcoming && !ongoing && <span style={{fontSize:10,fontWeight:700,color:"var(--amber)",
                            background:"var(--amber-bg)",borderRadius:20,padding:"2px 8px"}}>Soon</span>}
                          {!routineIsRecurring(s) && !ongoing && !upcoming && (
                            <span style={{fontSize:10,fontWeight:700,color:isPastOneTime(s)?"var(--text4)":"var(--text3)",
                              background:"var(--bg3)",borderRadius:20,padding:"2px 8px"}}>
                              {isPastOneTime(s) ? "🔂 Past" : `🔂 Once · ${fmtDateShort(s.date)}`}
                            </span>
                          )}
                        </div>
                        <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
                          {s.room && <p style={{fontSize:11,color:"var(--text3)"}}>📍 {s.room}</p>}
                          {s.teacher && <p style={{fontSize:11,color:"var(--text3)"}}>👤 {s.teacher}</p>}
                          {s.note && <p style={{fontSize:11,color:"var(--text3)"}}>📝 {s.note}</p>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ── Week View ── */}
        {viewMode === "week" && (
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            {weekGrid.map(({day,idx,slots:ds}) => (
              <div key={day}>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:6}}>
                  <p style={{fontSize:12,fontWeight:800,
                    color:idx===todayIdx?"var(--green)":"var(--text3)",
                    width:36,flexShrink:0}}>{day}</p>
                  {idx===todayIdx && (
                    <span style={{fontSize:10,fontWeight:700,color:"var(--green)",
                      background:"var(--green-bg)",borderRadius:20,padding:"2px 8px"}}>Today</span>
                  )}
                  {ds.length===0 && (
                    <p style={{fontSize:11,color:"var(--text4)"}}>— No classes</p>
                  )}
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:5,marginLeft:44}}>
                  {ds.map(s => (
                    <div key={s.id} onClick={()=>openEdit(s)}
                      style={{display:"flex",alignItems:"center",gap:8,
                        background:"var(--bg2)",border:"1px solid var(--border)",
                        borderRadius:10,padding:"8px 12px",cursor:"pointer",
                        borderLeft:`3px solid ${s.color||"var(--green)"}`}}>
                      <div style={{flex:1}}>
                        <p style={{fontSize:13,fontWeight:700,color:"var(--text)"}}>{s.subject}</p>
                        <p style={{fontSize:10,color:"var(--text3)"}}>
                          {fmtTime(s.startTime)}–{fmtTime(s.endTime)}
                          {s.room?` · ${s.room}`:""}
                        </p>
                      </div>
                      {isOngoing(s) && idx===todayIdx && (
                        <div style={{width:8,height:8,borderRadius:"50%",
                          background:s.color,boxShadow:`0 0 6px ${s.color}`}}/>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ══ Add/Edit Modal ══ */}
      {showAdd && (
        <div className="modal-overlay" onClick={()=>setShowAdd(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}
            style={{maxHeight:"92vh",overflowY:"auto"}}>
            <div className="modal-handle"/>
            <p style={{fontSize:16,fontWeight:800,color:"var(--text)",marginBottom:14,textAlign:"center"}}>
              {editSlot ? "Edit Class" : "Add Class"}
            </p>

            {/* Subject */}
            <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>Subject / Course *</p>
            <input className="modal-input"
              placeholder='e.g. "Data Structures", "Physics Lab"'
              value={form.subject} onChange={e=>setForm(f=>({...f,subject:e.target.value}))}
              style={{marginBottom:10}} autoFocus/>

            {/* Time row */}
            <div style={{display:"flex",gap:8,marginBottom:10}}>
              <div style={{flex:1}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>Start *</p>
                <input type="time" className="modal-input"
                  value={form.startTime} onChange={e=>setForm(f=>({...f,startTime:e.target.value}))}/>
              </div>
              <div style={{flex:1}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>End *</p>
                <input type="time" className="modal-input"
                  value={form.endTime} onChange={e=>setForm(f=>({...f,endTime:e.target.value}))}/>
              </div>
            </div>

            {/* Room + Teacher */}
            <div style={{display:"flex",gap:8,marginBottom:10}}>
              <div style={{flex:1}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>Room</p>
                <input className="modal-input" placeholder="e.g. Room 301"
                  value={form.room} onChange={e=>setForm(f=>({...f,room:e.target.value}))}/>
              </div>
              <div style={{flex:1}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>Teacher</p>
                <input className="modal-input" placeholder="e.g. Dr. Rahman"
                  value={form.teacher} onChange={e=>setForm(f=>({...f,teacher:e.target.value}))}/>
              </div>
            </div>

            {/* Note */}
            <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>Note (optional)</p>
            <input className="modal-input" placeholder="e.g. Bring lab coat"
              value={form.note} onChange={e=>setForm(f=>({...f,note:e.target.value}))}
              style={{marginBottom:12}}/>

            {/* Repeats every week toggle */}
            <div onClick={()=>setForm(f=>({...f,recurring:!f.recurring}))}
              style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"11px 14px",
                background:"var(--bg2)",borderRadius:"var(--r-sm)",marginBottom:12,cursor:"pointer"}}>
              <span style={{fontSize:13.5,fontWeight:600,color:"var(--text2)"}}>🔁 Repeats every week</span>
              <div style={{width:38,height:22,borderRadius:20,background:form.recurring?"var(--green)":"var(--border2)",position:"relative",transition:"background 0.2s"}}>
                <div style={{width:18,height:18,borderRadius:"50%",background:"#fff",position:"absolute",top:2,left:form.recurring?18:2,transition:"left 0.2s"}}/>
              </div>
            </div>

            {form.recurring ? (
              <>
                {/* Days */}
                <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:8}}>Repeat every *</p>
                <div style={{display:"flex",gap:6,marginBottom:14,flexWrap:"wrap"}}>
                  {DAYS.map((d,i) => (
                    <button key={d} onClick={()=>toggleDay(i)}
                      style={{minWidth:40,padding:"8px 6px",borderRadius:10,border:"none",
                        cursor:"pointer",fontSize:12,fontWeight:700,
                        background:form.days.includes(i)
                          ? "linear-gradient(135deg,var(--green),var(--green-deep))"
                          : "var(--bg3)",
                        color:form.days.includes(i)?"#fff":"var(--text3)",
                        boxShadow:form.days.includes(i)?"0 2px 8px var(--green-shadow)":"none"}}>
                      {d}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                {/* One-time date */}
                <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:5}}>Date *</p>
                <input type="date" className="modal-input" value={form.date}
                  onChange={e=>setForm(f=>({...f,date:e.target.value}))}
                  style={{marginBottom:14}}/>
              </>
            )}

            {/* Color */}
            <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:8}}>Color</p>
            <div style={{display:"flex",gap:8,marginBottom:16,flexWrap:"wrap"}}>
              {COLORS.map(c => (
                <button key={c} onClick={()=>setForm(f=>({...f,color:c}))}
                  style={{width:32,height:32,borderRadius:"50%",border:"none",cursor:"pointer",
                    background:c,
                    boxShadow:form.color===c?`0 0 0 3px var(--bg2), 0 0 0 5px ${c}`:"none",
                    transform:form.color===c?"scale(1.1)":"scale(1)",transition:"all 0.15s"}}/>
              ))}
            </div>

            <div className="modal-actions">
              {editSlot && (
                <button onClick={()=>{del(editSlot.id);setShowAdd(false);resetForm();setEditSlot(null);}}
                  style={{padding:"12px 16px",borderRadius:12,border:"1.5px solid var(--border)",
                    background:"none",color:"var(--red)",fontSize:13,fontWeight:700,cursor:"pointer"}}>
                  Delete
                </button>
              )}
              <button className="btn-cancel" onClick={()=>{setShowAdd(false);resetForm();setEditSlot(null);}}>
                Cancel
              </button>
              <button className="btn-create" onClick={save}
                disabled={!form.subject.trim()||(form.recurring?form.days.length===0:!form.date)}
                style={{flex:1}}>
                {editSlot ? "✅ Update" : "✅ Add Class"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}