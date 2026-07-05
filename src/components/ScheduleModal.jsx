import { useState } from "react";
import { SCHEDULE_TYPES, DAY_NAMES, createScheduleItem, updateScheduleItem, deleteScheduleItem } from "../lib/schedule";
import { showToast } from "../lib/toast";

export default function ScheduleModal({ uid, topics, customTopicNames = [], editItem, onClose }) {
  // Local calendar date (not UTC) — see note in Topic.jsx's SessionLabelModal
  const localToday = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
  };
  const [type, setType]         = useState(editItem?.type || "class");
  // "Custom" mode: a free-typed course/topic name not linked to a real Topic
  // folder — defaults on when editing an item that has no topicId, or when
  // there are no Topic folders yet at all (so new users aren't stuck).
  const [useCustom, setUseCustom] = useState(editItem ? !editItem.topicId : topics.length === 0);
  const [topicId, setTopicId]   = useState(editItem?.topicId || (topics[0]?.id || ""));
  const [customName, setCustomName] = useState(editItem && !editItem.topicId ? (editItem.topicName || "") : "");
  const [title, setTitle]       = useState(editItem?.title || "");
  const [recurring, setRecurring] = useState(editItem?.recurring || false);
  const [dayOfWeek, setDayOfWeek] = useState(editItem?.dayOfWeek ?? new Date().getDay());
  const [date, setDate]         = useState(editItem?.date || localToday());
  const [time, setTime]         = useState(editItem?.time || "");
  const [endTime, setEndTime]   = useState(editItem?.endTime || "");
  const [room, setRoom]         = useState(editItem?.room || "");
  const [saving, setSaving]     = useState(false);

  const topic = topics.find(t => t.id === topicId);

  const handleSave = async () => {
    if (useCustom ? !customName.trim() : !topicId) { showToast("❌ Pick or type a topic/course"); return; }
    if (type === "class" && recurring && dayOfWeek == null) { showToast("❌ Pick a day"); return; }
    if (!(type === "class" && recurring) && !date) { showToast("❌ Pick a date"); return; }
    if (type === "class" && time && endTime && time === endTime) { showToast("⚠️ Start and end time can't be the same"); return; }

    setSaving(true);
    const data = {
      type,
      title: title.trim() || SCHEDULE_TYPES[type].short,
      topicId: useCustom ? null : topicId,
      topicName: useCustom ? customName.trim() : (topic?.name || "Topic"),
      topicEmoji: useCustom ? "📌" : (topic?.emoji || "📚"),
      topicBg: useCustom ? "#ECEFF1" : (topic?.bg || "#E1F5EE"),
      room: room.trim() || null,
      time: time || null,
      endTime: (type === "class" && endTime) ? endTime : null,
      recurring: type === "class" ? recurring : false,
      dayOfWeek: (type === "class" && recurring) ? dayOfWeek : null,
      date: (type === "class" && recurring) ? null : date,
    };

    try {
      if (editItem) await updateScheduleItem(uid, editItem.id, data);
      else await createScheduleItem(uid, data);
      showToast(editItem ? "✅ Updated" : "✅ Added to schedule");
      onClose();
    } catch (e) {
      showToast("❌ " + (e.message || "Failed to save"));
    }
    setSaving(false);
  };

  const handleDelete = async () => {
    if (!editItem) return;
    setSaving(true);
    try {
      await deleteScheduleItem(uid, editItem.id);
      showToast("🗑️ Removed from schedule");
      onClose();
    } catch (e) {
      showToast("❌ " + (e.message || "Failed to delete — try again"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"88vh",overflowY:"auto"}}>
        <div className="modal-handle"/>
        <div className="modal-title">{editItem ? "Edit Schedule Entry" : "Add to Schedule"}</div>

        {/* Type chips */}
        <div style={{display:"flex",gap:6,marginBottom:16,flexWrap:"wrap"}}>
          {Object.entries(SCHEDULE_TYPES).map(([k,v]) => (
            <button key={k} onClick={()=>setType(k)}
              style={{
                display:"flex",alignItems:"center",gap:5,padding:"8px 13px",borderRadius:20,
                border: type===k ? `1.5px solid ${v.color}` : "1.5px solid var(--border)",
                background: type===k ? v.bg : "var(--bg2)",
                color: type===k ? v.color : "var(--text2)",
                fontSize:12.5, fontWeight:700, cursor:"pointer",
              }}>
              <span>{v.icon}</span>{v.label}
            </button>
          ))}
        </div>

        {/* Topic picker */}
        <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Course / Topic</p>

        <div style={{display:"flex",gap:6,marginBottom:10}}>
          <button onClick={()=>setUseCustom(false)} disabled={topics.length===0}
            style={{flex:1,padding:"8px 10px",borderRadius:10,border:!useCustom?"1.5px solid var(--green)":"1.5px solid var(--border)",
              background:!useCustom?"var(--green-bg)":"var(--bg2)",color:!useCustom?"var(--green)":"var(--text3)",
              fontSize:12.5,fontWeight:700,cursor:topics.length===0?"not-allowed":"pointer",opacity:topics.length===0?0.5:1}}>
            📁 From Topics
          </button>
          <button onClick={()=>setUseCustom(true)}
            style={{flex:1,padding:"8px 10px",borderRadius:10,border:useCustom?"1.5px solid var(--green)":"1.5px solid var(--border)",
              background:useCustom?"var(--green-bg)":"var(--bg2)",color:useCustom?"var(--green)":"var(--text3)",
              fontSize:12.5,fontWeight:700,cursor:"pointer"}}>
            ✏️ Type manually
          </button>
        </div>

        {useCustom ? (
          <>
            <input className="modal-input" placeholder='e.g. "CSE220" or "Physics Lab"'
              value={customName} onChange={e=>setCustomName(e.target.value)} style={{marginBottom:10}}/>
            {customTopicNames.length>0 && (
              <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:14}}>
                {customTopicNames.map(n=>(
                  <button key={n} onClick={()=>setCustomName(n)}
                    style={{padding:"6px 12px",border:"1.5px solid var(--border)",borderRadius:20,
                      background:customName===n?"var(--green)":"var(--bg2)",color:customName===n?"#fff":"var(--text2)",
                      fontSize:12,fontWeight:600,cursor:"pointer"}}>
                    {n}
                  </button>
                ))}
              </div>
            )}
            <p style={{fontSize:11,color:"var(--text4)",marginTop:-6,marginBottom:14}}>Won't be linked to a Topic folder — just a label.</p>
          </>
        ) : topics.length === 0 ? (
          <p style={{fontSize:13,color:"var(--text3)",marginBottom:14}}>No topics yet — use "Type manually" above, or create a topic first to link one.</p>
        ) : (
          <select value={topicId} onChange={e=>setTopicId(e.target.value)}
            style={{width:"100%",padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:14,marginBottom:14,boxSizing:"border-box"}}>
            {topics.map(t => <option key={t.id} value={t.id}>{t.emoji} {t.name}</option>)}
          </select>
        )}

        <input className="modal-input" placeholder={`Title (default: "${SCHEDULE_TYPES[type].short}")`}
          value={title} onChange={e=>setTitle(e.target.value)}/>

        {type === "class" && (
          <div onClick={()=>setRecurring(r=>!r)}
            style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"11px 14px",background:"var(--bg2)",borderRadius:"var(--r-sm)",marginBottom:14,cursor:"pointer"}}>
            <span style={{fontSize:13.5,fontWeight:600,color:"var(--text2)"}}>🔁 Repeats every week</span>
            <div style={{width:38,height:22,borderRadius:20,background:recurring?"var(--green)":"var(--border2)",position:"relative",transition:"background 0.2s"}}>
              <div style={{width:18,height:18,borderRadius:"50%",background:"#fff",position:"absolute",top:2,left:recurring?18:2,transition:"left 0.2s"}}/>
            </div>
          </div>
        )}

        {(type === "class" && recurring) ? (
          <>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Day</p>
            <div style={{display:"flex",gap:5,marginBottom:14,flexWrap:"wrap"}}>
              {DAY_NAMES.map((d,i) => (
                <button key={d} onClick={()=>setDayOfWeek(i)}
                  style={{width:42,padding:"9px 0",borderRadius:10,border: dayOfWeek===i?"1.5px solid var(--green)":"1.5px solid var(--border)",
                    background: dayOfWeek===i?"var(--green)":"var(--bg2)", color: dayOfWeek===i?"#fff":"var(--text2)",
                    fontSize:12,fontWeight:700,cursor:"pointer"}}>{d}</button>
              ))}
            </div>
          </>
        ) : (
          <input type="date" value={date} onChange={e=>setDate(e.target.value)}
            style={{width:"100%",padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5,marginBottom:14,boxSizing:"border-box"}}/>
        )}

        <div style={{display:"flex",gap:8,marginBottom:16}}>
          <div style={{flex:1}}>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Time (optional)</p>
            <input type="time" value={time} onChange={e=>setTime(e.target.value)}
              style={{width:"100%",padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5,boxSizing:"border-box"}}/>
          </div>
          {type === "class" && (
            <div style={{flex:1}}>
              <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>End time (optional)</p>
              <input type="time" value={endTime} onChange={e=>setEndTime(e.target.value)}
                style={{width:"100%",padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5,boxSizing:"border-box"}}/>
            </div>
          )}
          <div style={{flex:1}}>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Room (optional)</p>
            <input placeholder="e.g. 301" value={room} onChange={e=>setRoom(e.target.value)}
              style={{width:"100%",padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5,boxSizing:"border-box"}}/>
          </div>
        </div>
        {type === "class" && (
          <p style={{fontSize:11,color:"var(--text4)",marginTop:-10,marginBottom:16}}>Add an end time so this class shows as "NOW" on the home screen until it actually finishes.</p>
        )}

        <div className="modal-actions">
          {editItem ? (
            <button className="btn-cancel" onClick={handleDelete} disabled={saving} style={{color:"var(--red)"}}>Delete</button>
          ) : (
            <button className="btn-cancel" onClick={onClose}>Cancel</button>
          )}
          <button className="btn-create" style={{flex:1}} onClick={handleSave} disabled={saving || (useCustom ? !customName.trim() : !topicId)}>
            {saving ? "Saving…" : editItem ? "Save Changes" : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}