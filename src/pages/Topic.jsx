import { useState, useEffect, useRef, useCallback } from "react";
import { flushSync } from "react-dom";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import {
  collection, addDoc, onSnapshot, query, orderBy, where,
  serverTimestamp, doc, updateDoc, increment, deleteDoc, getDocs, getDoc
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getLinkPreview, getYouTubeTitle } from "../lib/linkPreview";
import { showToast } from "../lib/toast";
import { downloadFile, copyImageToClipboard } from "../lib/download";
import { ResourceSkeletonList } from "../components/Skeletons";
import usePullToRefresh from "../hooks/usePullToRefresh";
import { haptic } from "../lib/haptic";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import { getStorageConfig } from "../lib/cloudinary";
import { createReminder, relinkReminder, markReminderDone, rescheduleReminder } from "../lib/reminders";
import { extractPdfText, extractFileText } from "../lib/textExtract";

// Free Groq vision model — used by Topic Chat whenever the topic has image
// resources, so the AI can actually SEE them (not just their filename/OCR text).
const GROQ_VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";

function timeStr(ts) {
  if (!ts) return "";
  return ts.toDate().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
}

// ── Date-wise grouping helpers ──────────────────────────────────────────────
function dateKey(ts) {
  const d = ts?.toDate ? ts.toDate() : new Date();
  // Local calendar date (Y-M-D from local getters, zero-padded) — NOT
  // toISOString(), which is UTC and would shift the day boundary by the
  // timezone offset (e.g. resources saved between midnight–6am in
  // Bangladesh, UTC+6, would get grouped under the wrong day).
  const y = d.getFullYear(), m = String(d.getMonth()+1).padStart(2,"0"), day = String(d.getDate()).padStart(2,"0");
  return `${y}-${m}-${day}`;
}
function dateLabel(ts) {
  const d = ts?.toDate ? ts.toDate() : new Date();
  const now = new Date();
  const startOf = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString("en", { weekday:"long" });
  return d.toLocaleDateString("en", { month:"short", day:"numeric", year: d.getFullYear()!==now.getFullYear() ? "numeric" : undefined });
}

async function compressImage(file, maxWidthPx = 1280, qualityVal = 0.72) {
  if (!file.type.startsWith("image/")) return file;
  return new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxWidthPx) { height = Math.round(height * maxWidthPx / width); width = maxWidthPx; }
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      canvas.toBlob(blob => resolve(new File([blob], file.name, { type: "image/jpeg" })), "image/jpeg", qualityVal);
    };
    img.src = url;
  });
}

function resolveFileType(file) {
  if (file.type && file.type !== "") return file.type;
  const ext = (file.name || "").split(".").pop().toLowerCase();
  return ({
    jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", gif:"image/gif",
    webp:"image/webp", heic:"image/heic", heif:"image/heif",
    pdf:"application/pdf", doc:"application/msword",
    docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    txt:"text/plain", zip:"application/zip", mp4:"video/mp4", mov:"video/quicktime",
    // Fix #2: audio formats
    mp3:"audio/mpeg", m4a:"audio/mp4", wav:"audio/wav", ogg:"audio/ogg",
    aac:"audio/aac", flac:"audio/flac", opus:"audio/opus",
  })[ext] || "application/octet-stream";
}

async function fixFile(file) {
  const resolved = resolveFileType(file);
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], file.name, { type: resolved });
  } catch {
    return new File([file], file.name, { type: resolved });
  }
}

// ── Inline Tag Modal ──────────────────────────────────────────────────────────
function TagModal({ existingTags, onAdd, onClose }) {
  const [val, setVal] = useState("");
  const QUICK = ["#Important","#Exam","#Assignment","#Revision","#Reference","#Todo","#Urgent","#Later"];
  const add = (t) => {
    const tag = t.trim().startsWith("#") ? t.trim() : "#" + t.trim();
    if (tag.length > 1) { onAdd(tag); onClose(); }
  };
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">Add Tag</div>
        <div style={{display:"flex",gap:8,marginBottom:12}}>
          <input
            className="modal-input"
            style={{margin:0,flex:1}}
            placeholder="Type tag name..."
            value={val}
            onChange={e=>setVal(e.target.value)}
            onKeyDown={e=>{ if(e.key==="Enter") add(val); }}
            autoFocus
          />
          <button className="btn-create" style={{flex:"none",padding:"0 18px",margin:0}} onClick={()=>add(val)} disabled={!val.trim()}>Add</button>
        </div>
        <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Quick Tags</p>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:4}}>
          {QUICK.filter(q=>!(existingTags||[]).includes(q)).map(q=>(
            <button key={q} onClick={()=>add(q)}
              style={{padding:"5px 12px",border:"1.5px solid var(--border)",borderRadius:20,background:"var(--bg3)",color:"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer",transition:"all 0.15s"}}>
              {q}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Label a resource's "session" — e.g. Lecture 1, CT-01 Materials ─────────
function SessionLabelModal({ existingSessions, currentLabel, currentDate, onSave, onRemove, onClose }) {
  // Local calendar date (not UTC) — toISOString() alone would show yesterday's
  // date for anyone in a positive UTC-offset timezone (e.g. Bangladesh, UTC+6)
  // between midnight and ~6am local time.
  const localToday = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
  };
  const [label, setLabel] = useState(currentLabel || "");
  const [date, setDate]   = useState(currentDate || localToday());
  const [saving, setSaving] = useState(false);

  // Suggest the next number for the most common prefix pattern already in use
  const suggestions = (() => {
    const bases = ["Lecture", "Class", "CT"];
    const nums = {};
    existingSessions.forEach(s => {
      const m = s.match(/^(Lecture|Class|CT-?)\s*0*(\d+)/i);
      if (m) {
        const base = /ct/i.test(m[1]) ? "CT" : m[1][0].toUpperCase()+m[1].slice(1).toLowerCase();
        nums[base] = Math.max(nums[base]||0, parseInt(m[2],10));
      }
    });
    return bases.map(b => {
      const next = (nums[b]||0) + 1;
      return b==="CT" ? `CT-${String(next).padStart(2,"0")} Materials` : `${b} ${next}`;
    });
  })();

  const handleSave = async () => {
    const cleaned = label.trim().replace(/\s+/g, " ");
    if (!cleaned) { showToast("❌ Enter a session name"); return; }
    // Reuse an existing session's exact casing if this is the same label
    // typed differently (e.g. "lecture 1" vs "Lecture 1") — keeps the
    // filter chips from fragmenting into near-duplicates.
    const match = existingSessions.find(s => s.toLowerCase() === cleaned.toLowerCase());
    const finalLabel = match || cleaned;
    setSaving(true);
    try {
      await onSave(finalLabel, date);
      onClose();
    } catch (e) {
      showToast("❌ " + (e.message || "Failed to save — try again"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">🗓️ Label Session</div>

        <input
          className="modal-input"
          placeholder='e.g. "Lecture 3" or "CT-01 Materials"'
          value={label}
          onChange={e=>setLabel(e.target.value)}
          autoFocus
        />

        {suggestions.length>0 && (
          <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:14}}>
            {suggestions.map(s=>(
              <button key={s} onClick={()=>setLabel(s)}
                style={{padding:"6px 12px",border:"1.5px solid var(--border)",borderRadius:20,background:"var(--bg3)",color:"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer"}}>
                {s}
              </button>
            ))}
          </div>
        )}

        {existingSessions.length>0 && (
          <>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Existing sessions</p>
            <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:14}}>
              {existingSessions.map(s=>(
                <button key={s} onClick={()=>setLabel(s)}
                  style={{padding:"6px 12px",border:"1.5px solid var(--border)",borderRadius:20,background:label===s?"var(--green)":"var(--bg2)",color:label===s?"#fff":"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer"}}>
                  {s}
                </button>
              ))}
            </div>
          </>
        )}

        <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Session date</p>
        <input type="date" value={date} onChange={e=>setDate(e.target.value)}
          style={{width:"100%",padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5,marginBottom:16,boxSizing:"border-box"}}/>

        <div className="modal-actions">
          {currentLabel ? (
            <button className="btn-cancel" onClick={()=>{onRemove(); onClose();}}>Remove label</button>
          ) : (
            <button className="btn-cancel" onClick={onClose}>Cancel</button>
          )}
          <button className="btn-create" style={{flex:1}} onClick={handleSave} disabled={saving || !label.trim()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Class label — groups a resource (and any reminder set on it) under a
// course/class name, e.g. "CSE220" or "Physics Lab", for the Study Progress
// → "By Class" breakdown. Deliberately simple: no date, just a name.
function ClassLabelModal({ existingLabels, currentLabel, onSave, onRemove, onClose }) {
  const [label, setLabel] = useState(currentLabel || "");
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const cleaned = label.trim().replace(/\s+/g, " ");
    if (!cleaned) { showToast("❌ Enter a class name"); return; }
    // Reuse an existing label's exact casing if this is the same class typed
    // differently — keeps the Study Progress "By Class" list from
    // fragmenting into near-duplicates (e.g. "cse220" vs "CSE220").
    const match = existingLabels.find(s => s.toLowerCase() === cleaned.toLowerCase());
    const finalLabel = match || cleaned;
    setSaving(true);
    try {
      await onSave(finalLabel);
      onClose();
    } catch (e) {
      showToast("❌ " + (e.message || "Failed to save — try again"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">📚 Class Label</div>

        <input
          className="modal-input"
          placeholder='e.g. "CSE220" or "Physics Lab"'
          value={label}
          onChange={e=>setLabel(e.target.value)}
          onKeyDown={e => { if (e.key==="Enter") handleSave(); }}
          autoFocus
        />

        {existingLabels.length>0 && (
          <>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Existing classes</p>
            <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:16}}>
              {existingLabels.map(s=>(
                <button key={s} onClick={()=>setLabel(s)}
                  style={{padding:"6px 12px",border:"1.5px solid var(--border)",borderRadius:20,background:label===s?"var(--green)":"var(--bg2)",color:label===s?"#fff":"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer"}}>
                  {s}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="modal-actions">
          {currentLabel ? (
            <button className="btn-cancel" onClick={()=>{onRemove(); onClose();}}>Remove label</button>
          ) : (
            <button className="btn-cancel" onClick={onClose}>Cancel</button>
          )}
          <button className="btn-create" style={{flex:1}} onClick={handleSave} disabled={saving || !label.trim()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Set Reminder — date + time picker, linked to this resource ─────────────
function ReminderPickerModal({ defaultText, defaultDueAt, title, onSave, onClose }) {
  const now = defaultDueAt ? new Date(defaultDueAt) : new Date();
  if (!defaultDueAt) now.setMinutes(now.getMinutes() - now.getTimezoneOffset() + 30); // default: 30 min from now, local time
  else now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  const [text, setText] = useState(defaultText || "");
  const [date, setDate]  = useState(now.toISOString().slice(0,10));
  const [time, setTime]  = useState(now.toISOString().slice(11,16));
  const [saving, setSaving] = useState(false);

  const QUICK = [
    { l:"In 1 hour",  mins:60 },
    { l:"Tonight 8pm", special:"tonight" },
    { l:"Tomorrow 9am", special:"tomorrow" },
    { l:"In 3 days",  mins:3*1440 },
  ];
  const applyQuick = (q) => {
    let d = new Date();
    if (q.mins) d = new Date(Date.now() + q.mins*60000);
    else if (q.special==="tonight") { d.setHours(20,0,0,0); if (d < new Date()) d.setDate(d.getDate()+1); }
    else if (q.special==="tomorrow") { d.setDate(d.getDate()+1); d.setHours(9,0,0,0); }
    const local = new Date(d.getTime() - d.getTimezoneOffset()*60000);
    setDate(local.toISOString().slice(0,10));
    setTime(local.toISOString().slice(11,16));
  };

  const handleSave = async () => {
    if (!text.trim() || !date || !time) { showToast("❌ Fill in all fields"); return; }
    const dueAt = new Date(`${date}T${time}`).toISOString();
    if (new Date(dueAt) <= new Date()) { showToast("❌ Pick a time in the future"); return; }
    setSaving(true);
    try {
      await onSave(text.trim(), dueAt);
      onClose();
    } catch (e) {
      showToast("❌ " + (e.message || "Failed to save reminder — try again"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">{title || "⏰ Set Reminder"}</div>

        <input
          className="modal-input"
          placeholder="Remind me to..."
          value={text}
          onChange={e=>setText(e.target.value)}
          autoFocus
        />

        <div style={{display:"flex",gap:8,marginBottom:12}}>
          <input type="date" value={date} onChange={e=>setDate(e.target.value)}
            style={{flex:1,padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5}}/>
          <input type="time" value={time} onChange={e=>setTime(e.target.value)}
            style={{flex:1,padding:"11px 12px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:13.5}}/>
        </div>

        <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Quick pick</p>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:16}}>
          {QUICK.map(q=>(
            <button key={q.l} onClick={()=>applyQuick(q)}
              style={{padding:"6px 12px",border:"1.5px solid var(--border)",borderRadius:20,background:"var(--bg3)",color:"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer"}}>
              {q.l}
            </button>
          ))}
        </div>

        <button className="btn-create" style={{width:"100%"}} onClick={handleSave} disabled={saving}>
          {saving ? "Saving…" : title ? "Reschedule" : "Save Reminder"}
        </button>
      </div>
    </div>
  );
}

// ── Bulk Delete Confirmation ──────────────────────────────────────────────────
function BulkDeleteModal({ count, onConfirm, onCancel }) {
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
        <div className="modal-handle"/>
        <div style={{textAlign:"center",padding:"8px 0 22px"}}>
          <div style={{
            width:72, height:72,
            background:"var(--red-bg)",
            border:"1px solid rgba(220,38,38,0.18)",
            borderRadius:22, display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:32, margin:"0 auto 16px",
          }}>🗑️</div>
          <p style={{fontSize:17,fontWeight:800,color:"var(--text)",marginBottom:8,letterSpacing:"-0.3px"}}>Delete {count} item{count>1?"s":""}?</p>
          <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,maxWidth:260,margin:"0 auto"}}>This cannot be undone. All selected resources will be permanently removed.</p>
        </div>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onCancel}>Cancel</button>
          <button onClick={onConfirm} style={{flex:1,padding:"13px",border:"none",borderRadius:12,fontSize:14,fontWeight:700,color:"#fff",background:"linear-gradient(135deg,#dc2626,#b91c1c)",cursor:"pointer",boxShadow:"0 4px 14px rgba(220,38,38,0.32)"}}>Delete {count>1?count+" items":"item"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Selection bar ─────────────────────────────────────────────────────────────
function SelectionBar({ selected, onCopy, onDelete, onShare, onMove, onTag, onSession, onClear }) {
  return (
    <div className="selection-bar" style={{ overflowX:"auto", gap:4 }}>
      <button onClick={onClear} className="btn-icon" style={{ flexShrink:0 }}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
      <span style={{ flexShrink:0, fontSize:13, fontWeight:700, color:"var(--text)", marginRight:4 }}>{selected} selected</span>
      <button className="sel-btn tag"    onClick={onTag}   style={{ flexShrink:0 }}><span className="sel-btn-icon">🏷️</span>Tag</button>
      <button className="sel-btn"        onClick={onSession} style={{ flexShrink:0 }}><span className="sel-btn-icon">🗓️</span>Session</button>
      <button className="sel-btn move"   onClick={onMove}  style={{ flexShrink:0 }}><span className="sel-btn-icon">📂</span>Move</button>
      <button className="sel-btn"        onClick={onCopy}  style={{ flexShrink:0 }}><span className="sel-btn-icon">📋</span>Copy</button>
      <button className="sel-btn"        onClick={onShare} style={{ flexShrink:0 }}><span className="sel-btn-icon">📤</span>Share</button>
      <button className="sel-btn danger" onClick={onDelete} style={{ flexShrink:0 }}><span className="sel-btn-icon">🗑️</span>Delete</button>
    </div>
  );
}

// ── Three-dot menu for single ResourceBubble fullscreen viewer ────────────────
// ── ScanOverlayModal — standalone Lens-style scan for any imageUrl ────────────
function ScanOverlayModal({ imageUrl, onClose }) {
  const [loading, setLoading]  = useState(true);
  const [words,   setWords]    = useState(null);
  const [natSize, setNatSize]  = useState(null);
  const [selIdxs, setSelIdxs]  = useState(new Set());
  const [dragSt,  setDragSt]   = useState(null);
  const [drag,    setDrag]      = useState(false);
  const imgRef     = useRef(null);

  useEffect(() => {
    let cancelled = false, worker = null;
    (async () => {
      showToast("🔍 Scanning text…");
      try {
        const mod = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js");
        const cw  = mod.createWorker || mod.default?.createWorker;
        worker = await cw(["ben","eng"], 1, { errorHandler:()=>{} });
        const { data } = await worker.recognize(imageUrl);
        if (cancelled) return;
        const avgH = data.words?.length ? data.words.reduce((s,w)=>s+(w.bbox.y1-w.bbox.y0),0)/data.words.length : 20;
        const thr  = avgH * 0.6;
        let li=0, pY=data.words?.[0]?(data.words[0].bbox.y0+data.words[0].bbox.y1)/2:0;
        const parsed = (data.words||[]).filter(w=>w.text?.trim()).map((w,i)=>{
          const mY=(w.bbox.y0+w.bbox.y1)/2; if(i>0&&Math.abs(mY-pY)>thr)li++; pY=mY;
          return {text:w.text,x0:w.bbox.x0,y0:w.bbox.y0,x1:w.bbox.x1,y1:w.bbox.y1,lineIdx:li};
        });
        const ns = await new Promise(res=>{
          const p=new Image(); p.onload=()=>res({w:p.naturalWidth,h:p.naturalHeight});
          p.onerror=()=>res({w:1000,h:1000}); p.src=imageUrl;
          setTimeout(()=>res({w:1000,h:1000}),5000);
        });
        if (!cancelled) {
          setWords(parsed); setNatSize(ns); setLoading(false);
          if(!parsed.length) showToast("\u26a0\ufe0f No text found"); else showToast(`\u2705 ${parsed.length} words found — tap or drag to select`);
        }
      } catch { if(!cancelled){ showToast("\u274c Scan failed"); onClose(); } }
      finally { if(worker){try{await worker.terminate();}catch{}} }
    })();
    return ()=>{cancelled=true;};
  }, [imageUrl]);

  useEffect(()=>{ const h=(e)=>{if(e.key==="Escape")onClose();}; window.addEventListener("keydown",h); return()=>window.removeEventListener("keydown",h); },[onClose]);

  const hit = (clientX, clientY) => {
    if (!words||!natSize||!imgRef.current) return -1;
    const el=imgRef.current, r=el.getBoundingClientRect();
    const rx=clientX-r.left, ry=clientY-r.top;
    const sx=el.clientWidth/natSize.w, sy=el.clientHeight/natSize.h, P=8;
    return words.findIndex(w=>rx>=w.x0*sx-P&&rx<=w.x1*sx+P&&ry>=w.y0*sy-P&&ry<=w.y1*sy+P);
  };
  const expand = (a,b) => { const lo=Math.min(a,b),hi=Math.max(a,b); setSelIdxs(new Set(Array.from({length:hi-lo+1},(_,i)=>lo+i))); };
  const getText = (ids) => {
    if(!words||!ids.size)return "";
    const lines={}; [...ids].sort((a,b)=>a-b).map(i=>words[i]).forEach(w=>{if(!lines[w.lineIdx])lines[w.lineIdx]=[];lines[w.lineIdx].push(w.text);});
    return Object.keys(lines).sort((a,b)=>+a-+b).map(l=>lines[l].join(" ")).join("\n");
  };
  const getAllText = () => { if(!words)return ""; const L={}; words.forEach(w=>{if(!L[w.lineIdx])L[w.lineIdx]=[];L[w.lineIdx].push(w.text);}); return Object.keys(L).sort((a,b)=>+a-+b).map(l=>L[l].join(" ")).join("\n"); };

  const el  = imgRef.current;
  const scX = el&&natSize ? el.clientWidth /natSize.w : 1;
  const scY = el&&natSize ? el.clientHeight/natSize.h : 1;

  const Btn = ({onClick,children,primary,muted})=>(
    <button onClick={onClick} style={{padding:"7px 14px",borderRadius:18,border:primary?"none":"1px solid rgba(255,255,255,0.2)",background:primary?"var(--green)":muted?"transparent":"rgba(255,255,255,0.10)",color:muted?"rgba(255,255,255,0.55)":"#fff",fontSize:12.5,fontWeight:primary?700:600,cursor:"pointer"}}>{children}</button>
  );

  return (
    <div style={{position:"fixed",inset:0,zIndex:310,background:"rgba(5,7,14,0.97)",display:"flex",flexDirection:"column",animation:"fadeIn .15s ease"}} onClick={e=>e.stopPropagation()}>
      {/* Close */}
      <button onClick={onClose} style={{position:"absolute",top:18,left:18,width:40,height:40,borderRadius:"50%",background:"rgba(255,255,255,0.10)",border:"1px solid rgba(255,255,255,0.14)",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",backdropFilter:"blur(8px)",zIndex:10}}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
      {/* Scrollable image area */}
      <div style={{flex:1,overflow:"auto",display:"flex",justifyContent:"center",alignItems:"flex-start",paddingTop:64,paddingBottom:140,position:"relative"}}>
        {loading && (
          <div style={{position:"fixed",top:"45%",left:"50%",transform:"translate(-50%,-50%)",color:"#fff",fontSize:14,fontWeight:600,background:"rgba(0,0,0,0.6)",padding:"12px 22px",borderRadius:24,display:"flex",alignItems:"center",gap:10,zIndex:20}}>
            <div style={{width:16,height:16,borderRadius:"50%",border:"2px solid rgba(255,255,255,0.3)",borderTopColor:"#fff",animation:"spin 0.7s linear infinite"}}/>
            Scanning…
          </div>
        )}
        <div style={{position:"relative",display:"inline-block"}}>
          <img ref={imgRef} src={imageUrl} alt="" style={{maxWidth:"96vw",maxHeight:"none",objectFit:"contain",borderRadius:6,display:"block",userSelect:"none",WebkitUserSelect:"none"}}/>
          {words&&natSize&&el&&(
            <div
              style={{position:"absolute",left:0,top:0,width:el.clientWidth,height:el.clientHeight,cursor:"text"}}
              onMouseDown={e=>{const i=hit(e.clientX,e.clientY);if(i<0)return;setDragSt(i);setDrag(true);setSelIdxs(new Set([i]));}}
              onMouseMove={e=>{if(!drag||dragSt===null)return;const i=hit(e.clientX,e.clientY);if(i>=0)expand(dragSt,i);}}
              onMouseUp={()=>setDrag(false)}
              onClick={e=>{
                const i=hit(e.clientX,e.clientY);if(i<0)return;
                if(e.detail>=3){const ln=words[i].lineIdx;setSelIdxs(new Set(words.reduce((a,w,j)=>{if(w.lineIdx===ln)a.push(j);return a;},[]))); return;}
                if(e.shiftKey&&dragSt!==null){expand(dragSt,i);return;}
                setDragSt(i);setSelIdxs(p=>{const n=new Set(p);if(n.has(i)&&n.size===1)n.delete(i);else{n.clear();n.add(i);}return n;});
              }}
              onTouchStart={e=>{e.stopPropagation();const t=e.touches[0],i=hit(t.clientX,t.clientY);if(i<0)return;setDragSt(i);setDrag(true);setSelIdxs(new Set([i]));}}
              onTouchMove={e=>{e.stopPropagation();if(!drag||dragSt===null)return;const i=hit(e.touches[0].clientX,e.touches[0].clientY);if(i>=0)expand(dragSt,i);}}
              onTouchEnd={e=>{e.stopPropagation();setDrag(false);}}
            >
              {words.map((w,i)=>(
                <div key={i} style={{position:"absolute",left:w.x0*scX,top:w.y0*scY,width:(w.x1-w.x0)*scX,height:(w.y1-w.y0)*scY,background:selIdxs.has(i)?"rgba(59,130,246,0.45)":"rgba(255,255,255,0.06)",border:selIdxs.has(i)?"1.5px solid rgba(96,165,250,0.8)":"1px solid rgba(255,255,255,0.08)",borderRadius:3,boxSizing:"border-box",pointerEvents:"none",transition:"background 0.08s"}}/>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* Toolbar */}
      <div style={{position:"absolute",bottom:0,left:0,right:0,background:"rgba(10,10,18,0.96)",backdropFilter:"blur(20px)",borderTop:"1px solid rgba(255,255,255,0.10)",padding:"10px 12px max(env(safe-area-inset-bottom),10px)",zIndex:5}}>
        {selIdxs.size>0&&<div style={{background:"rgba(255,255,255,0.07)",borderRadius:10,padding:"6px 11px",marginBottom:8,fontSize:12.5,color:"rgba(255,255,255,0.85)",lineHeight:1.5,maxHeight:48,overflowY:"auto",wordBreak:"break-word",userSelect:"text",WebkitUserSelect:"text"}}>{getText(selIdxs)}</div>}
        <div style={{display:"flex",gap:7,flexWrap:"wrap",alignItems:"center"}}>
          <Btn onClick={()=>setSelIdxs(new Set(words?.map((_,i)=>i)||[]))}>Select all</Btn>
          {selIdxs.size>0&&<Btn primary onClick={async()=>{await navigator.clipboard.writeText(getText(selIdxs));showToast("\u2705 Copied!");}}>Copy ({selIdxs.size})</Btn>}
          {!loading&&words?.length>0&&<Btn onClick={async()=>{await navigator.clipboard.writeText(getAllText());showToast("\u2705 All text copied!");}}>Copy all</Btn>}
          {selIdxs.size>0&&<Btn muted onClick={()=>setSelIdxs(new Set())}>Clear</Btn>}
          <Btn onClick={onClose} style={{marginLeft:"auto"}}>Done</Btn>
        </div>
      </div>
    </div>
  );
}

function SingleViewerMenu({ cur, onStartTextScan, onShare, onDownload, onCopyImg, onCopyLink, onSelect, onDelete, onMenuOpenChange }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const btnRef  = useRef(null);

  const setOpenAndNotify = (val) => {
    setOpen(val);
    onMenuOpenChange?.(val);
  };

  // Use pointerdown in capture phase + stopImmediatePropagation so
  // the overlay's click/touchend handler never fires on outside-tap.
  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (menuRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      setOpenAndNotify(false);
    };
    document.addEventListener("pointerdown", handler, { capture: true });
    return () => document.removeEventListener("pointerdown", handler, { capture: true });
  }, [open]);

  const items = [
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>, label:"Copy image", action:() => { setOpen(false); onCopyImg(); } },
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>, label:"Copy link", action:() => { setOpen(false); onCopyLink(); } },
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>, label:"Share", action:() => { setOpen(false); onShare(); } },
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>, label:"Download", action:async() => { setOpen(false); showToast("⬇️ Downloading…"); try { await downloadFile(cur.fileUrl, cur.fileName||"file"); } catch { window.open(cur.fileUrl,"_blank"); } } },
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>, label:"Select", action:() => { setOpen(false); onSelect(); } },
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="12" y1="7" x2="12" y2="17"/></svg>, label:"Scan & select text", action:() => { setOpen(false); onStartTextScan(); } },
    { icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>, label:"Delete", labelColor:"#ef4444", action:() => { setOpen(false); onDelete(); } },
  ];
  return (
    <>
      <button
        ref={btnRef}
        onClick={e => { e.stopPropagation(); setOpenAndNotify(o => !o); }}
        style={{ position:"absolute", top:18, right:18, width:40, height:40, borderRadius:"50%", background:open?"rgba(255,255,255,0.20)":"rgba(255,255,255,0.10)", border:"1px solid rgba(255,255,255,0.14)", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", backdropFilter:"blur(8px)", zIndex:20, transition:"background 0.15s" }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>
      </button>
      {open && (
        <div ref={menuRef}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          style={{ position:"absolute", top:66, right:14, background:"rgba(18,20,28,0.96)", backdropFilter:"blur(20px)", border:"1px solid rgba(255,255,255,0.12)", borderRadius:16, padding:"6px", minWidth:200, boxShadow:"0 8px 40px rgba(0,0,0,0.6)", zIndex:20, animation:"fadeIn 0.12s ease" }}
        >
          {items.map((item, i) => (
            <div key={i} onClick={item.action}
              style={{ display:"flex", alignItems:"center", gap:12, padding:"10px 13px", cursor:"pointer", borderRadius:11, transition:"background 0.12s", color:item.labelColor||"#fff" }}
              onMouseEnter={e => e.currentTarget.style.background="rgba(255,255,255,0.08)"}
              onMouseLeave={e => e.currentTarget.style.background="transparent"}
            >
              <span style={{ color:item.labelColor||"rgba(255,255,255,0.85)", flexShrink:0 }}>{item.icon}</span>
              <span style={{ fontSize:14, fontWeight:500 }}>{item.label}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ── Shared Fullscreen Image Viewer (used by GroupBubble + ResourceBubble) ─────
function GroupImageViewer({
  viewerImages, previewIdx, zoom, zoomOrigin, swiping, swipeDelta,
  onClose, goPrev, goNext, setPreviewIdx, setZoom,
  onTouchStart, onTouchMove, onTouchEnd, onWheel, onDoubleTap,
  onShare, onDownload, onDelete, onSelectFile, onCopy,
}) {
  const [menuOpen,  setMenuOpen]  = useState(false);
  const [scanUrl,   setScanUrl]   = useState(null);
  const overlayRef  = useRef(null);
  const menuRef     = useRef(null);
  const menuBtnRef  = useRef(null);
  const cur = viewerImages[previewIdx] || viewerImages[0];
  if (!cur) return null;

  const runViewerOCR = () => {
    setMenuOpen(false);
    setScanUrl(cur.fileUrl);
  };

  // Close menu on outside click/touch WITHOUT closing the overlay itself
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e) => {
      if (menuRef.current?.contains(e.target) || menuBtnRef.current?.contains(e.target)) return;
      e.stopPropagation();
      e.stopImmediatePropagation(); // fully block overlay onClick/onTouchEnd
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", handler, { capture: true });
    return () => document.removeEventListener("pointerdown", handler, { capture: true });
  }, [menuOpen]);

  // Fix: React onTouchMove is passive by default — can't call preventDefault().
  // Attach non-passive listeners imperatively so swipe/pinch can block scroll.
  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    const opts = { passive: false };
    el.addEventListener("touchmove", onTouchMove, opts);
    el.addEventListener("touchstart", onTouchStart, opts);
    el.addEventListener("wheel", onWheel, opts);
    return () => {
      el.removeEventListener("touchmove", onTouchMove, opts);
      el.removeEventListener("touchstart", onTouchStart, opts);
      el.removeEventListener("wheel", onWheel, opts);
    };
  }, [onTouchMove, onTouchStart, onWheel]);

  const BtnSvg = ({ d, vb="0 0 24 24" }) => (
    <svg viewBox={vb} width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d}/>
    </svg>
  );

  

  const menuItems = [
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>,
      label: "Copy image", action: async () => { setMenuOpen(false); const ok = await copyImageToClipboard(cur.fileUrl); showToast(ok ? "✅ Image copied!" : "🔗 URL copied"); }
    },
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>,
      label: "Copy link", action: () => { setMenuOpen(false); navigator.clipboard.writeText(cur.fileUrl); showToast("🔗 Link copied!"); }
    },
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>,
      label: "Share", action: () => { setMenuOpen(false); onShare(cur); }
    },
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>,
      label: "Download", action: async () => { setMenuOpen(false); showToast("⬇️ Downloading…"); try { await downloadFile(cur.fileUrl, cur.fileName||"image.jpg"); } catch { window.open(cur.fileUrl,"_blank"); } }
    },
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
      label: "Select", action: () => { setMenuOpen(false); onSelectFile && onSelectFile(cur); onClose(); }
    },
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="12" y1="7" x2="12" y2="17"/></svg>,
      label: "Scan & select text", action: runViewerOCR,
    },
    {
      icon: <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>,
      label: "Delete", labelColor:"#ef4444", action: () => { setMenuOpen(false); onDelete(cur); onClose(); }
    },
  ];

  return (
    <div
      ref={overlayRef}
      id="img-overlay-active"
      className="img-overlay"
      onClick={e => {
        // If three-dot menu is open, close it instead of closing the viewer
        if (menuOpen) { setMenuOpen(false); return; }
        if (zoom <= 1) onClose();
      }}
      onTouchEnd={onTouchEnd}
      style={{ flexDirection:"column", justifyContent:"center" }}
    >
      {/* Image */}
      <div style={{ position:"relative", display:"flex", alignItems:"center", justifyContent:"center", width:"100%", height:"100%", overflow:"hidden", padding:"58px 0 10px" }}>
        <img
          src={cur.fileUrl} alt=""
          onClick={onDoubleTap}
          style={{
            maxWidth:"92%", maxHeight:"90dvh", objectFit:"contain", borderRadius:8,
            transform: zoom > 1 ? `scale(${zoom})` : `translateX(${swiping ? swipeDelta : 0}px)`,
            transformOrigin: zoom > 1 ? `${zoomOrigin.x}% ${zoomOrigin.y}%` : "center center",
            transition: (swiping||zoom>1) ? "none" : "transform 0.22s cubic-bezier(.4,0,.2,1)",
            userSelect:"none", WebkitUserSelect:"none",
            cursor: zoom > 1 ? "zoom-out" : "zoom-in",
          }}
        />
        {viewerImages.length > 1 && (
          <button onClick={goPrev} style={{ position:"absolute", left:12, top:"50%", transform:"translateY(-50%)", width:38, height:38, borderRadius:"50%", background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", color:"#fff", fontSize:18, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", backdropFilter:"blur(8px)" }}>‹</button>
        )}
        {viewerImages.length > 1 && (
          <button onClick={goNext} style={{ position:"absolute", right:12, top:"50%", transform:"translateY(-50%)", width:38, height:38, borderRadius:"50%", background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", color:"#fff", fontSize:18, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", backdropFilter:"blur(8px)" }}>›</button>
        )}
      </div>

      {/* Top bar: close + three-dot */}
      <button className="img-close" onClick={onClose} style={{ left:18, right:"auto" }}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>

      {/* Three-dot button */}
      <button
        ref={menuBtnRef}
        onClick={e => { e.stopPropagation(); setMenuOpen(o => !o); }}
        style={{ position:"absolute", top:18, right:18, width:40, height:40, borderRadius:"50%", background:menuOpen?"rgba(255,255,255,0.20)":"rgba(255,255,255,0.10)", border:"1px solid rgba(255,255,255,0.14)", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", backdropFilter:"blur(8px)", transition:"background 0.15s" }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>
      </button>

      {/* Three-dot dropdown menu */}
      {menuOpen && (
        <div
          ref={menuRef}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          style={{
            position:"absolute", top:66, right:14,
            background:"rgba(18,20,28,0.96)", backdropFilter:"blur(20px)",
            border:"1px solid rgba(255,255,255,0.12)", borderRadius:16,
            padding:"6px", minWidth:200,
            boxShadow:"0 8px 40px rgba(0,0,0,0.6)",
            zIndex:10, animation:"fadeIn 0.12s ease",
          }}
        >
          {menuItems.map((item, i) => item.hide ? null : (
            <div key={i}
              onClick={item.action}
              style={{
                display:"flex", alignItems:"center", gap:12,
                padding:"10px 13px", cursor: item.action ? "pointer" : "default",
                borderRadius:11, transition:"background 0.12s",
                color: item.labelColor || "#fff",
                opacity: item.action ? 1 : 0.5,
              }}
              onMouseEnter={e => { if(item.action) e.currentTarget.style.background="rgba(255,255,255,0.08)"; }}
              onMouseLeave={e => e.currentTarget.style.background="transparent"}
            >
              <span style={{ color: item.labelColor || "rgba(255,255,255,0.85)", flexShrink:0 }}>{item.icon}</span>
              <span style={{ fontSize:14, fontWeight:500 }}>{item.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Zoom reset */}
      {zoom > 1 && (
        <button onClick={e => { e.stopPropagation(); setZoom(1); }}
          style={{ position:"absolute", top:70, left:16, background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", borderRadius:20, color:"#fff", fontSize:12, fontWeight:700, padding:"5px 13px", cursor:"pointer", backdropFilter:"blur(8px)" }}>
          {zoom.toFixed(1)}× · Reset
        </button>
      )}

      {/* Image counter — top center, minimal */}
      {viewerImages.length > 1 && (
        <div style={{
          position:"absolute", top:22, left:"50%", transform:"translateX(-50%)",
          background:"rgba(0,0,0,0.45)", backdropFilter:"blur(8px)",
          border:"1px solid rgba(255,255,255,0.12)",
          borderRadius:20, padding:"4px 12px",
          color:"rgba(255,255,255,0.9)", fontSize:12, fontWeight:600,
          pointerEvents:"none", zIndex:5,
        }}>
          {previewIdx + 1} / {viewerImages.length}
        </div>
      )}

      {/* Dot indicators */}
      {viewerImages.length > 1 && (
        <div style={{ display:"flex", gap:6, justifyContent:"center", position:"absolute", bottom:88, left:0, right:0 }}>
          {viewerImages.map((_, i) => (
            <div key={i} onClick={e => { e.stopPropagation(); setPreviewIdx(i); }}
              style={{ width:i===previewIdx?20:7, height:7, borderRadius:4, cursor:"pointer",
                background:i===previewIdx?"#fff":"rgba(255,255,255,0.38)",
                transition:"all 0.22s cubic-bezier(.4,0,.2,1)" }}/>
          ))}
        </div>
      )}

      {scanUrl && <ScanOverlayModal imageUrl={scanUrl} onClose={() => setScanUrl(null)}/>}

    </div>
  );
}

// ── PC right-click context menu ───────────────────────────────────────────────
function PcContextMenu({ x, y, res, onClose, onSelect, onEdit, onStar, onPin, onTag, onReminder, onMarkReminderDone, reminder, onSession, onClassLabel, onMove, onCopy, onCopyText, onCopyImg, onShare, onDownload, onDelete, onOpenLink, onCopyCaption, onRename }) {
  const ref = useRef(null);

  useEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      if (x + rect.width > vw)  ref.current.style.left = (vw - rect.width - 8) + "px";
      if (y + rect.height > vh) ref.current.style.top  = (vh - rect.height - 8) + "px";
    }
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", close, { once: true });
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  const Ico = ({ path, path2, circle, polyline, rect, line, stroke }) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none"
      stroke={stroke||"currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {path  && <path d={path}/>}
      {path2 && <path d={path2}/>}
      {circle && <circle cx={circle[0]} cy={circle[1]} r={circle[2]}/>}
      {polyline && <polyline points={polyline}/>}
      {rect && <rect x={rect[0]} y={rect[1]} width={rect[2]} height={rect[3]} rx={rect[4]||0}/>}
      {line && <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]}/>}
    </svg>
  );

  const item = (icon, label, action, danger=false, disabled=false) => (
    <div
      className={`pc-ctx-row${danger?" pc-ctx-danger":""}${disabled?" pc-ctx-disabled":""}`}
      onMouseDown={disabled ? undefined : e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}
    >
      <span className="pc-ctx-icon">{icon}</span>
      <span className="pc-ctx-label">{label}</span>
    </div>
  );

  const sep = () => <div className="pc-ctx-sep"/>;

  return (
    <div ref={ref} className="pc-ctx-menu" style={{ left:x, top:y }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}>
      {item(<Ico polyline="9 11 12 14 22 4" path="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>, "Select", onSelect)}
      {(res.type==="text"||res.type==="link") && item(<Ico path="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" path2="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>, "Edit", onEdit)}
      {(res.fileUrl||res.fileName) && item(<Ico path="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" path2="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>, "Rename file", onRename)}
      {sep()}
      {item(<Ico path="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1" path2="M12 12v6m3-3H9"/>, "Move to topic", onMove)}
      {item(<Ico rect={[9,9,13,13,2]} path="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>, "Copy to topic", onCopy)}
      {item(<Ico path="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" line={[7,7,7.01,7]}/>, "Add tag", onTag)}
      {item(<Ico circle={[12,12,10]} polyline="12 6 12 12 16 14"/>, reminder ? "Reschedule reminder" : "Set reminder", onReminder)}
      {reminder && item(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--green)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>, "✅ Mark reminder done", onMarkReminderDone)}
      {item(<span style={{fontSize:15}}>🗓️</span>, "Label session", onSession)}
      {item(<span style={{fontSize:15}}>📚</span>, res.classLabel ? `Class: ${res.classLabel}` : "Add Class Label", onClassLabel)}
      {item(
        res.isStarred
          ? <svg viewBox="0 0 24 24" width="15" height="15" fill="#f59e0b" stroke="#f59e0b" strokeWidth="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          : <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>,
        res.isStarred ? "Unstar" : "Star", onStar
      )}
      {item(
        <svg viewBox="0 0 24 24" width="15" height="15" fill={res.isPinned?"var(--green)":"none"} stroke={res.isPinned?"var(--green)":"currentColor"} strokeWidth="2" strokeLinecap="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/></svg>,
        res.isPinned ? "Unpin" : "Pin to top", onPin
      )}
      {sep()}
      {res.type==="text" && item(<Ico rect={[9,9,13,13,2]} path="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>, "Copy text", onCopyText)}
      {res.type==="link" && item(<Ico path="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" path2="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>, "Copy link", onCopyText)}
      {res.type==="image" && item(<Ico rect={[9,9,13,13,2]} path="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>, "Copy image", onCopyImg)}
      {res.caption && item(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>, "Copy caption", onCopyCaption)}
      {item(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>, "Share", onShare)}
      {res.fileUrl && item(<Ico path="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" polyline="7 10 12 15 17 10" line={[12,15,12,3]}/>, "Download", onDownload)}
      {res.type==="link" && item(<Ico path="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" polyline="15 3 21 3 21 9" line={[10,14,21,3]}/>, "Open link", onOpenLink)}
      {sep()}
      {item(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>, "Delete", onDelete, true)}
    </div>
  );
}

// ── Multi-file preview — WhatsApp style ───────────────────────────────────────
function MultiPreview({ files, quality, onQualityChange, onRemove, onSend, onCancel }) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [caption, setCaption]       = useState("");
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const cur = files[Math.min(currentIdx, files.length - 1)];
  const isImg = cur?.type.startsWith("image/");
  const isAudio = cur?.type.startsWith("audio/");

  const urlCache = useRef({});
  const getUrl = (f, i) => {
    if (!urlCache.current[i]) urlCache.current[i] = URL.createObjectURL(f);
    return urlCache.current[i];
  };
  useEffect(() => () => {
    Object.values(urlCache.current).forEach(URL.revokeObjectURL);
    urlCache.current = {};
  }, []);

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}
        style={{ paddingBottom:"max(16px,env(safe-area-inset-bottom))", maxHeight:"92dvh", display:"flex", flexDirection:"column" }}>
        <div className="modal-handle"/>
        <div className="modal-title" style={{ marginBottom:10 }}>
          {files.length > 1 ? `Send ${files.length} files` : "Send file"}
        </div>

        {/* Main preview */}
        <div style={{ borderRadius:"var(--r)", overflow:"hidden", marginBottom:10, background:"var(--bg3)", border:"1px solid var(--border)", flexShrink:0, minHeight:100 }}>
          {isImg
            ? <img src={getUrl(cur, currentIdx)} alt="preview" style={{ width:"100%", maxHeight:220, objectFit:"contain", display:"block" }}/>
            : cur?.type.startsWith("video/")
              ? <video src={getUrl(cur, currentIdx)} controls preload="metadata"
                  style={{ width:"100%", maxHeight:220, display:"block", background:"#000" }}/>
              : isAudio
                // Fix #2: Audio preview in upload modal
                ? <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:12, padding:20 }}>
                    <div style={{ width:54, height:54, borderRadius:16, background:"var(--purple-bg)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:24 }}>🎵</div>
                    <p style={{ fontSize:13, fontWeight:600, color:"var(--text)", textAlign:"center", maxWidth:220, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{cur?.name}</p>
                    <audio src={getUrl(cur, currentIdx)} controls preload="metadata" style={{ width:"100%", maxWidth:260 }}/>
                  </div>
                : <div style={{ display:"flex", alignItems:"center", gap:12, padding:16 }}>
                    <div style={{ width:44, height:44, borderRadius:12,
                      background: cur?.type==="application/pdf" ? "var(--red-bg)" : "var(--bg3)",
                      display:"flex", alignItems:"center", justifyContent:"center", fontSize:20 }}>
                      {cur?.type==="application/pdf" ? "📕" : "📄"}
                    </div>
                    <div>
                      <p style={{ fontSize:14, fontWeight:600, color:"var(--text)" }}>{cur?.name}</p>
                      <p style={{ fontSize:12, color:"var(--text3)" }}>{cur ? (cur.size/1024/1024).toFixed(2)+" MB" : ""}</p>
                    </div>
                  </div>
          }
        </div>

        {/* Thumbnail strip */}
        {files.length > 1 && (
          <div style={{ display:"flex",gap:6,overflowX:"auto",marginBottom:10,paddingBottom:2,flexShrink:0 }}>
            {files.map((f, i) => (
              <div key={i} onClick={() => setCurrentIdx(i)}
                style={{ position:"relative",flexShrink:0,width:52,height:52,borderRadius:10,overflow:"hidden",cursor:"pointer",
                  border:`2.5px solid ${currentIdx===i?"var(--green)":"var(--border)"}`,transition:"border-color 0.15s" }}>
                {f.type.startsWith("image/")
                  ? <img src={getUrl(f,i)} alt="" style={{ width:"100%",height:"100%",objectFit:"cover" }}/>
                  : <div style={{ width:"100%",height:"100%",background:"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20 }}>
                      {f.type==="application/pdf"?"📕":f.type.startsWith("video/")?"🎬":f.type.startsWith("audio/")?"🎵":"📄"}
                    </div>
                }
                <button onClick={e => {
                  e.stopPropagation();
                  URL.revokeObjectURL(urlCache.current[i]);
                  delete urlCache.current[i];
                  onRemove(i);
                  setCurrentIdx(prev => Math.min(prev, files.length - 2));
                }} style={{ position:"absolute",top:2,right:2,width:16,height:16,borderRadius:"50%",background:"rgba(0,0,0,.65)",color:"#fff",border:"none",cursor:"pointer",fontSize:9,display:"flex",alignItems:"center",justifyContent:"center" }}>✕</button>
              </div>
            ))}
          </div>
        )}

        {/* Caption */}
        <input ref={inputRef} className="modal-input"
          placeholder="Add a caption (optional)..."
          value={caption} onChange={e => setCaption(e.target.value)}
          onKeyDown={e => { if (e.key==="Enter") { e.preventDefault(); onSend(caption); } }}
          style={{ marginBottom:10,flexShrink:0 }}
        />

        {/* HD / Compressed */}
        {files.some(f => f.type.startsWith("image/")) && (
          <div style={{ display:"flex",gap:8,marginBottom:12,flexShrink:0 }}>
            {["hd","compressed"].map(q => (
              <button key={q} onClick={() => onQualityChange(q)}
                style={{ flex:1,padding:"9px",border:`2px solid ${quality===q?"var(--green)":"var(--border)"}`,borderRadius:10,
                  background:quality===q?"var(--green-bg)":"var(--bg3)",fontSize:13,fontWeight:600,
                  color:quality===q?"var(--green)":"var(--text3)",cursor:"pointer",transition:"all 0.15s" }}>
                {q==="hd"?"🔷 HD (Original)":"⚡ Compressed"}
              </button>
            ))}
          </div>
        )}

        <div className="modal-actions" style={{ flexShrink:0 }}>
          <button className="btn-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn-create" onClick={() => onSend(caption)}>
            Send{files.length>1?` (${files.length})`:""}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Audio Player bubble ───────────────────────────────────────────────────────
// Module-level registry so only one AudioPlayerBubble plays at a time across the whole app.
let _activeAudioEl = null;
let _activeAudioStop = null;

// Fix #2/#3: Full audio player with play/pause, duration, progress
function AudioPlayerBubble({ res }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent]   = useState(0);

  const toggle = (e) => {
    e.stopPropagation();
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause(); setPlaying(false);
      if (_activeAudioEl === a) { _activeAudioEl = null; _activeAudioStop = null; }
    } else {
      // Pause whichever other AudioPlayerBubble is currently playing, if any
      if (_activeAudioEl && _activeAudioEl !== a) {
        _activeAudioEl.pause();
        if (_activeAudioStop) _activeAudioStop();
      }
      a.play(); setPlaying(true);
      _activeAudioEl = a;
      _activeAudioStop = () => setPlaying(false);
    }
  };

  const fmt = (s) => {
    if (!s || !isFinite(s)) return "0:00";
    const m = Math.floor(s/60), sec = Math.floor(s%60);
    return `${m}:${sec.toString().padStart(2,"0")}`;
  };

  const pct = duration > 0 ? (current / duration) * 100 : 0;

  return (
    <div style={{ minWidth:210, padding:"2px 0" }} onClick={e=>e.stopPropagation()}>
      <div style={{ display:"flex", alignItems:"center", gap:10 }}>
        {/* Play/Pause button */}
        <button
          onClick={toggle}
          style={{
            width:38, height:38, borderRadius:"50%", border:"none",
            background: playing ? "var(--green)" : "var(--bg3)",
            color: playing ? "#fff" : "var(--text2)",
            display:"flex", alignItems:"center", justifyContent:"center",
            cursor:"pointer", flexShrink:0, fontSize:16,
            transition:"background 0.15s",
            boxShadow: playing ? "0 3px 10px var(--green-shadow)" : "none",
          }}
        >
          {playing ? "⏸" : "▶"}
        </button>

        {/* Waveform / progress */}
        <div style={{ flex:1 }}>
          <p style={{ fontSize:12, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", marginBottom:5 }}>{res.fileName}</p>
          <div
            style={{ height:4, background:"var(--border2)", borderRadius:2, overflow:"hidden", cursor:"pointer" }}
            onClick={e => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / rect.width;
              if (audioRef.current && duration) {
                audioRef.current.currentTime = ratio * duration;
              }
            }}
          >
            <div style={{ height:"100%", width:`${pct}%`, background:"var(--green)", borderRadius:2, transition:"width 0.1s linear" }}/>
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", marginTop:3 }}>
            <span style={{ fontSize:10, color:"var(--text4)" }}>{fmt(current)}</span>
            <span style={{ fontSize:10, color:"var(--text4)" }}>{fmt(duration)}</span>
          </div>
        </div>
      </div>

      {res.caption && <p className="bubble-caption" style={{ marginTop:6 }}>{res.caption}</p>}

      <audio
        ref={audioRef}
        src={res.fileUrl}
        preload="metadata"
        onLoadedMetadata={e => setDuration(e.target.duration)}
        onTimeUpdate={e => setCurrent(e.target.currentTime)}
        onEnded={() => { setPlaying(false); setCurrent(0); if (audioRef.current) audioRef.current.currentTime = 0; }}
        style={{ display:"none" }}
      />
    </div>
  );
}


// ── Group Bubble — WhatsApp-style gallery for multi-file uploads ──────────────
// Fix #7: Groups same-groupId resources into a single gallery card
// Fix: Full swipe-to-navigate image viewer
// ── Group context menu (whole group actions) ──────────────────────────────────
function GroupContextMenu({ x, y, items, onClose, onSelectAll, onShare, onDownloadAll, onDelete, onMove, onCopyToTopic, onFavorite, isFav, onPin, isPinned, onTag, onReminder, onMarkReminderDone, reminder, onClassLabel, onCopyCaption, onSession }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      if (x + rect.width > vw)  ref.current.style.left = (vw - rect.width - 8) + "px";
      if (y + rect.height > vh) ref.current.style.top  = (vh - rect.height - 8) + "px";
    }
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", close, { once: true });
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  const item = (icon, label, action, danger = false) => (
    <div className={`pc-context-item${danger ? " danger" : ""}`}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span style={{ fontSize:14, width:18, textAlign:"center" }}>{icon}</span> {label}
    </div>
  );

  const Ico = ({ path, path2, polyline, line, circle, rect, polygon, stroke }) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none"
      stroke={stroke||"currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {path && <path d={path}/>}{path2 && <path d={path2}/>}
      {polyline && <polyline points={polyline}/>}{line && <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]}/>}
      {circle && <circle cx={circle[0]} cy={circle[1]} r={circle[2]}/>}
      {polygon && <polygon points={polygon}/>}
    </svg>
  );
  const row = (icon, label, action, danger=false) => (
    <div className={`pc-ctx-row${danger?" pc-ctx-danger":""}`}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span className="pc-ctx-icon">{icon}</span>
      <span className="pc-ctx-label">{label}</span>
    </div>
  );
  return (
    <div ref={ref} className="pc-ctx-menu" style={{ left:x, top:y }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}>
      {row(<Ico polyline="9 11 12 14 22 4" path="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>, `Select all (${items.length})`, onSelectAll)}
      <div className="pc-ctx-sep"/>
      {row(<svg viewBox="0 0 24 24" width="15" height="15" fill={isFav?"#f59e0b":"none"} stroke={isFav?"#f59e0b":"currentColor"} strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>, isFav?"Remove favorites":"Favorite all", onFavorite)}
      {row(
        <svg viewBox="0 0 24 24" width="15" height="15" fill={isPinned?"var(--green)":"none"} stroke={isPinned?"var(--green)":"currentColor"} strokeWidth="2" strokeLinecap="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/></svg>,
        isPinned ? "Unpin all" : "Pin all to top", onPin
      )}
      {row(<Ico path="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1" path2="M12 12v6m3-3H9"/>, "Move to topic", onMove)}
      {row(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>, "Copy to topic", onCopyToTopic)}
      {row(<Ico path="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" line={[7,7,7.01,7]}/>, "Add tag to all", onTag)}
      {row(<Ico circle={[12,12,10]} polyline="12 6 12 12 16 14"/>, reminder ? "Reschedule reminder" : "Set reminder", onReminder)}
      {reminder && row(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--green)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>, "✅ Mark reminder done", onMarkReminderDone)}
      {onSession && row(<span style={{fontSize:14}}>🗓️</span>, "Label session", onSession)}
      {row(<span style={{fontSize:14}}>📚</span>, "Add Class Label", onClassLabel)}
      {row(<Ico circle={[18,5,3]} circle2={[6,12,3]} circle3={[18,19,3]}/>, "Share all", onShare)}
      {row(<Ico path="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" polyline="7 10 12 15 17 10" line={[12,15,12,3]}/>, "Download all", onDownloadAll)}
      {onCopyCaption && row(<Ico path="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>, "Copy caption", onCopyCaption)}
      <div className="pc-ctx-sep"/>
      {row(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>, `Delete group (${items.length})`, onDelete, true)}
    </div>
  );
}

// ── Single-file context menu (inside a group) ─────────────────────────────────
function FileContextMenu({ x, y, file, onClose, onOpen, onDownload, onShare, onCopy, onCopyLink, onScan, onRename, onMove, onCopyToTopic, onFavorite, onPin, onTag, onReminder, onMarkReminderDone, reminder, onSession, onClassLabel, onDelete, isFav }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      if (x + rect.width > vw)  ref.current.style.left = (vw - rect.width - 8) + "px";
      if (y + rect.height > vh) ref.current.style.top  = (vh - rect.height - 8) + "px";
    }
    const close = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    document.addEventListener("mousedown", close, { once: true });
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);

  const item = (icon, label, action, danger = false) => (
    <div className={`pc-context-item${danger ? " danger" : ""}`}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span style={{ fontSize:14, width:18, textAlign:"center" }}>{icon}</span> {label}
    </div>
  );

  const Ico2 = ({ path, path2, polyline, line }) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      {path && <path d={path}/>}{path2 && <path d={path2}/>}
      {polyline && <polyline points={polyline}/>}{line && <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]}/>}
    </svg>
  );
  const row2 = (icon, label, action, danger=false) => (
    <div className={`pc-ctx-row${danger?" pc-ctx-danger":""}`}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation(); action(); onClose(); }}>
      <span className="pc-ctx-icon">{icon}</span>
      <span className="pc-ctx-label">{label}</span>
    </div>
  );
  return (
    <div ref={ref} className="pc-ctx-menu" style={{ left:x, top:y }} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}>
      {row2(<Ico2 path="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>, "Open", onOpen)}
      {row2(<Ico2 path="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" polyline="7 10 12 15 17 10" line={[12,15,12,3]}/>, "Download", onDownload)}
      {row2(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>, "Share", onShare)}
      <div className="pc-ctx-sep"/>
      {row2(<svg viewBox="0 0 24 24" width="15" height="15" fill={isFav?"#f59e0b":"none"} stroke={isFav?"#f59e0b":"currentColor"} strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>, isFav?"Remove favorite":"Favorite", onFavorite)}
      {row2(<Ico2 path="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1" path2="M12 12v6m3-3H9"/>, "Move to topic", onMove)}
      {row2(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>, "Copy to topic", onCopyToTopic)}
      {row2(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>, "Add tag", onTag)}
      {row2(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>, reminder ? "Reschedule reminder" : "Set reminder", onReminder)}
      {reminder && row2(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--green)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>, "✅ Mark reminder done", onMarkReminderDone)}
      {row2(<span style={{fontSize:15}}>🗓️</span>, "Label session", onSession)}
      {row2(<span style={{fontSize:15}}>📚</span>, file.classLabel ? `Class: ${file.classLabel}` : "Add Class Label", onClassLabel)}
      {row2(<Ico2 path="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" path2="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>, "Rename", onRename)}
      {row2(
        <svg viewBox="0 0 24 24" width="15" height="15" fill={file.isPinned?"var(--green)":"none"} stroke={file.isPinned?"var(--green)":"currentColor"} strokeWidth="2" strokeLinecap="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/></svg>,
        file.isPinned ? "Unpin" : "Pin to top", onPin
      )}
      <div className="pc-ctx-sep"/>
      {file.type==="image" && row2(<Ico2 path="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" path2="M9 9h13v13H9z"/>, "Copy image", onCopy)}
      {row2(<Ico2 path="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" path2="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>, file.type==="image" ? "Copy image link" : "Copy link", onCopyLink)}
      {file.type==="image" && row2(<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="12" y1="7" x2="12" y2="17"/></svg>, "Scan & select text", onScan)}
      <div className="pc-ctx-sep"/>
      {item("🗑️", "Delete", onDelete, true)}
    </div>
  );
}

// ── Group action bottom sheet (mobile long-press on group) ────────────────────
function GroupActionSheet({ items, onClose, onSelectAll, onShare, onDownloadAll, onDelete, onMove, onCopyToTopic, onFavorite, isFav, onPin, isPinned, onTag, onReminder, onMarkReminderDone, reminder, onClassLabel, onCopyCaption, onSession }) {
  const Row = ({ icon, label, onClick, danger }) => (
    <div className={`as-row${danger?" as-row-danger":""}`} onClick={() => { onClick(); onClose(); }}>
      <span className="as-icon">{icon}</span>
      <span className="as-label">{label}</span>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
    </div>
  );
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet as-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="as-header">
          <div className="as-header-icon" style={{background:"var(--bg3)"}}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="var(--text2)" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
          </div>
          <div>
            <p className="as-header-title">{items.length} files</p>
            <p className="as-header-sub">Group · choose an action</p>
          </div>
        </div>
        <div className="as-list">
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>} label="Select all files" onClick={onSelectAll}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill={isFav?"#f59e0b":"none"} stroke={isFav?"#f59e0b":"currentColor"} strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>} label={isFav?"Remove favorites":"Add to favorites"} onClick={onFavorite}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill={isPinned?"var(--green)":"none"} stroke={isPinned?"var(--green)":"currentColor"} strokeWidth="2" strokeLinecap="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/></svg>} label={isPinned?"Unpin all":"Pin all to top"} onClick={onPin}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1"/><path d="M12 12v6m3-3H9"/></svg>} label="Move to topic" onClick={onMove}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>} label="Copy to topic" onClick={onCopyToTopic}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>} label="Add tag to all" onClick={onTag}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>} label={reminder ? "Reschedule reminder" : "Set reminder"} onClick={onReminder}/>
          {reminder && <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="var(--green)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>} label="✅ Mark reminder done" onClick={onMarkReminderDone}/>}
          {onSession && <Row icon={<span style={{fontSize:15}}>🗓️</span>} label="Label session" onClick={onSession}/>}
          <Row icon={<span style={{fontSize:15}}>📚</span>} label="Add Class Label" onClick={onClassLabel}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>} label="Share all" onClick={onShare}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>} label="Download all" onClick={onDownloadAll}/>
          {onCopyCaption && (
            <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>} label="Copy caption" onClick={onCopyCaption}/>
          )}
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>} label="Delete group" onClick={onDelete} danger/>
        </div>
        <button className="as-cancel" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

// ── Single-file action sheet (mobile long-press on one file inside group) ─────
function FileActionSheet({ file, onClose, onOpen, onDownload, onShare, onCopy, onCopyLink, onScan, onRename, onMove, onCopyToTopic, onFavorite, onPin, onTag, onReminder, onMarkReminderDone, reminder, onSession, onClassLabel, onDelete, isFav }) {
  const [renaming, setRenaming] = useState(false);
  const [newName,  setNewName]  = useState(file.fileName || "");

  const TypeIcon = () => {
    const map = { image:["var(--green-bg)","#22c55e"], pdf:["var(--red-bg)","#ef4444"], audio:["var(--purple-bg)","#a855f7"], video:["#1e293b","#60a5fa"] };
    const [bg, stroke] = map[file.type] || ["var(--bg3)","var(--text2)"];
    const paths = {
      image: <><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></>,
      pdf:   <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
      audio: <><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></>,
      video: <><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></>,
    };
    return (
      <div style={{width:46,height:46,borderRadius:14,background:bg,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round">
          {paths[file.type] || <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>}
        </svg>
      </div>
    );
  };

  const Row = ({ icon, label, onClick, danger, disabled }) => (
    <div className={`as-row${danger?" as-row-danger":""}${disabled?" as-row-disabled":""}`}
      onClick={disabled ? undefined : () => { onClick(); onClose(); }}>
      <span className="as-icon">{icon}</span>
      <span className="as-label">{label}</span>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
    </div>
  );

  if (renaming) return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="modal-title">Rename File</div>
        <input className="modal-input" value={newName} onChange={e => setNewName(e.target.value)}
          onKeyDown={e => { if (e.key==="Enter") { onRename(newName); onClose(); } }} autoFocus/>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={() => setRenaming(false)}>Back</button>
          <button className="btn-create" disabled={!newName.trim()} onClick={() => { onRename(newName); onClose(); }}>Save</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet as-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle"/>
        <div className="as-header">
          <TypeIcon/>
          <div style={{flex:1,minWidth:0}}>
            <p className="as-header-title" style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{file.fileName}</p>
            <p className="as-header-sub">{file.fileSize ? (file.fileSize/1024/1024).toFixed(1)+" MB · " : ""}{file.type}</p>
          </div>
        </div>
        <div className="as-list">
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>} label="Open" onClick={onOpen}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>} label="Download" onClick={onDownload}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>} label="Share" onClick={onShare}/>
          {file.type==="image" && (
            <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>}
              label="Copy image" onClick={onCopy}/>
          )}
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>}
            label={file.type==="image"?"Copy image link":"Copy link"} onClick={onCopyLink}/>
          {file.type==="image" && (
            <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="12" y1="7" x2="12" y2="17"/></svg>}
              label="Scan & select text" onClick={onScan}/>
          )}
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill={isFav?"#f59e0b":"none"} stroke={isFav?"#f59e0b":"currentColor"} strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>} label={isFav?"Remove favorite":"Add to favorites"} onClick={onFavorite}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill={file.isPinned?"var(--green)":"none"} stroke={file.isPinned?"var(--green)":"currentColor"} strokeWidth="2" strokeLinecap="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/></svg>} label={file.isPinned?"Unpin":"Pin to top"} onClick={onPin}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1"/><path d="M12 12v6m3-3H9"/></svg>} label="Move to topic" onClick={onMove}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>} label="Copy to topic" onClick={onCopyToTopic}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>} label="Add tag" onClick={onTag}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>} label={reminder ? "Reschedule reminder" : "Set reminder"} onClick={onReminder}/>
          {reminder && <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="var(--green)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>} label="✅ Mark reminder done" onClick={onMarkReminderDone}/>}
          <Row icon={<span style={{fontSize:15}}>🗓️</span>} label="Label session" onClick={onSession}/>
          <Row icon={<span style={{fontSize:15}}>📚</span>} label={file.classLabel ? `Class: ${file.classLabel}` : "Add Class Label"} onClick={onClassLabel}/>
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>} label="Rename" onClick={() => { setRenaming(true); }} />
          <Row icon={<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>} label="Delete" onClick={onDelete} danger/>
        </div>
        <button className="as-cancel" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

// ── GroupBubble — WhatsApp-style gallery for multi-file uploads ───────────────
function GroupBubble({ items, topicId, uid, topicName, topicEmoji, topicBg, onDelete, selectedIds, onSelect, selectionMode, allImagesFlat = [], allSessions = [], allClassLabels = [], topicReminders = [] }) {
  const [previewIdx, setPreviewIdx] = useState(null);
  const [groupMenu, setGroupMenu]   = useState(null);   // { x, y } | "sheet"
  const [fileMenu,  setFileMenu]    = useState(null);   // { file, x, y } | { file, sheet:true }
  const [moveModal, setMoveModal]   = useState(null);   // file | "group"
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [sessionModal, setSessionModal] = useState(false);
  // ── Per-file modals (parity with the single-resource action sheet) ──────────
  const [copyModal, setCopyModal]               = useState(null); // file → copy to topic
  const [fileTagModal, setFileTagModal]         = useState(null); // file
  const [fileReminderModal, setFileReminderModal] = useState(null); // file
  const [fileSessionModal, setFileSessionModal] = useState(null); // file (per-file, distinct from whole-group sessionModal above)
  const [fileClassLabelModal, setFileClassLabelModal] = useState(null); // file
  const [scanUrl, setScanUrl]                   = useState(null); // image url for OCR scan
  // ── Whole-group bulk modals ──────────────────────────────────────────────────
  const [bulkCopyOpen, setBulkCopyOpen]         = useState(false); // copy all files to topic
  const [groupTagModal, setGroupTagModal]       = useState(false); // add tag to all
  const [groupReminderModal, setGroupReminderModal] = useState(false); // reminder for all
  const [groupClassLabelModal, setGroupClassLabelModal] = useState(false); // class label for all

  const groupId = items[0]?.groupId;
  const groupReminder = topicReminders.find(r => r.resourceId === groupId) || null; // whole-group reminder, if any
  const markGroupReminderDone = async () => {
    if (!groupReminder) return;
    await markReminderDone(uid, groupReminder.id);
    showToast("✅ Reminder marked done");
  };

  const applyGroupSession = async (label, date) => {
    await Promise.all(items.map(it =>
      updateDoc(doc(db,"users",uid,"topics",topicId,"resources",it.id), { sessionLabel: label, sessionDate: date })
    ));
    showToast(`🗓️ Labeled ${items.length} item${items.length>1?"s":""} "${label}"`);
  };

  const allSelected = items.every(r => selectedIds.has(r.id));
  const someSelected = items.some(r => selectedIds.has(r.id));
  const firstTs = items[0]?.createdAt;

  const fmt = ts => ts ? ts.toDate().toLocaleTimeString("en", { hour:"2-digit", minute:"2-digit" }) : "";

const images = items.filter(r => r.type === "image");
const others = items.filter(r => r.type !== "image");
const viewerImages = allImagesFlat.length > 0 ? allImagesFlat : images;
  const caption = items.find(r => r.caption)?.caption || "";

  // ── Swipe + Pinch-to-zoom state ─────────────────────────────────────────
  const swipeStartX    = useRef(null);
  const swipeStartY    = useRef(null);
  const pinchStartDist = useRef(null);
  const pinchStartScale = useRef(1);
  const [swipeDelta, setSwipeDelta] = useState(0);
  const [swiping,    setSwiping]    = useState(false);
  const [zoom,       setZoom]       = useState(1);
  const [zoomOrigin, setZoomOrigin] = useState({ x:50, y:50 });

  const openPreview  = (idx) => { setPreviewIdx(idx); setSwipeDelta(0); setZoom(1); };
  const closePreview = () => { setPreviewIdx(null); setSwipeDelta(0); setSwiping(false); setZoom(1); };

  const goPrev = (e) => {
    if (zoom > 1) return;
    e?.stopPropagation();
    setPreviewIdx(i => (i - 1 + viewerImages.length) % viewerImages.length);
    setSwipeDelta(0); setZoom(1);
  };
  const goNext = (e) => {
    if (zoom > 1) return;
    e?.stopPropagation();
    setPreviewIdx(i => (i + 1) % viewerImages.length);
    setSwipeDelta(0); setZoom(1);
  };

  const onPreviewTouchStart = (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDist.current  = Math.hypot(dx, dy);
      pinchStartScale.current = zoom;
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      setZoomOrigin({ x:(mx/window.innerWidth)*100, y:(my/window.innerHeight)*100 });
      swipeStartX.current = null;
    } else {
      swipeStartX.current = e.touches[0].clientX;
      swipeStartY.current = e.touches[0].clientY;
      setSwiping(false); setSwipeDelta(0);
    }
  };
  const onPreviewTouchMove = (e) => {
    e.preventDefault();
    if (e.touches.length === 2 && pinchStartDist.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = Math.min(Math.max(pinchStartScale.current * (dist / pinchStartDist.current), 1), 5);
      setZoom(next);
    } else if (e.touches.length === 1 && swipeStartX.current !== null && zoom <= 1) {
      const dx = e.touches[0].clientX - swipeStartX.current;
      setSwiping(true);
      setSwipeDelta(dx);
    }
  };
  const onPreviewTouchEnd = (e) => {
    pinchStartDist.current = null;
    if (e.touches.length === 0) {
      if (zoom < 1.05) {
        if (Math.abs(swipeDelta) > 60) swipeDelta < 0 ? goNext() : goPrev();
      } else {
        if (Math.abs(swipeDelta) < 5) setZoom(1);
      }
      setSwipeDelta(0); setSwiping(false); swipeStartX.current = null;
    }
  };
  const lastTap = useRef(0);
  const onPreviewDoubleTap = (e) => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastTap.current < 300) {
      setZoom(prev => prev > 1 ? 1 : 2.5);
      const rect = e.currentTarget.getBoundingClientRect();
      setZoomOrigin({ x:((e.clientX-rect.left)/rect.width)*100, y:((e.clientY-rect.top)/rect.height)*100 });
    }
    lastTap.current = now;
  };
  useEffect(() => {
    if (previewIdx === null) return;
    const h = (e) => {
      if (e.key === "ArrowLeft")  goPrev();
      if (e.key === "ArrowRight") goNext();
      if (e.key === "Escape")     closePreview();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [previewIdx, zoom, viewerImages.length]);
  const onPreviewWheel = (e) => {
    e.preventDefault();
    setZoom(prev => Math.min(Math.max(prev - e.deltaY*0.004, 1), 5));
  };

  // ── Long-press timer for the whole group bubble ──────────────────────────
  const pressTimer = useRef(null);
  const pressDidLong = useRef(false);
  const startGroupPress = (e) => {
    if (e.touches.length > 1) return;
    pressDidLong.current = false;
    pressTimer.current = setTimeout(() => {
      pressDidLong.current = true;
      try { navigator.vibrate?.(50); } catch {}
      if (selectionMode) { items.forEach(r => onSelect(r.id)); }
      else               { setGroupMenu("sheet"); }
    }, 500);
  };
  const endGroupPress = () => clearTimeout(pressTimer.current);

  // ── Per-file long press ──────────────────────────────────────────────────
  const fileTimers = useRef({});
  const startFilePress = (file) => (e) => {
    if (e.touches.length > 1) return;
    fileTimers.current[file.id] = setTimeout(() => {
      try { navigator.vibrate?.(50); } catch {}
      setFileMenu({ file, sheet: true });
    }, 500);
  };
  const endFilePress = (file) => () => clearTimeout(fileTimers.current[file.id]);

  // ── Helpers ──────────────────────────────────────────────────────────────
  const openFile = (file) => {
    if (file.type === "image") {
      const idx = images.findIndex(i => i.id === file.id);
      if (idx >= 0) openPreview(idx);
    } else {
      window.open(file.fileUrl, "_blank");
    }
  };

  const dlFile = async (file) => {
    showToast("⬇️ Downloading…");
    try { await downloadFile(file.fileUrl, file.fileName || "file"); }
    catch { window.open(file.fileUrl, "_blank"); }
  };

  const shareFile = async (file) => {
    const d = { url: file.fileUrl, title: file.fileName || "File" };
    if (navigator.share) { try { await navigator.share(d); } catch {} }
    else { navigator.clipboard.writeText(file.fileUrl); showToast("🔗 Link copied!"); }
  };

  const shareGroup = async () => {
    const urls = items.map(r => r.fileUrl).filter(Boolean).join("\n");
    if (navigator.share) { try { await navigator.share({ text: urls }); } catch {} }
    else { navigator.clipboard.writeText(urls); showToast("🔗 Links copied!"); }
  };

  const downloadAll = () => {
    items.forEach((r, i) => {
      setTimeout(() => { downloadFile(r.fileUrl, r.fileName || "file").catch(() => window.open(r.fileUrl,"_blank")); }, i * 400);
    });
    showToast(`📥 Opening ${items.length} files…`);
  };

  const renameFile = async (file, newName) => {
    if (!newName.trim() || newName === file.fileName) return;
    try {
      await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",file.id), { fileName: newName.trim() });
      showToast("✅ Renamed");
    } catch { showToast("❌ Rename failed"); }
  };

  const favoriteFile = async (file) => {
    await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",file.id), { isStarred: !file.isStarred });
    showToast(file.isStarred ? "Star removed" : "⭐ Starred!");
  };

  const pinFile = async (file) => {
    await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",file.id), { isPinned: !file.isPinned });
    showToast(file.isPinned ? "Unpinned" : "📌 Pinned!");
  };

  const favoriteGroup = async () => {
    const allStarred = items.every(r => r.isStarred);
    await Promise.all(items.map(r =>
      updateDoc(doc(db,"users",uid,"topics",topicId,"resources",r.id), { isStarred: !allStarred })
    ));
    showToast(allStarred ? "Stars removed" : "⭐ All starred!");
  };

  const allPinned = items.every(r => r.isPinned);
  const pinGroup = async () => {
    await Promise.all(items.map(r =>
      updateDoc(doc(db,"users",uid,"topics",topicId,"resources",r.id), { isPinned: !allPinned })
    ));
    showToast(allPinned ? "Unpinned all" : "📌 All pinned!");
  };

  const deleteFile = (file) => { onDelete([file.id]); };

  const deleteGroup = () => { onDelete(items.map(r => r.id)); };

  const copyCaption = () => {
    if (caption) { navigator.clipboard.writeText(caption); showToast("📋 Caption copied!"); }
  };

  const allStarred = items.every(r => r.isStarred);

  // ── Image grid ───────────────────────────────────────────────────────────
  const imgStyle = (extra={}) => ({
    width:"100%", height:"100%", objectFit:"cover", display:"block", cursor:"zoom-in", borderRadius:0, ...extra,
  });

  const renderImageGrid = () => {
    const n = images.length;
    if (n === 0) return null;

    const imgCell = (img, i, style={}) => (
      <img key={i} src={img.fileUrl} alt="" loading="lazy"
        style={{ ...imgStyle(), ...style }}
        onClick={e => { e.stopPropagation(); if (!selectionMode) { const gi = viewerImages.findIndex(x => x.id === img.id); openPreview(gi >= 0 ? gi : i); } }}
        onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setFileMenu({ file:img, x:e.clientX, y:e.clientY }); }}
        onTouchStart={startFilePress(img)}
        onTouchEnd={endFilePress(img)}
        onTouchCancel={endFilePress(img)}
      />
    );

    if (n === 1) return (
      <div style={{ maxWidth:240 }}>
        {imgCell(images[0], 0, { borderRadius:12, maxHeight:220, width:"100%", objectFit:"cover" })}
      </div>
    );

    if (n === 2) return (
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:2, borderRadius:12, overflow:"hidden", maxWidth:260 }}>
        {images.map((img, i) => (
          <div key={i} style={{ height:140, overflow:"hidden" }}>{imgCell(img, i)}</div>
        ))}
      </div>
    );

    if (n === 3) return (
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gridTemplateRows:"140px 140px", gap:2, borderRadius:12, overflow:"hidden", maxWidth:260 }}>
        <div style={{ gridRow:"1 / 3", overflow:"hidden" }}>{imgCell(images[0], 0, { height:"100%" })}</div>
        {images.slice(1).map((img, i) => (
          <div key={i} style={{ overflow:"hidden" }}>{imgCell(img, i+1)}</div>
        ))}
      </div>
    );

    const shown = images.slice(0, 4);
    const extra = images.length - 4;
    return (
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:2, borderRadius:12, overflow:"hidden", maxWidth:260 }}>
        {shown.map((img, i) => (
          <div key={i} style={{ height:120, overflow:"hidden", position:"relative" }}>
            {imgCell(img, i)}
            {i === 3 && extra > 0 && (
              <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.55)",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:22, fontWeight:800, color:"#fff", cursor:"pointer",
                pointerEvents:"none" }}>
                +{extra}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <>
      <div
        className={`bubble${allSelected ? " bubble-selected" : ""}`}
        style={{
          padding: images.length > 0 ? "4px" : "10px 12px",
          borderRadius:18, borderBottomRightRadius:4,
          maxWidth:"84%", alignSelf:"flex-end", position:"relative",
          cursor:"pointer",
        }}
        onTouchStart={startGroupPress}
        onTouchEnd={endGroupPress}
        onTouchCancel={endGroupPress}
        onContextMenu={e => {
          e.preventDefault(); e.stopPropagation();
          if (selectionMode) { items.forEach(r => onSelect(r.id)); return; }
          const isPC = window.innerWidth >= 768;
          if (isPC) setGroupMenu({ x:e.clientX, y:e.clientY });
          else      setGroupMenu("sheet");
        }}
        onClick={() => { if (selectionMode && !pressDidLong.current) items.forEach(r => onSelect(r.id)); }}
      >
        {someSelected && (
          <div style={{ position:"absolute", top:6, right:6, zIndex:2,
            width:20, height:20, borderRadius:"50%",
            background:allSelected?"var(--green)":"var(--border2)",
            border:"2px solid #fff", display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:11, color:"#fff", fontWeight:700 }}>
            {allSelected ? "✓" : ""}
          </div>
        )}

        {renderImageGrid()}

        {others.length > 0 && (
          <div style={{ padding:images.length>0?"8px 6px 4px":"0", display:"flex", flexDirection:"column", gap:6 }}>
            {others.map((r, i) => (
              <div key={i}
                style={{ display:"flex", alignItems:"center", gap:10, cursor:"pointer",
                  padding:"6px 4px", borderRadius:10, transition:"background 0.12s" }}
                onClick={e => { e.stopPropagation(); if (!selectionMode) openFile(r); }}
                onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setFileMenu({ file:r, x:e.clientX, y:e.clientY }); }}
                onTouchStart={startFilePress(r)}
                onTouchEnd={endFilePress(r)}
                onTouchCancel={endFilePress(r)}
                onMouseEnter={e => e.currentTarget.style.background="var(--bg3)"}
                onMouseLeave={e => e.currentTarget.style.background="transparent"}
              >
                <div style={{ width:36, height:36, borderRadius:10, flexShrink:0,
                  background:r.type==="pdf"?"var(--red-bg)":r.type==="audio"?"var(--purple-bg)":r.type==="video"?"rgba(59,130,246,0.1)":"var(--bg3)",
                  display:"flex", alignItems:"center", justifyContent:"center", fontSize:17 }}>
                  {r.type==="pdf"?"📕":r.type==="audio"?"🎵":r.type==="video"?"🎬":"📄"}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <p style={{ fontSize:12, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{r.fileName}</p>
                  <p style={{ fontSize:10, color:"var(--text3)" }}>{r.fileSize?(r.fileSize/1024/1024).toFixed(1)+" MB":""}</p>
                </div>
                <button
                  style={{ background:"none", border:"none", padding:"4px 6px", cursor:"pointer", color:"var(--text3)", fontSize:13, borderRadius:6, flexShrink:0 }}
                  onClick={e => { e.stopPropagation(); setFileMenu({ file:r, x:e.clientX, y:e.clientY }); }}
                  onTouchStart={e => e.stopPropagation()}
                >⋯</button>
              </div>
            ))}
          </div>
        )}

        <div style={{ padding:images.length>0?"6px 8px 4px":"4px 0 0" }}>
          {caption && <p style={{ fontSize:13, color:"var(--text2)", marginBottom:4, lineHeight:1.4 }}>{caption}</p>}
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            <span style={{ fontSize:10, color:"var(--text4)", fontWeight:600 }}>📎 {items.length} files</span>
            <span className="bubble-time" style={{ margin:0 }}>{fmt(firstTs)}</span>
          </div>
        </div>
      </div>

      {/* ── Full-screen image viewer ── */}
      {previewIdx !== null && images.length > 0 && (
        <GroupImageViewer
          viewerImages={viewerImages}
          previewIdx={previewIdx}
          zoom={zoom} zoomOrigin={zoomOrigin}
          swiping={swiping} swipeDelta={swipeDelta}
          onClose={closePreview}
          goPrev={goPrev} goNext={goNext}
          setPreviewIdx={setPreviewIdx} setZoom={setZoom}
          onTouchStart={onPreviewTouchStart}
          onTouchMove={onPreviewTouchMove}
          onTouchEnd={onPreviewTouchEnd}
          onWheel={onPreviewWheel}
          onDoubleTap={onPreviewDoubleTap}
          onShare={shareFile}
          onDownload={async (file) => { showToast("⬇️ Downloading…"); try { await downloadFile(file.fileUrl, file.fileName||"file"); } catch { window.open(file.fileUrl,"_blank"); } }}
          onDelete={deleteFile}
          onSelectFile={img => { closePreview(); items.forEach(r => r.id===img.id && onSelect(r.id)); }}
          onCopy={copyImageToClipboard}
        />
      )}

      {/* ── Group context menu (PC right-click) ── */}
      {groupMenu && groupMenu !== "sheet" && (
        <GroupContextMenu
          x={groupMenu.x} y={groupMenu.y} items={items}
          isFav={allStarred}
          isPinned={allPinned}
          reminder={groupReminder}
          onClose={() => setGroupMenu(null)}
          onSelectAll={() => items.forEach(r => onSelect(r.id))}
          onFavorite={favoriteGroup}
          onPin={pinGroup}
          onMove={() => setBulkMoveOpen(true)}
          onCopyToTopic={() => setBulkCopyOpen(true)}
          onTag={() => setGroupTagModal(true)}
          onReminder={() => setGroupReminderModal(true)}
          onMarkReminderDone={markGroupReminderDone}
          onClassLabel={() => setGroupClassLabelModal(true)}
          onSession={() => { setGroupMenu(null); setSessionModal(true); }}
          onShare={shareGroup}
          onDownloadAll={downloadAll}
          onDelete={deleteGroup}
          onCopyCaption={caption ? copyCaption : undefined}
        />
      )}

      {/* ── Group action sheet (mobile long-press) ── */}
      {groupMenu === "sheet" && (
        <GroupActionSheet
          items={items}
          isFav={allStarred}
          isPinned={allPinned}
          reminder={groupReminder}
          onClose={() => setGroupMenu(null)}
          onSelectAll={() => items.forEach(r => onSelect(r.id))}
          onFavorite={favoriteGroup}
          onPin={pinGroup}
          onMove={() => { setGroupMenu(null); setBulkMoveOpen(true); }}
          onCopyToTopic={() => { setGroupMenu(null); setBulkCopyOpen(true); }}
          onTag={() => { setGroupMenu(null); setGroupTagModal(true); }}
          onReminder={() => { setGroupMenu(null); setGroupReminderModal(true); }}
          onMarkReminderDone={() => { setGroupMenu(null); markGroupReminderDone(); }}
          onClassLabel={() => { setGroupMenu(null); setGroupClassLabelModal(true); }}
          onSession={() => { setGroupMenu(null); setSessionModal(true); }}
          onShare={shareGroup}
          onDownloadAll={downloadAll}
          onDelete={deleteGroup}
          onCopyCaption={caption ? copyCaption : undefined}
        />
      )}

      {sessionModal && (
        <SessionLabelModal
          existingSessions={allSessions}
          currentLabel={items[0]?.sessionLabel || ""}
          currentDate={items[0]?.sessionDate || ""}
          onSave={applyGroupSession}
          onRemove={async () => { await applyGroupSession(null, null); }}
          onClose={()=>setSessionModal(false)}
        />
      )}

      {/* ── Single-file context menu (PC right-click) ── */}
      {fileMenu && !fileMenu.sheet && (
        <FileContextMenu
          x={fileMenu.x} y={fileMenu.y} file={fileMenu.file}
          isFav={fileMenu.file.isStarred}
          reminder={topicReminders.find(r => r.resourceId === fileMenu.file.id) || null}
          onClose={() => setFileMenu(null)}
          onOpen={() => openFile(fileMenu.file)}
          onDownload={() => dlFile(fileMenu.file)}
          onShare={() => shareFile(fileMenu.file)}
          onCopy={async () => {
            const ok = await copyImageToClipboard(fileMenu.file.fileUrl);
            showToast(ok ? "✅ Image copied!" : "🔗 URL copied");
          }}
          onCopyLink={() => { navigator.clipboard.writeText(fileMenu.file.fileUrl || ""); showToast("🔗 Link copied!"); }}
          onScan={() => { setScanUrl(fileMenu.file.fileUrl); setFileMenu(null); }}
          onRename={name => renameFile(fileMenu.file, name)}
          onMove={() => { setMoveModal(fileMenu.file); setFileMenu(null); }}
          onCopyToTopic={() => { setCopyModal(fileMenu.file); setFileMenu(null); }}
          onFavorite={() => favoriteFile(fileMenu.file)}
          onPin={() => pinFile(fileMenu.file)}
          onTag={() => { setFileTagModal(fileMenu.file); setFileMenu(null); }}
          onReminder={() => { setFileReminderModal(fileMenu.file); setFileMenu(null); }}
          onMarkReminderDone={async () => {
            const r = topicReminders.find(rm => rm.resourceId === fileMenu.file.id);
            if (r) { await markReminderDone(uid, r.id); showToast("✅ Reminder marked done"); }
            setFileMenu(null);
          }}
          onSession={() => { setFileSessionModal(fileMenu.file); setFileMenu(null); }}
          onClassLabel={() => { setFileClassLabelModal(fileMenu.file); setFileMenu(null); }}
          onDelete={() => deleteFile(fileMenu.file)}
        />
      )}

      {/* ── Single-file action sheet (mobile long-press) ── */}
      {fileMenu?.sheet && (
        <FileActionSheet
          file={fileMenu.file}
          isFav={fileMenu.file.isStarred}
          reminder={topicReminders.find(r => r.resourceId === fileMenu.file.id) || null}
          onClose={() => setFileMenu(null)}
          onOpen={() => openFile(fileMenu.file)}
          onDownload={() => dlFile(fileMenu.file)}
          onShare={() => shareFile(fileMenu.file)}
          onCopy={async () => {
            const ok = await copyImageToClipboard(fileMenu.file.fileUrl);
            showToast(ok ? "✅ Image copied!" : "🔗 URL copied");
          }}
          onCopyLink={() => { navigator.clipboard.writeText(fileMenu.file.fileUrl || ""); showToast("🔗 Link copied!"); }}
          onScan={() => { setScanUrl(fileMenu.file.fileUrl); setFileMenu(null); }}
          onRename={name => renameFile(fileMenu.file, name)}
          onMove={() => { setMoveModal(fileMenu.file); }}
          onCopyToTopic={() => { setCopyModal(fileMenu.file); }}
          onFavorite={() => favoriteFile(fileMenu.file)}
          onPin={() => pinFile(fileMenu.file)}
          onTag={() => setFileTagModal(fileMenu.file)}
          onReminder={() => setFileReminderModal(fileMenu.file)}
          onMarkReminderDone={async () => {
            const r = topicReminders.find(rm => rm.resourceId === fileMenu.file.id);
            if (r) { await markReminderDone(uid, r.id); showToast("✅ Reminder marked done"); }
          }}
          onSession={() => setFileSessionModal(fileMenu.file)}
          onClassLabel={() => setFileClassLabelModal(fileMenu.file)}
          onDelete={() => deleteFile(fileMenu.file)}
        />
      )}

      {/* ── Move single file to topic ── */}
      {moveModal && moveModal !== "group" && (
        <MoveOrCopyModal mode="move" res={moveModal} uid={uid} currentTopicId={topicId}
          onClose={() => setMoveModal(null)}/>
      )}

      {/* ── Copy single file to topic ── */}
      {copyModal && (
        <MoveOrCopyModal mode="copy" res={copyModal} uid={uid} currentTopicId={topicId}
          onClose={() => setCopyModal(null)}/>
      )}

      {/* ── Per-file: add tag ── */}
      {fileTagModal && (
        <TagModal
          existingTags={fileTagModal.tags||[]}
          onAdd={tag => {
            updateDoc(doc(db,"users",uid,"topics",topicId,"resources",fileTagModal.id), { tags:[...(fileTagModal.tags||[]).filter(x=>x!==tag),tag] });
            showToast("🏷️ Tag added");
          }}
          onClose={()=>setFileTagModal(null)}
        />
      )}

      {/* ── Per-file: label session ── */}
      {fileSessionModal && (
        <SessionLabelModal
          existingSessions={allSessions}
          currentLabel={fileSessionModal.sessionLabel || ""}
          currentDate={fileSessionModal.sessionDate || ""}
          onSave={async (label, date) => {
            await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",fileSessionModal.id), { sessionLabel: label, sessionDate: date });
            showToast(`🗓️ Labeled "${label}"`);
          }}
          onRemove={async () => {
            await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",fileSessionModal.id), { sessionLabel: null, sessionDate: null });
            showToast("Label removed");
          }}
          onClose={()=>setFileSessionModal(null)}
        />
      )}

      {/* ── Per-file: class label ── */}
      {fileClassLabelModal && (
        <ClassLabelModal
          existingLabels={allClassLabels}
          currentLabel={fileClassLabelModal.classLabel || ""}
          onSave={async (label) => {
            await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",fileClassLabelModal.id), { classLabel: label });
            showToast(`📚 Class: "${label}"`);
          }}
          onRemove={async () => {
            await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",fileClassLabelModal.id), { classLabel: null });
            showToast("Class label removed");
          }}
          onClose={()=>setFileClassLabelModal(null)}
        />
      )}

      {/* ── Per-file: set reminder ── */}
      {fileReminderModal && (() => {
        const existingFileReminder = topicReminders.find(r => r.resourceId === fileReminderModal.id) || null;
        return (
          <ReminderPickerModal
            title={existingFileReminder ? "⏰ Reschedule Reminder" : undefined}
            defaultText={existingFileReminder?.text || `Review: ${fileReminderModal.fileName||fileReminderModal.caption||"this file"}`}
            defaultDueAt={existingFileReminder?.dueAt}
            onSave={async (text, dueAt) => {
              if (existingFileReminder) {
                await rescheduleReminder(uid, existingFileReminder, { text, dueAt });
                showToast("⏰ Reminder rescheduled!");
              } else {
                await createReminder(uid, {
                  text, dueAt,
                  topicId, topicName: decodeURIComponent(topicName||"Topic"),
                  topicEmoji: decodeURIComponent(topicEmoji||"📚"), topicBg: decodeURIComponent(topicBg||"#E1F5EE"),
                  resourceId: fileReminderModal.id,          // the file's real identity — used for menu matching
                  scrollId: fileReminderModal.groupId || fileReminderModal.id, // but individual files have no DOM anchor of their own — scroll to the group instead
                  resourceCaption: fileReminderModal.fileName||fileReminderModal.caption||"",
                  resourceType: fileReminderModal.type,
                  classLabel: fileReminderModal.classLabel || null,
                });
                showToast("⏰ Reminder set!");
              }
            }}
            onClose={()=>setFileReminderModal(null)}
          />
        );
      })()}

      {/* ── Per-file: scan & select text (image OCR) ── */}
      {scanUrl && <ScanOverlayModal imageUrl={scanUrl} onClose={()=>setScanUrl(null)}/>}

      {/* ── Bulk move whole group ── */}
      {bulkMoveOpen && (
        <div className="modal-overlay" onClick={() => setBulkMoveOpen(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Move {items.length} files to…</div>
            <BulkMoveTopicList
              uid={uid} currentTopicId={topicId}
              selectedIds={items.map(r => r.id)}
              resources={items}
              onDone={msg => { showToast(msg); setBulkMoveOpen(false); }}
              onClose={() => setBulkMoveOpen(false)}
            />
          </div>
        </div>
      )}

      {/* ── Bulk copy whole group to another topic ── */}
      {bulkCopyOpen && (
        <div className="modal-overlay" onClick={() => setBulkCopyOpen(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Copy {items.length} files to…</div>
            <BulkMoveTopicList
              mode="copy"
              uid={uid} currentTopicId={topicId}
              selectedIds={items.map(r => r.id)}
              resources={items}
              onDone={msg => { showToast(msg); setBulkCopyOpen(false); }}
              onClose={() => setBulkCopyOpen(false)}
            />
          </div>
        </div>
      )}

      {/* ── Bulk: add tag to all files in group ── */}
      {groupTagModal && (
        <TagModal
          existingTags={[]}
          onAdd={async tag => {
            await Promise.all(items.map(it =>
              updateDoc(doc(db,"users",uid,"topics",topicId,"resources",it.id), { tags:[...(it.tags||[]).filter(x=>x!==tag),tag] })
            ));
            showToast(`🏷️ Tagged ${items.length} files`);
          }}
          onClose={()=>setGroupTagModal(false)}
        />
      )}

      {/* ── Bulk: class label for all files in group ── */}
      {groupClassLabelModal && (
        <ClassLabelModal
          existingLabels={allClassLabels}
          currentLabel={items[0]?.classLabel || ""}
          onSave={async (label) => {
            await Promise.all(items.map(it =>
              updateDoc(doc(db,"users",uid,"topics",topicId,"resources",it.id), { classLabel: label })
            ));
            showToast(`📚 Class: "${label}" set for ${items.length} files`);
          }}
          onRemove={async () => {
            await Promise.all(items.map(it =>
              updateDoc(doc(db,"users",uid,"topics",topicId,"resources",it.id), { classLabel: null })
            ));
            showToast("Class label removed");
          }}
          onClose={()=>setGroupClassLabelModal(false)}
        />
      )}

      {/* ── Bulk: set ONE reminder for the whole group ── */}
      {groupReminderModal && (
        <ReminderPickerModal
          title={groupReminder ? "⏰ Reschedule Reminder" : undefined}
          defaultText={groupReminder?.text || `Review ${items.length} files`}
          defaultDueAt={groupReminder?.dueAt}
          onSave={async (text, dueAt) => {
            if (groupReminder) {
              await rescheduleReminder(uid, groupReminder, { text, dueAt });
              showToast("⏰ Reminder rescheduled!");
            } else {
              await createReminder(uid, {
                text, dueAt,
                topicId, topicName: decodeURIComponent(topicName||"Topic"),
                topicEmoji: decodeURIComponent(topicEmoji||"📚"), topicBg: decodeURIComponent(topicBg||"#E1F5EE"),
                resourceId: groupId || null,   // the group's DOM anchor is res-{groupId}; scrollId matches automatically
                resourceCaption: `${items.length} files`,
                resourceType: "group",
                classLabel: items[0]?.classLabel || null,
              });
              showToast("⏰ Reminder set!");
            }
          }}
          onClose={()=>setGroupReminderModal(false)}
        />
      )}
    </>
  );
}
// ── Bulk Move/Copy — move or copy multiple selected resources to another topic ─
function BulkMoveTopicList({ uid, currentTopicId, selectedIds, resources, onDone, onClose, mode = "move" }) {
  const [topics,  setTopics]  = useState([]);
  const [loading, setLoading] = useState(true);
  const [doing,   setDoing]   = useState(false);
  const [search,  setSearch]  = useState("");

  useEffect(() => {
    getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"))).then(snap => {
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>t.id!==currentTopicId&&!t.isArchived));
      setLoading(false);
    });
  }, []);

  const doMove = async (dest) => {
    setDoing(true);
    const toMove = resources.filter(r => selectedIds.includes(r.id));
    await Promise.all(toMove.map(async r => {
      const { id: _id, createdAt: _ca, ...data } = r;
      const newRef = await addDoc(collection(db,"users",uid,"topics",dest.id,"resources"), { ...data, createdAt: serverTimestamp() });
      if (mode === "move") {
        await deleteDoc(doc(db,"users",uid,"topics",currentTopicId,"resources",r.id));
        relinkReminder(uid, {
          oldResourceId: r.id, newResourceId: newRef.id,
          newTopicId: dest.id, newTopicName: dest.name,
          newTopicEmoji: dest.emoji, newTopicBg: dest.bg,
        }).catch(()=>{});
      }
    }));
    await updateDoc(doc(db,"users",uid,"topics",dest.id), {
      resourceCount: increment(toMove.length), updatedAt: serverTimestamp(),
    });
    if (mode === "move") {
      await updateDoc(doc(db,"users",uid,"topics",currentTopicId), {
        resourceCount: increment(-toMove.length), updatedAt: serverTimestamp(),
      });
    }
    onDone(`✅ ${mode==="move"?"Moved":"Copied"} ${toMove.length} item${toMove.length>1?"s":""} to ${dest.name}`);
  };

  const filtered = topics.filter(t=>t.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <div className="search-box" style={{marginBottom:12}}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input className="search-input" placeholder="Filter topics..." value={search} onChange={e=>setSearch(e.target.value)} autoFocus style={{fontSize:14}}/>
      </div>
      <div style={{overflowY:"auto",maxHeight:"52dvh",margin:"0 -18px",padding:"0 18px"}}>
        {loading && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>Loading…</div>}
        {!loading && filtered.length===0 && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>No other topics</div>}
        {filtered.map(t=>(
          <div key={t.id} className="move-topic-item"
            onClick={()=>!doing&&doMove(t)}
            style={{opacity:doing?0.5:1,cursor:doing?"not-allowed":"pointer"}}>
            <div style={{width:44,height:44,borderRadius:14,background:t.bg||"#E1F5EE",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>
              {t.emoji||"📚"}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <p style={{fontSize:14,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.name}</p>
              <p style={{fontSize:12,color:"var(--text3)"}}>{t.resourceCount||0} resources</p>
            </div>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
          </div>
        ))}
      </div>
      <button className="btn-cancel" style={{width:"100%",marginTop:14}} onClick={onClose}>Cancel</button>
    </>
  );
}

// ── Move / Copy Resource to another topic ────────────────────────────────────
function MoveOrCopyModal({ mode, res, uid, currentTopicId, onClose }) {
  const [topics, setTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [doing, setDoing] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"))).then(snap => {
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>t.id!==currentTopicId&&!t.isArchived&&!t.parentId));
      setLoading(false);
    });
  }, []);

  const filtered = topics.filter(t => t.name.toLowerCase().includes(search.toLowerCase()));

  const doAction = async (destTopic) => {
    setDoing(true);
    try {
      // Build the resource data to copy
      const { id: _id, createdAt: _ca, ...resData } = res;
      const newRef = await addDoc(collection(db,"users",uid,"topics",destTopic.id,"resources"), {
        ...resData,
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db,"users",uid,"topics",destTopic.id), {
        resourceCount: increment(1), updatedAt: serverTimestamp(),
        lastPreview: resData.type==="text" ? resData.content?.slice(0,50) :
                     resData.type==="link" ? "🔗 "+resData.linkTitle?.slice(0,40) :
                     "📎 "+resData.fileName,
      });
      if (mode === "move") {
        await deleteDoc(doc(db,"users",uid,"topics",currentTopicId,"resources",res.id));
        await updateDoc(doc(db,"users",uid,"topics",currentTopicId), {
          resourceCount: increment(-1), updatedAt: serverTimestamp(),
        });
        relinkReminder(uid, {
          oldResourceId: res.id, newResourceId: newRef.id,
          newTopicId: destTopic.id, newTopicName: destTopic.name,
          newTopicEmoji: destTopic.emoji, newTopicBg: destTopic.bg,
        }).catch(()=>{});
        showToast("✅ Moved to " + destTopic.name);
      } else {
        showToast("✅ Copied to " + destTopic.name);
      }
      onClose();
    } catch(e) {
      showToast("❌ Failed: " + e.message);
      setDoing(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"82dvh"}}>
        <div className="modal-handle"/>
        <div className="modal-title">{mode==="move" ? "Move to topic" : "Copy to topic"}</div>
        <div className="search-box" style={{marginBottom:12}}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input className="search-input" placeholder="Filter topics..." value={search} onChange={e=>setSearch(e.target.value)} autoFocus style={{fontSize:14}}/>
        </div>
        <div style={{overflowY:"auto",maxHeight:"50dvh",margin:"0 -18px",padding:"0 18px"}}>
          {loading && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>Loading topics…</div>}
          {!loading && filtered.length===0 && <div style={{textAlign:"center",padding:20,color:"var(--text3)",fontSize:13}}>No other topics found</div>}
          {filtered.map(t => (
            <div key={t.id}
              onClick={()=>!doing&&doAction(t)}
              style={{
                display:"flex", alignItems:"center", gap:13,
                padding:"11px 10px", cursor:doing?"not-allowed":"pointer",
                borderRadius:"var(--r-sm)", transition:"background 0.12s",
                opacity: doing ? 0.6 : 1,
              }}
              onMouseEnter={e=>e.currentTarget.style.background="var(--bg3)"}
              onMouseLeave={e=>e.currentTarget.style.background="transparent"}
            >
              <div style={{width:44,height:44,borderRadius:14,background:t.bg||"#E1F5EE",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>
                {t.emoji||"📚"}
              </div>
              <div style={{flex:1,minWidth:0}}>
                <p style={{fontSize:14,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{t.name}</p>
                <p style={{fontSize:12,color:"var(--text3)"}}>{t.resourceCount||0} resources</p>
              </div>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
            </div>
          ))}
        </div>
        <button className="btn-cancel" style={{width:"100%",marginTop:14}} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

// ── Resource bubble ───────────────────────────────────────────────────────────
function ResourceBubble({ res, topicId, uid, topicName, topicEmoji, topicBg, allSessions = [], allClassLabels = [], onDelete, isSelected, onSelect, selectionMode, allImages = [], topicReminders = [] }) {
  const [showMenu, setShowMenu]   = useState(false);
  const [pcMenu, setPcMenu]       = useState(null);
  const [imgPreview, setImgPreview] = useState(false);
  const [imgScale, setImgScale]     = useState(1);
  const [imgPan, setImgPan]         = useState({ x: 0, y: 0 });
  const [imgIdx, setImgIdx] = useState(0);
  const [singleMenuOpen, setSingleMenuOpen] = useState(false);
  const [scanUrl,        setScanUrl]        = useState(null); // for ScanOverlayModal
  const imgTouchRef                 = useRef({});
  const bubbleRef                   = useRef(null);  // non-passive touch prevention
  const [editModal, setEditModal] = useState(false);
  const [editText, setEditText]   = useState("");
  const [renameModal, setRenameModal] = useState(false);
  const [renameTxt, setRenameTxt]    = useState("");
  const [tagModal, setTagModal]   = useState(false);
  const [reminderModal, setReminderModal] = useState(false);
  const [sessionModal, setSessionModal] = useState(false);
  const [classLabelModal, setClassLabelModal] = useState(false);
  const reminder = topicReminders.find(r => r.resourceId === res.id) || null; // active (non-done) reminder on this resource, if any
  const markThisReminderDone = async () => {
    if (!reminder) return;
    await markReminderDone(uid, reminder.id);
    showToast("✅ Reminder marked done");
  };
  const [ocrLoading, setOcrLoad] = useState(false);
  const [textScanMode, setTextScanMode] = useState(false);
  const [scannedWords, setScannedWords] = useState(null);
  const [scanScrollY, setScanScrollY] = useState(0);
  const viewerRef = useRef(null); // for non-passive touch/wheel
  const cropImgElRef = useRef(null);
  // Viewer: non-passive wheel + touch so e.preventDefault() works
  useEffect(() => {
    const el = viewerRef.current;
    if (!el || !imgPreview) return;

    const onWheel = (e) => {
      e.preventDefault();
      if (textScanMode) {
        setScanScrollY(s => Math.max(0, s + e.deltaY * 0.8));
        return;
      }
      setImgScale(prev => {
        const next = Math.min(Math.max(prev - e.deltaY * 0.003, 1), 5);
        if (next === 1) setImgPan({ x:0, y:0 });
        return next;
      });
    };

    const onTouchStart = (e) => {
      if (textScanMode) return;
      const t = imgTouchRef.current;
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        t.pinchDist = Math.hypot(dx, dy); t.pinchScale = imgScale; t.lastTap = 0;
      } else if (e.touches.length === 1) {
        t.dragStart = { x: e.touches[0].clientX - imgPan.x, y: e.touches[0].clientY - imgPan.y };
        t.swipeStartX = e.touches[0].clientX; t.swipeDx = 0; t.moved = false;
        const now = Date.now();
        if (now - (t.lastTap||0) < 300) {
          e.preventDefault();
          if (imgScale > 1) { setImgScale(1); setImgPan({x:0,y:0}); }
          else { setImgScale(2.5); }
          t.lastTap = 0;
        } else { t.lastTap = now; }
      }
    };

    const onTouchMove = (e) => {
      if (textScanMode) return;
      e.preventDefault();
      const t = imgTouchRef.current;
      if (e.touches.length === 1 && imgScale <= 1 && t.dragStart)
        t.swipeDx = e.touches[0].clientX - (t.swipeStartX || e.touches[0].clientX);
      if (e.touches.length === 2 && t.pinchDist) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const next = Math.min(Math.max(t.pinchScale*(Math.hypot(dx,dy)/t.pinchDist),1),5);
        setImgScale(next); if (next===1) setImgPan({x:0,y:0});
      } else if (e.touches.length === 1 && imgScale > 1 && t.dragStart) {
        t.moved = true;
        setImgPan({ x: e.touches[0].clientX-t.dragStart.x, y: e.touches[0].clientY-t.dragStart.y });
      }
    };

    const onTouchEnd = (e) => {
      if (textScanMode) return;
      const t = imgTouchRef.current;
      if (e.touches.length === 0 && imgScale <= 1 && t.swipeDx !== undefined) {
        if (t.swipeDx < -60 && imgIdx < allImages.length-1) { setImgIdx(i=>i+1); setImgScale(1); setImgPan({x:0,y:0}); }
        else if (t.swipeDx > 60 && imgIdx > 0)              { setImgIdx(i=>i-1); setImgScale(1); setImgPan({x:0,y:0}); }
      }
      t.pinchDist = null; t.moved = false; t.swipeDx = undefined;
    };

    const np = { passive: false };
    el.addEventListener("wheel",      onWheel,      np);
    el.addEventListener("touchstart", onTouchStart, np);
    el.addEventListener("touchmove",  onTouchMove,  np);
    el.addEventListener("touchend",   onTouchEnd,   { passive: true });
    return () => {
      el.removeEventListener("wheel",      onWheel,      np);
      el.removeEventListener("touchstart", onTouchStart, np);
      el.removeEventListener("touchmove",  onTouchMove,  np);
      el.removeEventListener("touchend",   onTouchEnd,   { passive: true });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imgPreview, imgScale, imgPan.x, imgPan.y, imgIdx, allImages.length]);
  const [moveModal, setMoveModal] = useState(false);   // Fix #9: Move resource
  const [copyModal, setCopyModal] = useState(false);   // Fix #10: Copy resource
  const [swipeX, setSwipeX]      = useState(0);
  const [swiping, setSwiping]    = useState(false);
  const pressTimer = useRef(null);
  const didLong    = useRef(false);
  const touchStartX = useRef(null);
  const touchStartY = useRef(null);

  // Full-image OCR that also keeps per-word positions, so we can lay a selectable
  // text layer over the image afterward (Google-Lens-style select & copy).
  const runOCR = () => {
    setShowMenu(false);
    const url = (allImages[imgIdx]||res).fileUrl || res.fileUrl;
    setScanUrl(url);
  };



  // Fix #4 #6: Long press opens custom context menu, not Google Search
  const startPress = e => {
    // Prevent browser's default long press behavior (text selection, callout)
    if (["IMG","A","BUTTON","VIDEO","AUDIO","INPUT","TEXTAREA"].includes(e.target.tagName)) return;
    if (e.touches.length > 1) return; 
    touchStartX.current = e.touches?.[0]?.clientX ?? null;
    touchStartY.current = e.touches?.[0]?.clientY ?? null;
    didLong.current = false;
    pressTimer.current = setTimeout(() => {
      didLong.current = true;
      haptic("medium");
      selectionMode ? onSelect(res.id) : setShowMenu(true);
    }, 500);
  };

  const onTouchMoveSwipe = e => {
    if (touchStartX.current === null) return;
    const dx = e.touches[0].clientX - touchStartX.current;
    const dy = e.touches[0].clientY - touchStartY.current;
    if (Math.abs(dy) > Math.abs(dx)) { endPress(); return; }
    clearTimeout(pressTimer.current);
    if (dx < -10) { setSwiping(true); setSwipeX(Math.max(dx, -80)); }
    else if (dx > 0 && swiping) { setSwipeX(0); setSwiping(false); }
  };

  // Non-passive contextmenu + long-press guard.
  // KEY INSIGHT: We must NOT call e.preventDefault() on touchstart itself —
  // that would block all child onClick handlers (image tap, link open, etc.).
  // Instead, we use a timer: after 500ms we know it's a long-press, then we
  // clear selection on touchend. The React onTouchStart (startPress) still
  // sets our own timer for the menu — we just manage the "prevent synthetic
  // click after long-press" logic here separately.
  useEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;

    let longFired = false;
    let longTimer = null;

    const onTouchStartNP = (e) => {
      if (e.touches.length !== 1) return;
      longFired = false;
      longTimer = setTimeout(() => {
        longFired = true;
        window.getSelection()?.removeAllRanges();
      }, 480); // just under our 500ms press timer
    };
    const onTouchEndNP = (e) => {
      clearTimeout(longTimer);
      if (longFired) {
        // Suppress the synthetic click that follows touchend after long-press
        e.preventDefault();
        longFired = false;
      }
    };
    const onTouchCancelNP = () => {
      clearTimeout(longTimer);
      longFired = false;
    };
    const onCtxMenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (selectionMode) { onSelect(res.id); return; }
      const isPC = window.innerWidth >= 768;
      if (isPC) setPcMenu({ x: e.clientX, y: e.clientY });
      else setShowMenu(true);
    };

    el.addEventListener("touchstart",  onTouchStartNP,  { passive: true  });
    el.addEventListener("touchend",    onTouchEndNP,    { passive: false });
    el.addEventListener("touchcancel", onTouchCancelNP, { passive: true  });
    el.addEventListener("contextmenu", onCtxMenu,       { passive: false });
    return () => {
      clearTimeout(longTimer);
      el.removeEventListener("touchstart",  onTouchStartNP,  { passive: true  });
      el.removeEventListener("touchend",    onTouchEndNP,    { passive: false });
      el.removeEventListener("touchcancel", onTouchCancelNP, { passive: true  });
      el.removeEventListener("contextmenu", onCtxMenu,       { passive: false });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionMode, res.id]);

  // After menu closes, clear any stray browser selection that crept in
  useEffect(() => {
    if (!showMenu) window.getSelection()?.removeAllRanges();
  }, [showMenu]);

  const endSwipe = () => {
    clearTimeout(pressTimer.current);
    pressTimer.current = null;
    if (swipeX < -90) { onDelete([res.id]); }
    else { setSwipeX(0); setSwiping(false); }
    touchStartX.current = null;
    touchStartY.current = null;
  };
  const endPress = endSwipe; // alias used in scroll-cancel detection

  const handleClick = () => { if (didLong.current) return; if (selectionMode) onSelect(res.id); };

  const upd = data => updateDoc(doc(db,"users",uid,"topics",topicId,"resources",res.id), data);

  const shareResource = async () => {
    const d = res.type==="text" ? { text:res.content, title:"Note from Chatself" }
            : res.type==="link" ? { url:res.content, title:res.linkTitle||"Link" }
            : res.fileUrl       ? { url:res.fileUrl, title:res.fileName||"File" }
            : null;
    if (!d) return;
    if (navigator.share && (d.text||d.url)) { try { await navigator.share(d); } catch {} }
    else { navigator.clipboard.writeText(d.url||d.text||""); showToast("📋 Copied!"); }
    setShowMenu(false);
  };

  // Auto-retry for stuck links — fires once when linkPreviewDone is still false
  // Runs at ResourceBubble top level so it follows Rules of Hooks
  // isStuckLink: true when preview hasn't been fetched yet
  // Catches both old saves (title===URL) and new saves (title===domain)

  useEffect(() => {
  if (!imgPreview) return;
  const h = (e) => {
    if (e.key === "Escape") { setImgPreview(false); setImgScale(1); setImgPan({x:0,y:0}); }
    if (e.key === "ArrowRight" && imgScale <= 1) setImgIdx(i => { if (i+1 >= allImages.length) return i; setImgScale(1); setImgPan({x:0,y:0}); return i+1; });
    if (e.key === "ArrowLeft"  && imgScale <= 1) setImgIdx(i => { if (i-1 < 0) return i; setImgScale(1); setImgPan({x:0,y:0}); return i-1; });
  };
  window.addEventListener("keydown", h);
  return () => window.removeEventListener("keydown", h);
}, [imgPreview, imgScale, allImages.length]);
  const isStuckLink = res.type === "link" && res.linkPreviewDone === false;

  useEffect(() => {
    if (!isStuckLink) return;
    let cancelled = false;
    const linkDomain = (() => { try { return new URL(res.content).hostname.replace("www.",""); } catch { return ""; } })();
    const retry = async () => {
      try {
        const p = await getLinkPreview(res.content);
        if (cancelled) return;
        let title = (p && !p.failed && p.title) ? p.title : linkDomain || res.content;
        // Upgrade YouTube title
        if (p?._ytVideoId) {
          const ytTitle = await getYouTubeTitle(p._ytVideoId).catch(() => null);
          if (ytTitle) title = ytTitle;
        }
        await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), {
          linkTitle:       title,
          linkDescription: p?.description || "",
          linkImage:       p?.image || "",
          linkDomain:      p?.domain || linkDomain,
          linkPreviewDone: true,
        });
      } catch {
        try {
          await updateDoc(doc(db, "users", uid, "topics", topicId, "resources", res.id), {
            linkPreviewDone: true,
            linkTitle: (() => { try { return new URL(res.content).hostname.replace("www.",""); } catch { return res.content; } })(),
          });
        } catch {}
      }
    };
    retry();
    return () => { cancelled = true; };
  }, [res.id, isStuckLink]);

  const body = () => {
    if (res.type==="text") {
      return (
        <div className="bubble-text bubble-markdown">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkBreaks]}
            components={{
              pre({ children, ...props }) {
                const codeEl = Array.isArray(children) ? children[0] : children;
                const lang = /language-(\w+)/.exec(codeEl?.props?.className || "")?.[1] || "";
                return (
                  <div>
                    {lang && <div className="md-code-lang">{lang}</div>}
                    <pre {...props}>{children}</pre>
                  </div>
                );
              },
            }}
          >
            {res.content}
          </ReactMarkdown>
        </div>
      );
    }

    if (res.type==="image") {
      return (
        <div className="bubble-img">
          <div style={{position:"relative",display:"inline-block",maxWidth:"100%"}}>
            <img
              src={res.fileUrl} alt="" loading="lazy"
              onClick={() => { if (!selectionMode) { const idx = allImages.findIndex(x=>x.id===res.id); setImgIdx(idx>=0?idx:0); setImgPreview(true); } }}
              onLoad={e=>{ e.target.style.filter="none"; e.target.style.transform="scale(1)"; }}
              onError={e=>{ e.target.style.filter="none"; e.target.style.transform="scale(1)"; }}
              style={{
                cursor: selectionMode ? "pointer" : "zoom-in",
                display: "block",
                filter: "blur(6px)",
                transform: "scale(1.02)",
                transition: "filter 0.4s ease, transform 0.4s ease",
              }}
            />
          </div>
          {res.caption && <p className="bubble-caption">{res.caption}</p>}
        </div>
      );
    }

    if (res.type==="video") return (
      <div style={{maxWidth:280}}>
        <div style={{position:"relative",cursor:"pointer"}}
          onClick={() => { if (!selectionMode) { const idx = allImages.findIndex(x=>x.id===res.id); setImgIdx(idx>=0?idx:0); setImgPreview(true); } }}>
          <video
            src={res.fileUrl} preload="metadata"
            style={{width:"100%",borderRadius:12,display:"block",background:"#000",maxHeight:220,pointerEvents:"none"}}
          />
          {/* Play overlay */}
          <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",borderRadius:12,background:"rgba(0,0,0,0.22)"}}>
            <div style={{width:44,height:44,borderRadius:"50%",background:"rgba(255,255,255,0.88)",display:"flex",alignItems:"center",justifyContent:"center"}}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="#111"><polygon points="5 3 19 12 5 21 5 3"/></svg>
            </div>
          </div>
        </div>
        {res.caption && <p className="bubble-caption">{res.caption}</p>}
        <p style={{fontSize:11,color:"var(--text4)",marginTop:4,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{res.fileName}</p>
      </div>
    );

    // Fix #2: Custom audio player with controls, duration, progress
    if (res.type==="audio") return <AudioPlayerBubble res={res} />;

    if (res.type==="pdf"||res.type==="file") return (
      <div>
        <div className="bubble-file" onClick={() => { if (!selectionMode) window.open(res.fileUrl,"_blank","noopener,noreferrer"); }}>
          <div className={`file-icon-wrap${res.type==="pdf"?" pdf":""}`}>{res.type==="pdf"?"📕":"📄"}</div>
          <div className="file-info">
            <p>{res.fileName}</p>
            <span>{res.fileSize?(res.fileSize/1024/1024).toFixed(1)+" MB":""} · tap to open</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round" style={{flexShrink:0}}>
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </div>
        {res.caption && <p className="bubble-caption" style={{padding:"6px 6px 2px"}}>{res.caption}</p>}
      </div>
    );

    if (res.type==="link") {
      const domain = res.linkDomain || (()=>{ try { return new URL(res.content).hostname.replace("www.",""); } catch { return ""; } })();
      // hasPreview: real title exists (not just domain or raw URL)
      const domainShort = domain; // e.g. "youtube.com"
      const hasRealTitle = res.linkTitle &&
        res.linkTitle !== res.content &&
        res.linkTitle !== domainShort &&
        res.linkTitle.length > domainShort.length + 2;

      // What to show as title:
      //   1. Real title if fetched
      //   2. Domain while still loading (never blank)
      //   3. Truncated URL as last resort
      const displayTitle = hasRealTitle
        ? res.linkTitle
        : (domainShort || res.content.slice(0,60));

      const stillLoading = isStuckLink;

      return (
        <div className="bubble-link" onClick={() => { if (!selectionMode) window.open(res.content,"_blank"); }}>
          {res.linkImage && (
            <img src={res.linkImage} alt="" className="link-img"
              onError={e => { e.target.style.display="none"; }}
            />
          )}
          <div className="link-chip">🔗 {domainShort || "link"}</div>
          <div className="link-title">{displayTitle}</div>
          {res.linkDescription && <div className="link-desc">{res.linkDescription.slice(0,120)}</div>}
          {stillLoading && (
            <div style={{display:"flex",alignItems:"center",gap:5,marginTop:6}}>
              <div style={{
                width:11,height:11,borderRadius:"50%",
                border:"1.5px solid var(--border2)",
                borderTopColor:"var(--green)",
                animation:"spin 0.7s linear infinite",
                flexShrink:0,
              }}/>
              <span style={{fontSize:10,color:"var(--text4)",fontWeight:500}}>Fetching preview…</span>
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  return (
    <>
      <div style={{position:"relative",alignSelf:"flex-end",maxWidth:"84%"}}>
        {/* Swipe-to-delete red reveal */}
        {swiping && (
          <div style={{
            position:"absolute", right:0, top:0, bottom:0,
            width:Math.abs(swipeX), background:"var(--red)",
            borderRadius:18, display:"flex", alignItems:"center", justifyContent:"center",
            overflow:"hidden",
          }}>
            {Math.abs(swipeX) > 40 && <span style={{fontSize:18,color:"#fff"}}>🗑️</span>}
          </div>
        )}
      <div
        className={`bubble${res.isStarred?" bubble-starred":""}${res.isPinned?" bubble-pinned":""}${isSelected?" bubble-selected":""}`}
        style={{
          ...(isSelected?{outline:"2px solid var(--green)",outlineOffset:2,background:"var(--green-bg)"}:{}),
          transform: swiping ? `translateX(${swipeX}px)` : "translateX(0)",
          transition: swiping ? "none" : "transform 0.25s cubic-bezier(.4,0,.2,1)",
          maxWidth:"100%",
        }}
        onClick={handleClick}
        ref={bubbleRef}
        onTouchStart={startPress}
        onTouchMove={onTouchMoveSwipe}
        onTouchEnd={endSwipe}
        onTouchCancel={endPress}
        style={{
          ...(isSelected?{outline:"2px solid var(--green)",outlineOffset:2,background:"var(--green-bg)"}:{}),
          transform: swiping ? `translateX(${swipeX}px)` : "translateX(0)",
          transition: swiping ? "none" : "transform 0.25s cubic-bezier(.4,0,.2,1)",
          maxWidth:"100%",
          WebkitTouchCallout:"none",
          WebkitUserSelect:"none",
          userSelect:"none",
        }}
      >
        {isSelected && (
          <div style={{position:"absolute",top:6,right:6,width:20,height:20,borderRadius:"50%",background:"var(--green)",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontSize:11,fontWeight:700,zIndex:1}}>✓</div>
        )}
        {(res.isStarred||res.isPinned||res.sessionLabel||res.classLabel) && (
          <div className="bubble-badge-row">
            {res.isPinned && <span className="bubble-badge">📌 Pinned</span>}
            {res.isStarred && <span className="bubble-badge">⭐ Starred</span>}
            {res.sessionLabel && <span className="bubble-badge" onClick={e=>{e.stopPropagation();setSessionModal(true);}} style={{cursor:"pointer"}}>🗓️ {res.sessionLabel}</span>}
            {res.classLabel && <span className="bubble-badge" onClick={e=>{e.stopPropagation();setClassLabelModal(true);}} style={{cursor:"pointer"}}>📚 {res.classLabel}</span>}
          </div>
        )}
        {body()}
        {res.tags?.length>0 && (
          <div className="tag-row">
            {res.tags.map(tag=>(
              <span key={tag} className="tag-chip" onClick={e=>{e.stopPropagation();upd({tags:res.tags.filter(t=>t!==tag)})}}>{tag} ✕</span>
            ))}
          </div>
        )}
        <span className="bubble-time">{timeStr(res.createdAt)}</span>
      </div>
      </div>

      {/* Long-press context menu — redesigned with SVG icons */}
      {showMenu && (
        <div className="modal-overlay" onClick={()=>setShowMenu(false)}>
          <div className="modal-sheet as-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            {/* Mini header */}
            <div className="as-header" style={{paddingBottom:12}}>
              <div className="as-header-icon" style={{background:
                res.type==="image"?"var(--green-bg)":res.type==="pdf"?"var(--red-bg)":
                res.type==="audio"?"var(--purple-bg)":res.type==="link"?"#1e3a5f":"var(--bg3)"}}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
                  stroke={res.type==="image"?"#22c55e":res.type==="pdf"?"#ef4444":res.type==="audio"?"#a855f7":res.type==="link"?"#60a5fa":"var(--text2)"}
                  strokeWidth="1.8" strokeLinecap="round">
                  {res.type==="image" && <><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></>}
                  {res.type==="pdf"   && <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>}
                  {res.type==="audio" && <><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></>}
                  {res.type==="video" && <><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></>}
                  {res.type==="link"  && <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></>}
                  {res.type==="text"  && <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></>}
                  {(res.type==="file") && <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>}
                </svg>
              </div>
              <div style={{flex:1,minWidth:0}}>
                <p className="as-header-title" style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                  {(res.type==="text"||res.type==="link") ? (res.content?.slice(0,42)||(res.type==="link"?"Link":"Note")) : (res.fileName||"Resource")}
                </p>
                <p className="as-header-sub">{res.type} {res.fileSize ? "· "+(res.fileSize/1024/1024).toFixed(1)+" MB" : ""}</p>
              </div>
            </div>
            <div className="as-list">
              {/* Select */}
              <div className="as-row" onClick={()=>{onSelect(res.id);setShowMenu(false);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></span>
                <span className="as-label">Select</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Edit */}
              {(res.type==="text"||res.type==="link") && (
                <div className="as-row" onClick={()=>{setEditText(res.content);setEditModal(true);setShowMenu(false);}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span>
                  <span className="as-label">Edit</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Star */}
              <div className="as-row" onClick={()=>{upd({isStarred:!res.isStarred});setShowMenu(false);showToast(res.isStarred?"Star removed":"⭐ Starred!");}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill={res.isStarred?"#f59e0b":"none"} stroke={res.isStarred?"#f59e0b":"currentColor"} strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span>
                <span className="as-label">{res.isStarred?"Remove star":"Star this"}</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Pin */}
              <div className="as-row" onClick={()=>{upd({isPinned:!res.isPinned});setShowMenu(false);showToast(res.isPinned?"Unpinned":"📌 Pinned!");}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill={res.isPinned?"var(--green)":"none"} stroke={res.isPinned?"var(--green)":"currentColor"} strokeWidth="2" strokeLinecap="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/></svg></span>
                <span className="as-label">{res.isPinned?"Unpin from top":"Pin to top"}</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Move */}
              <div className="as-row" onClick={()=>{setShowMenu(false);setMoveModal(true);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1"/><path d="M12 12v6m3-3H9"/></svg></span>
                <span className="as-label">Move to topic</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Copy to topic */}
              <div className="as-row" onClick={()=>{setShowMenu(false);setCopyModal(true);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></span>
                <span className="as-label">Copy to topic</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Tag */}
              <div className="as-row" onClick={()=>{setShowMenu(false);setTagModal(true);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg></span>
                <span className="as-label">Add tag</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Reminder */}
              <div className="as-row" onClick={()=>{setShowMenu(false);setReminderModal(true);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></span>
                <span className="as-label">{reminder ? "Reschedule reminder" : "Set reminder"}</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {reminder && (
                <div className="as-row" onClick={()=>{setShowMenu(false);markThisReminderDone();}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="var(--green)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg></span>
                  <span className="as-label">✅ Mark reminder done</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Session label */}
              <div className="as-row" onClick={()=>{setShowMenu(false);setSessionModal(true);}}>
                <span className="as-icon">🗓️</span>
                <span className="as-label">{res.sessionLabel ? `Session: ${res.sessionLabel}` : "Label session"}</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Class label — used to group reminders on Study Progress → By Class */}
              <div className="as-row" onClick={()=>{setShowMenu(false);setClassLabelModal(true);}}>
                <span className="as-icon">📚</span>
                <span className="as-label">{res.classLabel ? `Class: ${res.classLabel}` : "Add Class Label"}</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Copy text/link/image */}
              {res.type==="text" && (
                <div className="as-row" onClick={()=>{navigator.clipboard.writeText(res.content);setShowMenu(false);showToast("✅ Copied!");}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></span>
                  <span className="as-label">Copy text</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {res.type==="link" && (
                <div className="as-row" onClick={()=>{navigator.clipboard.writeText(res.content);setShowMenu(false);showToast("🔗 Link copied!");}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></span>
                  <span className="as-label">Copy link</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {res.type==="image" && (
                <>
                  <div className="as-row" onClick={async()=>{setShowMenu(false);const ok=await copyImageToClipboard(res.fileUrl);showToast(ok?"✅ Image copied!":"🔗 URL copied");}}>
                    <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></span>
                    <span className="as-label">Copy image</span>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                  </div>
                  <div className="as-row" onClick={()=>{navigator.clipboard.writeText(res.fileUrl);setShowMenu(false);showToast("🔗 Link copied!");}}>
                    <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></span>
                    <span className="as-label">Copy image link</span>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                  </div>
                  {/* Scan & select text (combines OCR + word selection) */}
                  <div className="as-row" onClick={()=>{setShowMenu(false);setScanUrl(res.fileUrl);}}>
                    <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="12" y1="7" x2="12" y2="17"/></svg></span>
                    <span className="as-label">Scan &amp; select text</span>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                  </div>
                </>
              )}
              {(res.type==="pdf"||res.type==="file"||res.type==="audio"||res.type==="video") && (
                <div className="as-row" onClick={()=>{navigator.clipboard.writeText(res.fileUrl||"");setShowMenu(false);showToast("🔗 Link copied!");}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></span>
                  <span className="as-label">Copy link</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Caption copy */}
              {res.caption && (
                <div className="as-row" onClick={()=>{navigator.clipboard.writeText(res.caption);setShowMenu(false);showToast("✅ Caption copied!");}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>
                  <span className="as-label">Copy caption</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Share */}
              <div className="as-row" onClick={()=>{shareResource();setShowMenu(false);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg></span>
                <span className="as-label">Share</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
              {/* Download */}
              {res.fileUrl && (
                <div className="as-row" onClick={async()=>{ showToast("⬇️ Downloading…"); try { await downloadFile(res.fileUrl,res.fileName||"file"); } catch { window.open(res.fileUrl,"_blank"); } setShowMenu(false);}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>
                  <span className="as-label">Download</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Open link */}
              {res.type==="link" && (
                <div className="as-row" onClick={()=>{window.open(res.content,"_blank");setShowMenu(false);}}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></span>
                  <span className="as-label">Open link</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Rename */}
              {(res.fileUrl||res.fileName) && (
                <div className="as-row" onClick={()=>{ setRenameTxt(res.fileName||""); setRenameModal(true); setShowMenu(false); }}>
                  <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span>
                  <span className="as-label">Rename file</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
                </div>
              )}
              {/* Delete */}
              <div className="as-row as-row-danger" onClick={()=>{onDelete([res.id]);setShowMenu(false);}}>
                <span className="as-icon"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg></span>
                <span className="as-label">Delete</span>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="as-chevron"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
            </div>
            <button className="as-cancel" onClick={()=>setShowMenu(false)}>Cancel</button>
          </div>
        </div>
      )}

      {imgPreview && (
        <div
          className="img-overlay"
          id="img-overlay-single"
          ref={viewerRef}
          onClick={e => {
            // If three-dot menu open, just close it — don't close the viewer
            if (singleMenuOpen) { setSingleMenuOpen(false); return; }
            if (imgScale <= 1) { setImgPreview(false); setImgScale(1); setImgPan({ x:0, y:0 }); }
          }}
          style={{ touchAction: "none", alignItems: "center", justifyContent: "center", overflow: "hidden" }}
        >
          <div style={{ display:"flex", alignItems:"center", justifyContent:"center", width:"100%", flex:1, overflow:"hidden", position:"relative" }}>
          {(allImages[imgIdx]||res).type === "video" ? (
            <video
              key={(allImages[imgIdx]||res).fileUrl}
              src={(allImages[imgIdx]||res).fileUrl}
              controls
              autoPlay
              style={{
                maxWidth:"92%", maxHeight:"90dvh",
                objectFit:"contain", borderRadius:8, outline:"none",
                background:"#000",
              }}
              onClick={e => e.stopPropagation()}
            />
          ) : (
          <img
            ref={cropImgElRef}
            src={(allImages[imgIdx]||res).fileUrl} alt=""
            onClick={e => e.stopPropagation()}
            style={{
              maxWidth: "92%",
              maxHeight: "90dvh",
              objectFit: "contain", borderRadius: 6,
              transform: `scale(${imgScale}) translate(${imgPan.x / imgScale}px, ${imgPan.y / imgScale}px)`,
              transition: imgTouchRef.current.pinchDist ? "none" : "transform 0.2s cubic-bezier(.4,0,.2,1)",
              userSelect: "none", WebkitUserSelect: "none",
              cursor: imgScale > 1 ? "grab" : "zoom-in",
            }}
          />
          )}
          </div>

          {/* ── Google Lens–style text selection overlay ── */}

          {(
            <>
              {/* Close button top-left */}
              <button onClick={() => { setImgPreview(false); setImgScale(1); setImgPan({ x:0, y:0 }); setTextScanMode(false); setScannedWords(null); }}
                style={{ position:"absolute", top:18, left:18, width:40, height:40, borderRadius:"50%", background:"rgba(255,255,255,0.10)", border:"1px solid rgba(255,255,255,0.14)", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", backdropFilter:"blur(8px)" }}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
              {/* Three-dot menu top-right */}
              <SingleViewerMenu
                cur={allImages[imgIdx]||res}
                onStartTextScan={() => setScanUrl((allImages[imgIdx]||res).fileUrl || res.fileUrl)}
                onShare={() => shareResource()}
                onDownload={async () => { showToast("⬇️ Downloading…"); try { await downloadFile((allImages[imgIdx]||res).fileUrl, (allImages[imgIdx]||res).fileName||"image.jpg"); } catch { window.open((allImages[imgIdx]||res).fileUrl,"_blank"); } }}
                onCopyImg={async () => { const ok = await copyImageToClipboard((allImages[imgIdx]||res).fileUrl); showToast(ok?"✅ Image copied!":"🔗 URL copied"); }}
                onCopyLink={() => { navigator.clipboard.writeText((allImages[imgIdx]||res).fileUrl); showToast("🔗 Link copied!"); }}
                onSelect={() => { setImgPreview(false); onSelect(res.id); }}
                onDelete={() => { setImgPreview(false); onDelete([res.id]); }}
                onMenuOpenChange={setSingleMenuOpen}
              />
            </>
          )}
          {imgScale > 1 && (
            <button onClick={e => { e.stopPropagation(); setImgScale(1); setImgPan({ x:0, y:0 }); }}
              style={{ position:"absolute", top:70, left:16, background:"rgba(255,255,255,0.14)", border:"1px solid rgba(255,255,255,0.22)", borderRadius:20, color:"#fff", fontSize:12, fontWeight:700, padding:"5px 13px", cursor:"pointer" }}>
              {imgScale.toFixed(1)}× · Reset
            </button>
          )}
          {/* Top counter pill */}
          {allImages.length > 1 && (
            <div style={{
              position:"absolute", top:22, left:"50%", transform:"translateX(-50%)",
              background:"rgba(0,0,0,0.45)", backdropFilter:"blur(8px)",
              border:"1px solid rgba(255,255,255,0.12)",
              borderRadius:20, padding:"4px 12px",
              color:"rgba(255,255,255,0.9)", fontSize:12, fontWeight:600,
              pointerEvents:"none", zIndex:5,
            }}>
              {imgIdx + 1} / {allImages.length}
            </div>
          )}
          {allImages.length > 1 && (
            <div style={{ position:"absolute", bottom:72, left:0, right:0, display:"flex", gap:6, justifyContent:"center" }}>
              {allImages.map((_, i) => (
                <div key={i} onClick={e => { e.stopPropagation(); setImgIdx(i); setImgScale(1); setImgPan({x:0,y:0}); }}
                  style={{ width:i===imgIdx?20:7, height:7, borderRadius:4, cursor:"pointer",
                    background:i===imgIdx?"#fff":"rgba(255,255,255,0.38)",
                    transition:"all 0.22s" }}/>
              ))}
            </div>
          )}

        </div>
      )}

      {pcMenu && (
        <PcContextMenu
          x={pcMenu.x} y={pcMenu.y} res={res}
          reminder={reminder}
          onClose={() => setPcMenu(null)}
          onSelect={() => onSelect(res.id)}
          onEdit={() => { setEditText(res.content); setEditModal(true); }}
          onStar={() => { upd({isStarred:!res.isStarred}); showToast(res.isStarred?"Star removed":"⭐ Starred!"); }}
          onPin={() => { upd({isPinned:!res.isPinned}); showToast(res.isPinned?"Unpinned":"📌 Pinned!"); }}
          onMove={() => { setMoveModal(true); }}
          onCopy={() => { setCopyModal(true); }}
          onCopyText={() => { navigator.clipboard.writeText(res.content); showToast("✅ Copied!"); }}
          onTag={() => { setTagModal(true); }}
          onReminder={() => { setReminderModal(true); }}
          onMarkReminderDone={markThisReminderDone}
          onSession={() => { setSessionModal(true); }}
          onClassLabel={() => { setClassLabelModal(true); }}
          onCopyImg={async() => { const ok=await copyImageToClipboard(res.fileUrl); showToast(ok?"✅ Image copied!":"🔗 URL copied"); }}
          onShare={() => {
            const d = res.type==="text"?{text:res.content}:res.type==="link"?{url:res.content}:{url:res.fileUrl};
            if (navigator.share&&(d.text||d.url)) navigator.share(d).catch(()=>{});
            else { navigator.clipboard.writeText(d.url||d.text||""); showToast("📋 Copied!"); }
          }}
          onDownload={() => { downloadFile(res.fileUrl, res.fileName||"file"); showToast("⬇️ Opening..."); }}
          onDelete={() => onDelete([res.id])}
          onOpenLink={() => window.open(res.content, "_blank")}
          onCopyCaption={() => { navigator.clipboard.writeText(res.caption); showToast("📋 Caption copied!"); }}
          onRename={res.fileUrl||res.fileName ? () => { setRenameTxt(res.fileName||""); setRenameModal(true); } : undefined}
        />
      )}

      {tagModal && (
        <TagModal
          existingTags={res.tags||[]}
          onAdd={tag => { upd({tags:[...(res.tags||[]).filter(x=>x!==tag),tag]}); showToast("🏷️ Tag added"); }}
          onClose={()=>setTagModal(false)}
        />
      )}

      {sessionModal && (
        <SessionLabelModal
          existingSessions={allSessions}
          currentLabel={res.sessionLabel || ""}
          currentDate={res.sessionDate || ""}
          onSave={async (label, date) => {
            await upd({ sessionLabel: label, sessionDate: date });
            showToast(`🗓️ Labeled "${label}"`);
          }}
          onRemove={async () => {
            await upd({ sessionLabel: null, sessionDate: null });
            showToast("Label removed");
          }}
          onClose={()=>setSessionModal(false)}
        />
      )}

      {classLabelModal && (
        <ClassLabelModal
          existingLabels={allClassLabels}
          currentLabel={res.classLabel || ""}
          onSave={async (label) => {
            await upd({ classLabel: label });
            showToast(`📚 Class: "${label}"`);
          }}
          onRemove={async () => {
            await upd({ classLabel: null });
            showToast("Class label removed");
          }}
          onClose={()=>setClassLabelModal(false)}
        />
      )}

      {reminderModal && (
        <ReminderPickerModal
          title={reminder ? "⏰ Reschedule Reminder" : undefined}
          defaultText={reminder?.text || (
            res.type==="text" ? `Review: ${(res.content||"").slice(0,40)}`
            : res.type==="link" ? `Check link: ${(res.content||"").slice(0,40)}`
            : `Review: ${res.fileName||res.caption||"this file"}`
          )}
          defaultDueAt={reminder?.dueAt}
          onSave={async (text, dueAt) => {
            if (reminder) {
              await rescheduleReminder(uid, reminder, { text, dueAt });
              showToast("⏰ Reminder rescheduled!");
            } else {
              await createReminder(uid, {
                text, dueAt,
                topicId, topicName: decodeURIComponent(topicName||"Topic"),
                topicEmoji: decodeURIComponent(topicEmoji||"📚"), topicBg: decodeURIComponent(topicBg||"#E1F5EE"),
                resourceId: res.id,
                resourceCaption: res.type==="text"||res.type==="link" ? (res.content||"").slice(0,60) : (res.fileName||res.caption||""),
                resourceType: res.type,
                classLabel: res.classLabel || null,
              });
              showToast("⏰ Reminder set!");
            }
          }}
          onClose={()=>setReminderModal(false)}
        />
      )}

      {/* ── Rename modal ── */}
      {scanUrl && <ScanOverlayModal imageUrl={scanUrl} onClose={()=>setScanUrl(null)}/>}

      {renameModal && (
        <div className="modal-overlay" onClick={() => setRenameModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Rename file</div>
            <p style={{ fontSize:12, color:"var(--text3)", marginBottom:10, padding:"0 2px" }}>
              {res.type} · {res.fileSize ? (res.fileSize/1024/1024).toFixed(1)+" MB" : ""}
            </p>
            <input
              className="modal-input"
              value={renameTxt}
              onChange={e => setRenameTxt(e.target.value)}
              placeholder="Enter new name…"
              autoFocus
              onKeyDown={e => {
                if (e.key === "Enter" && renameTxt.trim()) {
                  upd({ fileName: renameTxt.trim() });
                  showToast("✅ Renamed!");
                  setRenameModal(false);
                }
                if (e.key === "Escape") setRenameModal(false);
              }}
            />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setRenameModal(false)}>Cancel</button>
              <button className="btn-create" disabled={!renameTxt.trim() || renameTxt.trim() === res.fileName}
                onClick={() => { upd({ fileName: renameTxt.trim() }); showToast("✅ Renamed!"); setRenameModal(false); }}>
                Rename
              </button>
            </div>
          </div>
        </div>
      )}

      {moveModal && (
        <MoveOrCopyModal mode="move" res={res} uid={uid} currentTopicId={topicId}
          onClose={()=>setMoveModal(false)}/>
      )}
      {copyModal && (
        <MoveOrCopyModal mode="copy" res={res} uid={uid} currentTopicId={topicId}
          onClose={()=>setCopyModal(false)}/>
      )}

      {editModal && (
        <div className="modal-overlay" onClick={()=>setEditModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Edit</div>
            <textarea className="modal-input" value={editText} onChange={e=>setEditText(e.target.value)} autoFocus rows={4}
              onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();upd({content:editText.trim()});setEditModal(false);showToast("✅ Saved");}}}
            />
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setEditModal(false)}>Cancel</button>
              <button className="btn-create" disabled={!editText.trim()} onClick={()=>{upd({content:editText.trim()});setEditModal(false);showToast("✅ Saved");}}>Save</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Main Topic ────────────────────────────────────────────────────────────────
export default function Topic() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate   = useNavigate();
  const location   = useLocation();
  const uid        = auth.currentUser?.uid;

  const [resources,    setResources]  = useState([]);
  const [resourcesLoading, setResLoad] = useState(true);
  const [text,         setText]       = useState("");
  const [uploading,    setUploading]  = useState(false);
  const [uploadProgress, setProgress] = useState(0);
  const [uploadLabel,  setLabel]      = useState("");
  const [activeTag,    setActiveTag]  = useState(null);
  const [starFilter,   setStarFilter] = useState(false); // PC starred filter
  const [activeSession, setActiveSession] = useState(null);
  const [activeDate,    setActiveDate]    = useState(null); // YYYY-MM-DD
  const [pinnedModal,  setPinnedModal]= useState(false);
  const [topicReminders, setTopicReminders] = useState([]); // all pending reminders for this topic
  const [overdueModal, setOverdueModal] = useState(false);
  const [pendingFiles, setPending]    = useState([]);
  const [uploadQuality,setQuality]    = useState("hd");
  // WhatsApp-style: optimistic bubbles shown instantly while uploading
  const [optimisticItems, setOptimistic] = useState([]); // [{id, localUrl, type, fileName, caption}]
  const [isRecording,  setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const recordChunksRef  = useRef([]);
  const recordTimerRef   = useRef(null);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      recordChunksRef.current = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) recordChunksRef.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        clearInterval(recordTimerRef.current);
        const blob = new Blob(recordChunksRef.current, { type: mimeType });
        const ext = mimeType === "audio/webm" ? "webm" : "m4a";
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mimeType });
        setIsRecording(false);
        setRecordSeconds(0);
        if (blob.size > 0) handleFiles([file]);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => setRecordSeconds(s => s + 1), 1000);
    } catch (e) {
      showToast("❌ Microphone access denied or unavailable");
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
  };

  const cancelRecording = () => {
    if (mediaRecorderRef.current) {
      recordChunksRef.current = [];
      mediaRecorderRef.current.onstop = () => {
        mediaRecorderRef.current?.stream?.getTracks?.().forEach(t => t.stop());
      };
      mediaRecorderRef.current.stop();
    }
    clearInterval(recordTimerRef.current);
    setIsRecording(false);
    setRecordSeconds(0);
  };

  const fmtRecordTime = (s) => `${Math.floor(s/60)}:${(s%60).toString().padStart(2,"0")}`;
  const [selectedIds,  setSelected]   = useState(new Set());
  const [bulkDelModal, setBulkDel]   = useState(false);
  const [bulkMoveModal,setBulkMove]  = useState(false);
  const [bulkTagModal, setBulkTag]   = useState(false);
  const [bulkSessionModal, setBulkSession] = useState(false);
  const [inputPreview, setInputPreview] = useState(null);
  const [inputPreviewLoading, setInputPreviewLoading] = useState(false);
  const previewDebounceRef = useRef(null);
  const lastPreviewUrl = useRef(null);

  const bottomRef  = useRef(null);
  const fileRef    = useRef(null);

  const { containerRef: feedRef, pullProps, PullIndicator } = usePullToRefresh(() => {
    return new Promise(r => setTimeout(r, 600));
  });
  const textareaRef = useRef(null);
  const isFirst    = useRef(true);
  const selMode    = selectedIds.size > 0;

  const scrollToBottom = useCallback((behavior = "instant") => {
    let tries = 0;
    const attempt = () => {
      if (bottomRef.current) {
        bottomRef.current.scrollIntoView({ behavior, block: "end" });
        if (behavior === "instant") setTimeout(() => bottomRef.current?.scrollIntoView({ behavior:"instant", block:"end" }), 120);
      } else if (tries++ < 30) {
        requestAnimationFrame(attempt);
      }
    };
    requestAnimationFrame(attempt);
  }, []);

  const scrollToResource = useCallback(id => {
    let tries = 0;
    const go = () => {
      const el = document.getElementById(`res-${id}`);
      if (el) {
        el.scrollIntoView({ behavior:"smooth", block:"center" });
        el.style.transition = "background 0.4s";
        el.style.background = "var(--green-bg)";
        setTimeout(() => { el.style.background = ""; }, 1800);
      } else if (tries++ < 12) setTimeout(go, 200);
    };
    setTimeout(go, 80);
  }, []);

  // Fix #10: Real-time Firebase listener
  useEffect(() => {
    if (!uid||!topicId) return;
    isFirst.current = true;
    const q = query(collection(db,"users",uid,"topics",topicId,"resources"), orderBy("createdAt","asc"));
    return onSnapshot(q, snap => {
      const docs = snap.docs.map(d => ({ id:d.id, ...d.data() }));
      setResources(docs);
      setResLoad(false);

      setTimeout(() => {
        if (isFirst.current) {
          isFirst.current = false;
          const scrollTo = new URLSearchParams(location.search).get("scroll");
          if (scrollTo) scrollToResource(scrollTo);
          else scrollToBottom("instant");
        } else {
          if (snap.docChanges().some(c => c.type === "added")) scrollToBottom("smooth");
        }
      }, 50);
    });
  }, [topicId, uid, scrollToBottom, scrollToResource]);

  // Reminders belonging to this topic — powers the overdue banner under the header
  useEffect(() => {
    if (!uid || !topicId) return;
    const q = query(collection(db,"users",uid,"reminders"), where("topicId","==",topicId));
    return onSnapshot(q, snap => {
      setTopicReminders(snap.docs.map(d => ({ id:d.id, ...d.data() })).filter(r => r.status !== "done"));
    });
  }, [uid, topicId]);

  useEffect(() => {
    const id = new URLSearchParams(location.search).get("scroll");
    if (id) scrollToResource(id);
  }, [location.search, scrollToResource]);

  useEffect(() => {
  const trimmed = text.trim();
  const isUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://");
  if (!isUrl) { setInputPreview(null); setInputPreviewLoading(false); return; }
  if (trimmed === lastPreviewUrl.current) return;
  clearTimeout(previewDebounceRef.current);
  setInputPreviewLoading(true);
  previewDebounceRef.current = setTimeout(async () => {
    lastPreviewUrl.current = trimmed;
    try {
      const p = await getLinkPreview(trimmed);
      const domain = (() => { try { return new URL(trimmed).hostname.replace("www.",""); } catch { return ""; } })();
      let title = (p && !p.failed && p.title) ? p.title : domain;
      if (p?._ytVideoId) { const yt = await getYouTubeTitle(p._ytVideoId).catch(()=>null); if (yt) title = yt; }
      setInputPreview({ ...p, title, domain: p?.domain || domain });
    } catch {}
    setInputPreviewLoading(false);
  }, 700);
  return () => clearTimeout(previewDebounceRef.current);
}, [text]);
  useEffect(() => {
    const h = e => scrollToResource(e.detail.id);
    window.addEventListener("chatself:scrollTo", h);
    return () => window.removeEventListener("chatself:scrollTo", h);
  }, [scrollToResource]);

  // ── Fix: Android keyboard pushes input bar — use visualViewport ──────────────
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const offset = window.innerHeight - vv.height - vv.offsetTop;
      document.documentElement.style.setProperty("--vvp-bottom", `${Math.max(0, offset)}px`);
    };
    vv.addEventListener("resize", onResize);
    vv.addEventListener("scroll", onResize);
    onResize();
    return () => { vv.removeEventListener("resize", onResize); vv.removeEventListener("scroll", onResize); };
  }, []);

  // ── AI Summary + Quiz state ──────────────────────────────────────────────────
  const [aiModal, setAiModal]       = useState(null); // null | "summary" | "quiz" | "prep"
  const [prepSession, setPrepSession] = useState(null); // which session the current "prep" result is scoped to
  const [aiResult, setAiResult]     = useState("");
  const [aiLoading, setAiLoading]   = useState(false);
  const [aiQuizItems, setAiQuiz]    = useState([]); // [{q,options,answer,selected,revealed}]

  // ── Topic AI Chat state ──────────────────────────────────────────────────────
  const [chatOpen,     setChatOpen]   = useState(false);
  const [chatMsgs,     setChatMsgs]   = useState([]);
  const [chatInput,    setChatInput]  = useState("");
  const [chatLoading,  setChatLoading]= useState(false);
  const chatEndRef   = useRef(null);
  const chatInputRef = useRef(null);
  if (!window.__csGroqKeyCache) window.__csGroqKeyCache = {};
  const groqKeyRef        = useRef(window.__csGroqKeyCache.key || "");
  const pdfContextCacheRef = useRef("__NOT_LOADED__"); // cache built PDF context string per chat open
  const fileContextCacheRef = useRef("__NOT_LOADED__"); // cache built .docx/.txt context string per chat open
  const visionNoticeRef   = useRef(null); // topicId we've already shown the "Vision AI" toast for, so it doesn't repeat every message

  const runAi = async (mode, sessionLabel = null) => {
    // Grab Groq key from Firebase
    let groqKey = "";
    try {
      const snap = await getDoc(doc(db, "users", uid, "settings", "ai"));
      groqKey = snap.data()?.groqKey || "";
    } catch {}
    if (!groqKey) {
      showToast("⚠️ Add your Groq API key in the AI page first");
      navigate("/ai");
      return;
    }

    setAiModal(mode); setAiLoading(true); setAiResult(""); setAiQuiz([]);

    const topicNameDec = decodeURIComponent(topicName || "Topic");
    const scopedResources = sessionLabel ? resources.filter(r => r.sessionLabel === sessionLabel) : resources;
    const scopeLabel = sessionLabel ? ` — scoped to session "${sessionLabel}"` : "";

    // ── 1. Text notes & links ────────────────────────────────────────────────
    const tag = r => r.sessionLabel ? ` (${r.sessionLabel}${r.sessionDate?", "+r.sessionDate:""})` : "";
    const textPart = scopedResources
      .filter(r => r.type === "text" || r.type === "link")
      .slice(0, 50)
      .map(r => r.type === "text"
        ? `• [Note]${tag(r)} ${r.content}`
        : `• [Link]${tag(r)} ${r.linkTitle || r.content}`)
      .join("\n");

    // ── 2. Audio transcripts (if Whisper already saved ocrText/transcript) ──
    const audioTranscripts = scopedResources
      .filter(r => r.type === "audio" && (r.ocrText || r.transcript))
      .slice(0, 5)
      .map(r => `• [Voice note]${tag(r)} ${(r.ocrText || r.transcript || "").slice(0, 500)}`)
      .join("\n");

    // ── 3. PDF text — extract live from Cloudinary URLs ─────────────────────
    const pdfResources = scopedResources.filter(r => r.type === "pdf" && r.fileUrl).slice(0, 3);
    let pdfPart = "";
    if (pdfResources.length > 0) {
      showToast(`📄 Reading ${pdfResources.length} PDF${pdfResources.length > 1 ? "s" : ""}…`);
      const pdfTexts = await Promise.all(
        pdfResources.map(async r => {
          const text = await extractPdfText(r.fileUrl);
          return text ? `--- PDF: ${r.fileName}${tag(r)} ---\n${text}` : null;
        })
      );
      pdfPart = pdfTexts.filter(Boolean).join("\n\n");
    }

    // ── 3b. Generic files (.docx / .txt) — same idea as PDFs above ──────────
    const fileResources = scopedResources.filter(r => r.type === "file" && r.fileUrl).slice(0, 3);
    let filePart = "";
    if (fileResources.length > 0) {
      showToast(`📄 Reading ${fileResources.length} file${fileResources.length > 1 ? "s" : ""}…`);
      const fileTexts = await Promise.all(
        fileResources.map(async r => {
          const text = await extractFileText(r.fileUrl, r.fileName || "");
          return text ? `--- File: ${r.fileName}${tag(r)} ---\n${text}` : null;
        })
      );
      filePart = fileTexts.filter(Boolean).join("\n\n");
    }

    // ── 4. Images — vision, same as Topic Chat: capped to the most recent 4 ──
    const imageResources = scopedResources.filter(r => r.type === "image" && r.fileUrl).slice(-4);
    const useVision = imageResources.length > 0;

    // ── Combine all content ──────────────────────────────────────────────────
    const allContent = [textPart, audioTranscripts, pdfPart, filePart].filter(Boolean).join("\n\n");

    if (!allContent.trim() && !useVision) {
      showToast(sessionLabel ? `⚠️ No readable content in "${sessionLabel}" yet` : "⚠️ No readable content in this topic yet");
      setAiModal(null); setAiLoading(false); return;
    }

    // Show what we're sending
    const sourceList = [
      textPart && `${scopedResources.filter(r=>r.type==="text"||r.type==="link").length} notes`,
      audioTranscripts && `${scopedResources.filter(r=>r.type==="audio"&&(r.ocrText||r.transcript)).length} voice`,
      pdfPart && `${pdfResources.length} PDF`,
      filePart && `${fileResources.length} file${fileResources.length>1?"s":""}`,
      useVision && `${imageResources.length} image${imageResources.length>1?"s":""}`,
    ].filter(Boolean).join(", ");
    showToast(`✨ AI reading${scopeLabel}: ${sourceList}…`);

    const prompt = mode === "summary"
      ? `You are a helpful study assistant. The user has saved content in a topic called "${topicNameDec}"${scopeLabel}. Summarize it in clear structured markdown: key points, main themes, and 3 actionable takeaways. Be concise.${useVision ? " Some content is provided as images below — look at them directly." : ""}\n\nContent:\n${allContent || "(see attached images)"}`
      : mode === "prep"
      ? `You are a helpful exam-prep assistant. The user wants to prepare for "${sessionLabel}" in the topic "${topicNameDec}". Using ONLY the content below (and any attached images), produce a structured prep sheet in markdown with these sections:\n## Key Topics\n## Important Definitions & Concepts\n## Likely Exam Questions (5-8, with brief answers)\n## Quick Study Checklist\nBe thorough but concise. If the content seems incomplete for proper prep, mention what's missing.\n\nContent:\n${allContent || "(see attached images)"}`
      : `Generate exactly 5 multiple-choice quiz questions from the following content${useVision ? " and attached images" : ""} on "${topicNameDec}"${scopeLabel}. Return ONLY a valid JSON array, no markdown fences, no extra text:\n[\n  {"q":"question","options":["A","B","C","D"],"answer":0}\n]\n\nContent:\n${allContent || "(see attached images)"}`;

    const messageContent = useVision
      ? [
          { type: "text", text: prompt },
          ...imageResources.map(r => ({ type: "image_url", image_url: { url: r.fileUrl } })),
        ]
      : prompt;

    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: useVision ? GROQ_VISION_MODEL : "llama-3.3-70b-versatile",
          max_tokens: 1200,
          stream: mode !== "quiz",
          messages: [{ role: "user", content: messageContent }],
        }),
      });
      if (!res.ok) throw new Error("API error " + res.status);

      if (mode !== "quiz") {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const d = line.slice(6).trim();
            if (d === "[DONE]") break;
            try { const chunk = JSON.parse(d).choices?.[0]?.delta?.content || ""; setAiResult(r => r + chunk); } catch {}
          }
        }
      } else {
        const data = await res.json();
        const raw = data.choices?.[0]?.message?.content || "[]";
        const clean = raw.replace(/```json|```/g, "").trim();
        const parsed = JSON.parse(clean);
        setAiQuiz(parsed.map(item => ({ ...item, selected: null, revealed: false })));
      }
    } catch (e) {
      showToast("❌ AI failed: " + (e.message || "check your Groq key"));
      setAiModal(null);
    }
    setAiLoading(false);
  };

  // ── Topic AI Chat — send message with topic context ─────────────────────────
  const sendTopicChat = async () => {
    const msg = chatInput.trim();
    if (!msg || chatLoading) return;

    // Use cached key — only fetch from Firestore once per session
    if (!groqKeyRef.current) {
      try {
        const snap = await getDoc(doc(db, "users", uid, "settings", "ai"));
        groqKeyRef.current = snap.data()?.groqKey || "";
        window.__csGroqKeyCache.key = groqKeyRef.current;
      } catch {}
    }
    if (!groqKeyRef.current) { showToast("⚠️ Add Groq key in AI page first"); navigate("/ai"); return; }
    const groqKey = groqKeyRef.current;

    const topicNameDec = decodeURIComponent(topicName || "Topic");

    // ── 1. Build full topic context (same format as main AI) ──────────────────
const seenLinkUrls = new Set();
const dedupedResources = resources.filter(r => {
  if (r.type === "link") {
    const url = r.content || "";
    if (!url || seenLinkUrls.has(url)) return false;
    seenLinkUrls.add(url);
  }
  return true;
});
const allResources = dedupedResources;
let linkCounter = 0;
const sTag = r => r.sessionLabel ? ` [session: ${r.sessionLabel}${r.sessionDate?", "+r.sessionDate:""}]` : "";
const topicContext = dedupedResources.map((r, i) => {
  if (r.type === "text")  return `  ${i+1}. [note]${sTag(r)} ${r.content?.slice(0, 300) || ""}`;
  if (r.type === "link")  return `  ${i+1}. [link]${sTag(r)} [${r.linkTitle || r.content}](${r.content || ""})`;
  if (r.type === "image") return `  ${i+1}. [image]${sTag(r)} ${r.fileName || r.caption || ""}${r.ocrText ? " OCR: " + r.ocrText.slice(0,100) : ""}`;
  if (r.type === "pdf")   return `  ${i+1}. [pdf]${sTag(r)} ${r.fileName || ""}`;
  if (r.type === "audio") return `  ${i+1}. [audio]${sTag(r)} ${r.fileName || ""}`;
  if (r.type === "video") return `  ${i+1}. [video]${sTag(r)} ${r.fileName || ""}`;
  return `  ${i+1}. [${r.type}]${sTag(r)} ${r.fileName || r.content?.slice(0,60) || ""}`;
}).join("\n");

    // ── 2. PDF content — extract ONCE per chat session, then reuse ───────────
    const pdfResources = resources.filter(r => r.type === "pdf" && r.fileUrl).slice(0, 3);
    let pdfContext = "";
    if (pdfResources.length > 0) {
      if (pdfContextCacheRef.current === "__NOT_LOADED__") {
        // First message only — extract and cache
        showToast(`📄 PDF পড়ছি (${pdfResources.length}টি)… শুধু একবার`);
        const pdfTexts = await Promise.all(
          pdfResources.map(async r => {
            const text = await extractPdfText(r.fileUrl);
            return text ? `--- PDF: ${r.fileName} ---\n${text}` : null;
          })
        );
        pdfContextCacheRef.current = pdfTexts.filter(Boolean).join("\n\n");
      }
      pdfContext = pdfContextCacheRef.current;
    }

    // ── 2b. Generic files (.docx / .txt) — same idea, extracted once and cached ──
    const fileResourcesForChat = resources.filter(r => r.type === "file" && r.fileUrl).slice(0, 3);
    let fileContext = "";
    if (fileResourcesForChat.length > 0) {
      if (fileContextCacheRef.current === "__NOT_LOADED__") {
        showToast(`📄 ফাইল পড়ছি (${fileResourcesForChat.length}টি)… শুধু একবার`);
        const fileTexts = await Promise.all(
          fileResourcesForChat.map(async r => {
            const text = await extractFileText(r.fileUrl, r.fileName || "");
            return text ? `--- File: ${r.fileName} ---\n${text}` : null;
          })
        );
        fileContextCacheRef.current = fileTexts.filter(Boolean).join("\n\n");
      }
      fileContext = fileContextCacheRef.current;
    }

    // ── 3. Audio transcripts ───────────────────────────────────────────────────
    const audioTranscripts = resources
      .filter(r => r.type === "audio" && (r.ocrText || r.transcript))
      .slice(0, 5)
      .map(r => `• [Voice] ${(r.ocrText || r.transcript || "").slice(0, 400)}`)
      .join("\n");

    const imageCount = resources.filter(r => r.type === "image").length;
    const audioCount = resources.filter(r => r.type === "audio").length;

    // ── 4. Images — actually SHOW them to the AI (vision), not just filename/OCR ──
    // Capped to the most recent 4 to keep the request size + free-tier rate
    // limits reasonable. Cloudinary URLs are public, so we can pass them
    // straight through as image_url — no base64 conversion needed.
    const imageResourcesForVision = resources.filter(r => r.type === "image" && r.fileUrl).slice(-4);
    const useVision = imageResourcesForVision.length > 0;
    if (useVision && visionNoticeRef.current !== topicId) {
      visionNoticeRef.current = topicId;
      showToast(`🖼️ Vision AI দেখছে ${imageResourcesForVision.length}টা ছবি`);
    }

    const systemPrompt = `You are ChatSelf AI — a smart assistant built into the topic "${topicNameDec}".

IMPORTANT: You can see ALL ${dedupedResources.length} unique resources saved in this topic (duplicates removed). Use them to answer accurately.
COMPLETE RESOURCE LIST for "${topicNameDec}":
${topicContext || "  (no resources yet)"}${pdfContext ? `\n\nPDF CONTENT:\n${pdfContext}` : ""}${fileContext ? `\n\nFILE CONTENT:\n${fileContext}` : ""}${audioTranscripts ? `\n\nVOICE NOTE TRANSCRIPTS:\n${audioTranscripts}` : ""}${useVision ? `\n\nNOTE: The actual image files are attached below (vision) — look at them directly, don't just rely on filenames.` : ""}

RULES:
- Some resources are tagged "[session: NAME, DATE]" — this means the user organized it under that class/lecture/date. When the user asks about a specific session/date/class (e.g. "Lecture 1", "CT-01"), ONLY use resources tagged with that session.
- For [link] items, ALWAYS show the actual URL (the url: field above) — never write "[Link]" as a placeholder
- Answer directly from the resource list above — never say you cannot see the content
- Use markdown: **bold**, bullet lists, numbered lists
- Be concise unless the user asks for more detail
- Reply in the SAME language the user writes in (Bengali বা English)
- For link questions: list the real titles and real URLs from above
- For summary: summarize all content types (notes, links, files)
- For quiz: generate questions from notes and PDF content above`;

    const userMsg = { role: "user", content: msg }; // stays a plain string — this is what renders in the chat UI
    const newMsgs = [...chatMsgs, userMsg];
    setChatMsgs(newMsgs);
    setChatInput("");
    setChatLoading(true);
    if (chatInputRef.current) chatInputRef.current.style.height = "auto";
    setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);

    // Build the API-only message list — separate from newMsgs/chatMsgs (which
    // must stay plain strings for rendering). Only the CURRENT turn becomes a
    // multimodal content array, carrying the actual image bytes via image_url.
    const apiMessages = newMsgs.slice(-4).map(m => ({ role: m.role, content: m.content }));
    if (useVision) {
      apiMessages[apiMessages.length - 1] = {
        role: "user",
        content: [
          { type: "text", text: msg },
          ...imageResourcesForVision.map(r => ({ type: "image_url", image_url: { url: r.fileUrl } })),
        ],
      };
    }

    let aiText = "";
    try {
      // Retry up to 2 times on 429 rate limit (Groq free tier: 30 RPM)
      let res;
      for (let attempt = 0; attempt < 3; attempt++) {
        res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${groqKey}` },
          body: JSON.stringify({
            model: useVision ? GROQ_VISION_MODEL : "llama-3.1-8b-instant", // vision model only when images are actually attached — otherwise stick to the faster text model
            max_tokens: 500,
            stream: true,
            messages: [
              { role: "system", content: systemPrompt },
              ...apiMessages,
            ],
          }),
        });
        if (res.status === 429 || res.status === 413) {
          const wait = (attempt + 1) * 4000;
          showToast(`⏳ ${res.status === 413 ? "Content too large" : "Rate limit"} — ${wait/1000}s পরে retry…`);
          await new Promise(r => setTimeout(r, wait));
          continue;
        }
        break;
      }
      if (!res.ok) throw new Error("API error " + res.status);

      setChatMsgs(prev => [...prev, { role: "assistant", content: "" }]);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n"); buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const d = line.slice(6).trim();
          if (d === "[DONE]") break;
          try {
            const chunk = JSON.parse(d).choices?.[0]?.delta?.content || "";
            aiText += chunk;
            setChatMsgs(prev => { const u = [...prev]; u[u.length-1] = { role:"assistant", content: aiText }; return u; });
            chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
          } catch {}
        }
      }
    } catch (e) {
      showToast("❌ AI failed: " + (e.message || "check Groq key"));
      setChatMsgs(prev => prev.slice(0, -1));
    }
    setChatLoading(false);
  };

  const updateMeta = async preview => {
    try {
      await updateDoc(doc(db,"users",uid,"topics",topicId), {
        lastPreview:preview, updatedAt:serverTimestamp(), resourceCount:increment(1)
      });
    } catch {}
  };

  // ── Send text/link ──────────────────────────────────────────────────────────
  const sendText = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    flushSync(() => setText(""));
    setInputPreview(null);
    lastPreviewUrl.current = null;
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.setSelectionRange(0, 0);
    }
    const isLink = trimmed.startsWith("http://")||trimmed.startsWith("https://");
    if (isLink) {
      const ref = await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type:"link", content:trimmed,
        linkTitle:(()=>{try{return new URL(trimmed).hostname.replace("www.","");}catch{return trimmed;}})() || trimmed,
        linkDescription:"", linkImage:"",
        linkDomain:(()=>{try{return new URL(trimmed).hostname.replace("www.","")}catch{return ""}})(),
        linkPreviewDone:false,
        isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
      });
      await updateMeta("🔗 "+trimmed.slice(0,40));
      // Fix #1: Reliable preview that always marks done
      // Fire and forget — getLinkPreview always resolves (never rejects)
      getLinkPreview(trimmed).then(async p => {
        const domainFallback = (()=>{ try { return new URL(trimmed).hostname.replace("www.",""); } catch { return trimmed; } })();
        let title = (p && !p.failed && p.title) ? p.title : domainFallback;

        // Upgrade YouTube title with real video name via oEmbed (no API key)
        if (p?._ytVideoId) {
          const ytTitle = await getYouTubeTitle(p._ytVideoId).catch(() => null);
          if (ytTitle) title = ytTitle;
        }

        await updateDoc(doc(db,"users",uid,"topics",topicId,"resources",ref.id), {
          linkTitle:       title,
          linkDescription: p?.description || "",
          linkImage:       p?.image || "",
          linkDomain:      p?.domain || domainFallback,
          linkPreviewDone: true,
        });
      }).catch(() =>
        updateDoc(doc(db,"users",uid,"topics",topicId,"resources",ref.id), {
          linkPreviewDone: true,
          linkTitle: (()=>{ try { return new URL(trimmed).hostname.replace("www.",""); } catch { return trimmed; } })(),
        }).catch(() => {})
      );
    } else {
      await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type:"text", content:trimmed, isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
      });
      await updateMeta(trimmed.slice(0,50));
    }
  };

  // Fix #2/#3: Upload — supports audio formats, uses 'raw' type for audio (Cloudinary)
  const doUpload = useCallback(async (file, caption="", idx=0, total=1, quality=uploadQuality) => {
    if (!file) return;
    const f = await fixFile(file);

    const isDuplicate = resources.some(r =>
      r.fileName === f.name && Math.abs((r.fileSize||0) - f.size) < 1024
    );
    if (isDuplicate) {
      const proceed = await new Promise(resolve => {
        const overlay = document.createElement("div");
        overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);backdrop-filter:blur(6px);display:flex;align-items:flex-end;justify-content:center;z-index:9999;";
        overlay.innerHTML = `<div style="background:var(--bg);border-radius:24px 24px 0 0;padding:22px 18px 32px;width:100%;max-width:480px;border-top:1px solid var(--border);">
          <div style="width:36px;height:4px;background:var(--border2);border-radius:2px;margin:0 auto 18px;"></div>
          <div style="text-align:center;margin-bottom:20px;">
            <div style="font-size:32px;margin-bottom:10px;">📄</div>
            <p style="font-size:16px;font-weight:800;color:var(--text);margin-bottom:6px;">Duplicate File</p>
            <p style="font-size:13px;color:var(--text3);line-height:1.5;">"${f.name}" already exists in this topic.</p>
          </div>
          <div style="display:flex;gap:10px;">
            <button id="cs-dup-cancel" style="flex:1;padding:13px;border:1.5px solid var(--border);border-radius:12px;font-size:14px;font-weight:600;color:var(--text2);background:transparent;cursor:pointer;">Cancel</button>
            <button id="cs-dup-ok" style="flex:1;padding:13px;border:none;border-radius:12px;font-size:14px;font-weight:700;color:#fff;background:var(--green);cursor:pointer;">Upload Anyway</button>
          </div>
        </div>`;
        document.body.appendChild(overlay);
        overlay.querySelector("#cs-dup-ok").onclick = () => { document.body.removeChild(overlay); resolve(true); };
        overlay.querySelector("#cs-dup-cancel").onclick = () => { document.body.removeChild(overlay); resolve(false); };
      });
      if (!proceed) return;
    }
const isImageFile = f.type.startsWith("image/");
    const maxSizeMb = isImageFile ? 10 : 100; // Cloudinary free plan limits: images 10MB, video/raw 100MB
    if (f.size > maxSizeMb * 1024 * 1024) {
      showToast(`❌ File too large (max ${maxSizeMb}MB for ${isImageFile ? "images" : "this file type"})`);
      return;
    }
    setUploading(true);
    setProgress(10);
    setLabel(total>1?`Uploading ${idx+1}/${total}...`:"Uploading...");

    // WhatsApp-style: show instant local preview bubble in chat immediately
    const isImage = f.type.startsWith("image/");
    const isPdf   = f.type === "application/pdf";
    const isVideo = f.type.startsWith("video/");
    const isAudio = f.type.startsWith("audio/");
    const localUrl = isImage || isVideo ? URL.createObjectURL(f) : null;
    const tempId = `temp_${Date.now()}_${idx}`;
    if (total === 1 || idx === 0) {
      setOptimistic(prev => [...prev, {
        id: tempId, localUrl, type: isImage?"image":isPdf?"pdf":isVideo?"video":isAudio?"audio":"file",
        fileName: f.name, fileSize: f.size, caption: caption||"", uploading: true,
      }]);
      scrollToBottom("smooth");
    }

    try {
      const { cloudName, uploadPreset } = await getStorageConfig(uid);
      const cloudinaryType = isImage ? "image" : isVideo ? "video" : "raw";
      const finalFile = isImage&&quality==="compressed" ? await compressImage(f) : f;
      const url = `https://api.cloudinary.com/v1_1/${cloudName}/${cloudinaryType}/upload`;
      const fd = new FormData();
      fd.append("file", finalFile);
      fd.append("upload_preset", uploadPreset);
      if (isImage&&quality==="hd") fd.append("quality","auto:best");
      setProgress(30);
      const res = await fetch(url, {method:"POST", body:fd});
      setProgress(80);
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error?.message||`HTTP ${res.status}`);
      const data = await res.json();
      setProgress(100);
      // Remove optimistic bubble — real one will come via onSnapshot
      setOptimistic(prev => prev.filter(o => o.id !== tempId));
      if (localUrl) URL.revokeObjectURL(localUrl);
      // Fix #2/#3: Save audio with correct type
      await addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
        type:isImage?"image":isPdf?"pdf":isVideo?"video":isAudio?"audio":"file",
        fileUrl:data.secure_url, fileName:f.name, fileSize:f.size,
        caption:caption||"",
        isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
      });
      await updateMeta(isImage?"📷 Image":isVideo?"🎬 "+f.name:isAudio?"🎵 "+f.name:"📄 "+f.name);
      if ("caches" in window) {
        caches.open("cloudinary-cache").then(c => c.add(data.secure_url).catch(()=>{})).catch(()=>{});
      }
      if (total===1) showToast("✅ Uploaded!");
    } catch(e) {
      setOptimistic(prev => prev.filter(o => o.id !== tempId));
      if (localUrl) URL.revokeObjectURL(localUrl);
      showToast("❌ "+(e.message||"Upload failed"));
    }
    setProgress(0);
    if (idx===total-1) {
      setUploading(false);
      setLabel("");
      if (total>1) showToast(`✅ ${total} files uploaded!`);
    }
  }, [uid, topicId, uploadQuality]);

  // Fix #7: Batch upload keeps files visually grouped (same timestamp, gallery style)
  const doUploadBatch = useCallback(async (files, caption="", quality=uploadQuality) => {
    if (!files || files.length === 0) return;
    if (files.length === 1) { await doUpload(files[0], caption, 0, 1, quality); return; }

    setUploading(true);
    setProgress(10);
    setLabel(`Uploading ${files.length} files...`);

    try {
      const { cloudName, uploadPreset } = await getStorageConfig(uid);
      const results = await Promise.allSettled(files.map(async (rawFile) => {
        const f = await fixFile(rawFile);
        const isImage = f.type.startsWith("image/");
        const isPdf   = f.type === "application/pdf";
        const isVideo = f.type.startsWith("video/");
        const isAudio = f.type.startsWith("audio/");
        const cloudinaryType = isImage ? "image" : isVideo ? "video" : "raw";
        const finalFile = isImage && quality==="compressed" ? await compressImage(f) : f;
        const fd = new FormData();
        fd.append("file", finalFile);
        fd.append("upload_preset", uploadPreset);
        if (isImage && quality==="hd") fd.append("quality","auto:best");
        const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${cloudinaryType}/upload`, { method:"POST", body:fd });
        if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error?.message || `HTTP ${res.status}`);
        const data = await res.json();
        return {
          type: isImage?"image":isPdf?"pdf":isVideo?"video":isAudio?"audio":"file",
          fileUrl: data.secure_url, fileName: f.name, fileSize: f.size, isImage,
        };
      }));

      const uploaded = results.filter(r => r.status === "fulfilled").map(r => r.value);
      const failedCount = results.length - uploaded.length;

      setProgress(70);

      if (uploaded.length > 0) {
        // Fix #7: Write with same groupId and same timestamp for gallery grouping
        const groupId = `group_${Date.now()}`;
        await Promise.all(uploaded.map((u, i) =>
          addDoc(collection(db,"users",uid,"topics",topicId,"resources"), {
            type: u.type, fileUrl: u.fileUrl, fileName: u.fileName, fileSize: u.fileSize,
            caption: caption||"",
            groupId,          // Fix #7: group identifier
            groupCount: uploaded.length,
            isStarred:false, isPinned:false, tags:[], createdAt:serverTimestamp(),
          })
        ));

        setProgress(100);
        await updateDoc(doc(db,"users",uid,"topics",topicId), {
          lastPreview: `📎 ${uploaded.length} files`,
          updatedAt: serverTimestamp(),
          resourceCount: increment(uploaded.length),
        });

        if ("caches" in window) {
          caches.open("cloudinary-cache").then(c => {
            uploaded.forEach(u => c.add(u.fileUrl).catch(()=>{}));
          }).catch(()=>{});
        }
      }

      if (failedCount === 0) {
        showToast(`✅ ${uploaded.length} files uploaded!`);
      } else if (uploaded.length === 0) {
        showToast(`❌ Upload failed for all ${failedCount} file(s)`);
      } else {
        showToast(`⚠️ ${uploaded.length} uploaded, ${failedCount} failed`);
      }
    } catch(e) {
      showToast("❌ "+(e.message||"Upload failed"));
    }
    setProgress(0);
    setUploading(false);
    setLabel("");
  }, [uid, topicId, uploadQuality, doUpload]);

  const handleFiles = async rawFiles => {
    if (!rawFiles||rawFiles.length===0) return;
    const fixed = await Promise.all(Array.from(rawFiles).map(fixFile));
    setPending(fixed);
  };

  const handlePaste = e => {
    const items = e.clipboardData?.items||[];
    for (const item of items) {
      if (item.type.startsWith("image/")) { e.preventDefault(); handleFiles([item.getAsFile()]); return; }
    }
  };

  const [pendingDeleteIds, setPendingDelete] = useState(new Set());

  const deleteResources = async ids => {
    const isSingle = ids.length === 1;
    if (isSingle) {
      const deleted = resources.find(r => r.id === ids[0]);
      const undoTimer = { cancelled: false };
      setPendingDelete(prev => new Set([...prev, ids[0]]));
      setSelected(new Set());
      showToast(
        `🗑️ Deleted${deleted?.fileName ? " " + deleted.fileName.slice(0, 20) : ""}`,
        4000,
        { label: "Undo", onClick: () => { undoTimer.cancelled = true; } }
      );
      await new Promise(r => setTimeout(r, 4200));
      if (undoTimer.cancelled) {
        setPendingDelete(prev => { const n = new Set(prev); n.delete(ids[0]); return n; });
        showToast("↩️ Restored!");
        return;
      }
      setPendingDelete(prev => { const n = new Set(prev); n.delete(ids[0]); return n; });
    }

    for (const id of ids) {
      await deleteDoc(doc(db,"users",uid,"topics",topicId,"resources",id));
      await updateDoc(doc(db,"users",uid,"topics",topicId), {resourceCount:increment(-1), updatedAt:serverTimestamp()});
    }
    if (!isSingle) showToast(`🗑️ Deleted ${ids.length} items`);
    setSelected(new Set());
  };

  const toggleSel = id => setSelected(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const copySelected = () => {
    const txt = resources.filter(r=>selectedIds.has(r.id))
      .map(r=>r.type==="text"||r.type==="link"?r.content:r.fileUrl||r.fileName||"")
      .filter(Boolean).join("\n");
    navigator.clipboard.writeText(txt);
    showToast("📋 Copied!"); setSelected(new Set());
  };

  const shareSelected = async () => {
    const txt = resources.filter(r=>selectedIds.has(r.id))
      .map(r=>r.type==="text"||r.type==="link"?r.content:r.fileUrl||r.fileName||"")
      .filter(Boolean).join("\n");
    if (navigator.share&&txt) { try{await navigator.share({text:txt})}catch{} }
    else { navigator.clipboard.writeText(txt); showToast("📋 Copied!"); }
    setSelected(new Set());
  };

  const bulkAddTag = async (tag) => {
    const ids = [...selectedIds];
    await Promise.all(ids.map(id => {
      const res = resources.find(r=>r.id===id);
      if (!res) return;
      const tags = [...new Set([...(res.tags||[]), tag])];
      return updateDoc(doc(db,"users",uid,"topics",topicId,"resources",id), { tags });
    }));
    showToast(`🏷️ Tag added to ${ids.length} item${ids.length>1?"s":""}`);
    setSelected(new Set());
    setBulkTag(false);
  };

  const bulkSetSession = async (label, date) => {
    const ids = [...selectedIds];
    await Promise.all(ids.map(id =>
      updateDoc(doc(db,"users",uid,"topics",topicId,"resources",id), { sessionLabel: label, sessionDate: date })
    ));
    showToast(`🗓️ Labeled ${ids.length} item${ids.length>1?"s":""} "${label}"`);
    setSelected(new Set());
    setBulkSession(false);
  };

 const handleBack = () => {
  if (selMode) { setSelected(new Set()); return; }
  navigate("/", { replace: true });
};

  const allTags = [...new Set(resources.flatMap(r=>r.tags||[]))];
  const allSessions = [...new Set(resources.map(r=>r.sessionLabel).filter(Boolean))];
  const allClassLabels = [...new Set(resources.map(r=>r.classLabel).filter(Boolean))];
  const filtered = resources.filter(r =>
    (!activeTag || r.tags?.includes(activeTag)) &&
    (!starFilter || r.isStarred) &&
    (!activeSession || r.sessionLabel === activeSession) &&
    (!activeDate || dateKey(r.createdAt) === activeDate)
  );
  const visible  = filtered.filter(r => !pendingDeleteIds.has(r.id));
  const sorted   = [...visible.filter(r=>r.isPinned), ...visible.filter(r=>!r.isPinned)];

  // Fix #7: Collapse consecutive same-groupId resources into group rows
  const renderable = (() => {
    const rows = [];
    let i = 0;
    while (i < sorted.length) {
      const r = sorted[i];
      if (r.groupId) {
        // Collect all consecutive items sharing this groupId
        const grp = [r];
        let j = i + 1;
        while (j < sorted.length && sorted[j].groupId === r.groupId) {
          grp.push(sorted[j]); j++;
        }
        rows.push({ type:"group", id:r.groupId, items:grp });
        i = j;
      } else {
        rows.push({ type:"single", id:r.id, res:r });
        i++;
      }
    }
    // Insert a date divider whenever the calendar day changes
    const withDividers = [];
    let lastKey = null;
    for (const row of rows) {
      const ts = row.type==="group" ? row.items[0].createdAt : row.res.createdAt;
      const key = dateKey(ts);
      if (key !== lastKey) {
        withDividers.push({ type:"divider", id:`div-${key}-${withDividers.length}`, key, label: dateLabel(ts) });
        lastKey = key;
      }
      withDividers.push(row);
    }
    return withDividers;
  })();
  const pinned   = resources.filter(r=>r.isPinned);
  // Collapse multiple pinned files that belong to the same gallery group into
  // ONE entry (like a single chat bubble) instead of listing each file
  // separately — a group only has one scrollable anchor (res-{groupId}) anyway.
  const pinnedEntries = (() => {
    const groups = new Map(); // groupId -> entry
    const out = [];
    for (const r of pinned) {
      if (r.groupId) {
        if (groups.has(r.groupId)) groups.get(r.groupId).count++;
        else {
          const entry = { id: r.groupId, isGroup: true, groupId: r.groupId, count: 1 };
          groups.set(r.groupId, entry);
          out.push(entry);
        }
      } else {
        out.push({ id: r.id, isGroup: false, res: r });
      }
    }
    return out;
  })();
  const overdueHere = topicReminders
    .filter(r => r.dueAt && new Date(r.dueAt) <= new Date())
    .sort((a,b) => new Date(a.dueAt) - new Date(b.dueAt));
  const markDoneHere = async (id) => {
    await markReminderDone(uid, id);
    showToast("✅ Marked done");
  };

  const allImagesFlat = renderable.flatMap(row => {
  if (row.type === "group") return row.items.filter(r => r.type === "image" || r.type === "video");
  if (row.res?.type === "image" || row.res?.type === "video") return [row.res];
  return [];
});
  const name  = decodeURIComponent(topicName||"Topic");
  const emoji = decodeURIComponent(topicEmoji||"📚");
  const bg    = decodeURIComponent(topicBg||"#E1F5EE");
  const goInfo = () => navigate(`/topic-info/${topicId}/${encodeURIComponent(name)}/${encodeURIComponent(emoji)}/${encodeURIComponent(bg)}`);

  return (
   <div className="topic-page"
      onDrop={e=>{e.preventDefault();handleFiles(e.dataTransfer.files)}}
      onDragOver={e=>e.preventDefault()}
      style={{
        display:"flex", flexDirection:"column",
        overflow:"hidden",
        position:"fixed",
        top:0, bottom:0,
        left:"50%",
        transform:"translateX(-50%)",
        width:"100%", maxWidth:480,
      }}
    >
      <div className="topic-header" style={{ flexShrink:0, position:"relative", zIndex:10 }}>
        <button className="btn-icon" onClick={handleBack}>
          {selMode
            ? <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            : <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
          }
        </button>
        <div className="topic-avatar-sm" style={{background:bg}} onClick={selMode?undefined:goInfo} role="button">{emoji}</div>
        <div className="topic-header-info" onClick={selMode?undefined:goInfo} style={{cursor:selMode?"default":"pointer", userSelect:"none", WebkitUserSelect:"none"}}>
          {selMode ? <p>{selectedIds.size} selected</p> : <><p>{name}</p><span>{resources.length} resources</span></>}
        </div>
        {!selMode && (
          <button className="btn-icon" onClick={() => setAiModal("menu")} title="AI tools" style={{fontSize:17}}>
            ✨
          </button>
        )}
        <button className="btn-icon" onClick={selMode?undefined:goInfo}>
          {!selMode && <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>}
        </button>
      </div>

      {overdueHere.length > 0 && (
        <div className="pinned-bar" style={{background:"var(--red-bg)"}}>
          <span className="pinned-icon">⚠️</span>
          <div className="pinned-text" style={{cursor:"pointer"}}
            onClick={()=>{
              if (overdueHere.length === 1) scrollToResource(overdueHere[0].scrollId || overdueHere[0].resourceId);
              else setOverdueModal(true);
            }}>
            {overdueHere.length === 1 ? (
              <p style={{color:"var(--red)"}}>Overdue: "{overdueHere[0].text}"</p>
            ) : (
              <p style={{color:"var(--red)"}}>{overdueHere.length} reminders overdue in this topic</p>
            )}
            {overdueHere.length === 1 && overdueHere[0].resourceCaption && (
              <span>{overdueHere[0].resourceCaption}</span>
            )}
          </div>
          {overdueHere.length === 1 ? (
            <button onClick={()=>markDoneHere(overdueHere[0].id)} title="Mark done"
              style={{flexShrink:0,width:28,height:28,borderRadius:9,border:"1.5px solid var(--red)",
                background:"transparent",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--red)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--red)" strokeWidth="2" strokeLinecap="round" style={{cursor:"pointer"}} onClick={()=>setOverdueModal(true)}><polyline points="9 18 15 12 9 6"/></svg>
          )}
        </div>
      )}

      {(allTags.length > 0 || allSessions.length > 0 || resources.some(r => r.isStarred)) && (
        <div className="tag-bar">
          <span className={`tag-pill${!activeTag && !starFilter && !activeSession ? " active" : ""}`}
            onClick={() => { setActiveTag(null); setStarFilter(false); setActiveSession(null); setActiveDate(null); }}>All</span>
          {/* Starred filter */}
          {resources.some(r => r.isStarred) && (
            <span
              className={`tag-pill${starFilter ? " active" : ""}`}
              onClick={() => { setStarFilter(s => !s); setActiveTag(null); setActiveSession(null); }}
              style={{ display:"flex", alignItems:"center", gap:4 }}
            >
              <svg viewBox="0 0 24 24" width="12" height="12"
                fill={starFilter ? "currentColor" : "none"}
                stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
              </svg>
              Starred
            </span>
          )}
          {allSessions.map(s => (
            <span key={`session-${s}`} className={`tag-pill${activeSession===s ? " active" : ""}`}
              onClick={() => { setActiveSession(activeSession===s?null:s); setActiveTag(null); setStarFilter(false); }}>🗓️ {s}</span>
          ))}
          {allTags.map(tag => (
            <span key={tag} className={`tag-pill${activeTag===tag ? " active" : ""}`}
              onClick={() => { setActiveTag(activeTag===tag?null:tag); setStarFilter(false); setActiveSession(null); }}>{tag}</span>
          ))}
        </div>
      )}

      {pinnedEntries.length>0 && (
        <div className="pinned-bar" onClick={()=>setPinnedModal(true)}>
          <span className="pinned-icon">📌</span>
          <div className="pinned-text">
            <p>{pinnedEntries.length} pinned message{pinnedEntries.length>1?"s":""}</p>
            <span>{pinnedEntries[0]?.isGroup ? `${pinnedEntries[0].count} file${pinnedEntries[0].count>1?"s":""} in a group` : (pinnedEntries[0]?.res?.content||pinnedEntries[0]?.res?.fileName||"Pinned resource")}</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
        </div>
      )}

      <div className="msg-feed" ref={feedRef} style={{paddingBottom:selMode?"80px":"16px", position:"relative", flex:1, overflowY:"auto", minHeight:0}} {...pullProps}>
        <PullIndicator/>
        {resourcesLoading && <ResourceSkeletonList count={4}/>}
        {!resourcesLoading && sorted.length===0 && (
          <div className="empty-chat">
            <div className="empty-chat-icon">{emoji}</div>
            <p>{starFilter ? "No starred resources" : activeSession ? `No resources in "${activeSession}"` : activeTag ? `No resources with "${activeTag}"` : activeDate ? "Nothing saved on this date" : "Save anything here"}</p>
            <small>{!activeTag && !starFilter && !activeSession && !activeDate && "Notes, links, images, PDFs, audio — just type or attach"}</small>
          </div>
        )}
        {!resourcesLoading && renderable.map(row => {
          if (row.type === "divider") return (
            <div key={row.id} onClick={()=>setActiveDate(activeDate===row.key ? null : row.key)}
              style={{display:"flex",justifyContent:"center",margin:"10px 0",cursor:"pointer"}}>
              <span style={{
                fontSize:11.5,fontWeight:700,padding:"5px 14px",borderRadius:20,
                background: activeDate===row.key ? "var(--green)" : "var(--bg3)",
                color: activeDate===row.key ? "#fff" : "var(--text3)",
              }}>{row.label}{activeDate===row.key ? " ✕" : ""}</span>
            </div>
          );
          if (row.type === "group") return (
            <div key={row.id} id={`res-${row.id}`} style={{display:"flex",flexDirection:"column",alignItems:"flex-end"}}>
              <GroupBubble
  items={row.items}
  topicId={topicId} uid={uid}
  topicName={topicName} topicEmoji={topicEmoji} topicBg={topicBg}
  onDelete={deleteResources}
  selectedIds={selectedIds}
  onSelect={toggleSel}
  selectionMode={selMode}
  allImagesFlat={allImagesFlat}
  allSessions={allSessions}
  allClassLabels={allClassLabels}
  topicReminders={topicReminders}
/>
            </div>
          );
          const r = row.res;
          return (
            <div key={r.id} id={`res-${r.id}`} style={{display:"flex",flexDirection:"column",position:"relative"}}>
              <ResourceBubble res={r} topicId={topicId} uid={uid}
                topicName={topicName} topicEmoji={topicEmoji} topicBg={topicBg}
                allSessions={allSessions} allClassLabels={allClassLabels}
                onDelete={deleteResources} isSelected={selectedIds.has(r.id)}
                onSelect={toggleSel} selectionMode={selMode}
                allImages={allImagesFlat}
                topicReminders={topicReminders}
              />
            </div>
          );
        })}

        {/* WhatsApp-style: instant optimistic preview bubbles while uploading */}
        {optimisticItems.map(item => (
          <div key={item.id} style={{ alignSelf:"flex-end", maxWidth:"84%", margin:"2px 8px", opacity:0.75, position:"relative" }}>
            <div className="bubble" style={{ borderRadius:18, borderBottomRightRadius:4, overflow:"hidden" }}>
              {item.type==="image" && item.localUrl && (
                <img src={item.localUrl} alt="" style={{ maxWidth:220, maxHeight:220, width:"100%", objectFit:"cover", borderRadius:12, display:"block" }}/>
              )}
              {item.type==="video" && item.localUrl && (
                <video src={item.localUrl} preload="metadata" style={{ maxWidth:240, maxHeight:200, borderRadius:12, display:"block", background:"#000" }}/>
              )}
              {(item.type==="pdf"||item.type==="audio"||item.type==="file") && (
                <div style={{ display:"flex", alignItems:"center", gap:12, padding:"10px 14px", minWidth:180 }}>
                  <div style={{ width:40, height:40, borderRadius:10, background:item.type==="pdf"?"var(--red-bg)":item.type==="audio"?"var(--purple-bg)":"var(--bg3)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>
                    {item.type==="pdf"?"📕":item.type==="audio"?"🎵":"📄"}
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontSize:12, fontWeight:600, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{item.fileName}</p>
                    <p style={{ fontSize:10, color:"var(--text3)" }}>{item.fileSize?(item.fileSize/1024/1024).toFixed(1)+" MB":""}</p>
                  </div>
                </div>
              )}
              {item.caption && <p className="bubble-caption" style={{ padding:"4px 10px 6px" }}>{item.caption}</p>}
            </div>
            {/* Uploading spinner overlay */}
            <div style={{ position:"absolute", bottom:10, right:10, width:22, height:22, borderRadius:"50%", background:"rgba(0,0,0,0.45)", display:"flex", alignItems:"center", justifyContent:"center" }}>
              <div style={{ width:13, height:13, borderRadius:"50%", border:"2px solid rgba(255,255,255,0.4)", borderTopColor:"#fff", animation:"spin 0.7s linear infinite" }}/>
            </div>
          </div>
        ))}

        {uploading && optimisticItems.length === 0 && (
          <div className="upload-bubble">
            <p style={{fontSize:13,color:"var(--text)",fontWeight:500}}>{uploadLabel||"Uploading..."} {uploadProgress}%</p>
            <div className="upload-track"><div className="upload-fill" style={{width:`${uploadProgress}%`}}/></div>
          </div>
        )}
        <div ref={bottomRef}/>
      </div>

        {(inputPreview || inputPreviewLoading) && !selMode && (
  <div style={{
    margin:"0 10px 6px", borderRadius:14,
    background:"var(--glass)", backdropFilter:"blur(16px)",
    border:"1px solid var(--glass-border)",
    overflow:"hidden", boxShadow:"var(--bubble-shadow)",
    animation:"fadeIn 0.2s ease",
  }}>
    {inputPreviewLoading && (
      <div style={{display:"flex",alignItems:"center",gap:8,padding:"10px 12px"}}>
        <div style={{width:11,height:11,borderRadius:"50%",border:"2px solid var(--border2)",borderTopColor:"var(--accent)",animation:"spin 0.7s linear infinite",flexShrink:0}}/>
        <span style={{fontSize:12,color:"var(--text3)"}}>Fetching preview…</span>
      </div>
    )}
    {inputPreview && !inputPreviewLoading && (
      <div style={{display:"flex",gap:10,padding:"10px 12px",alignItems:"center"}}>
        {inputPreview.image && (
          <img src={inputPreview.image} alt=""
            style={{width:52,height:52,borderRadius:10,objectFit:"cover",flexShrink:0}}
            onError={e=>e.target.style.display="none"}
          />
        )}
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:3}}>
            <span style={{fontSize:10,fontWeight:700,color:"var(--accent)"}}>🔗 {inputPreview.domain}</span>
          </div>
          <p style={{fontSize:13,fontWeight:700,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{inputPreview.title}</p>
          {inputPreview.description && (
            <p style={{fontSize:11,color:"var(--text3)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",marginTop:2}}>{inputPreview.description}</p>
          )}
        </div>
        <button onClick={()=>{setInputPreview(null);lastPreviewUrl.current=null;}}
          style={{background:"none",border:"none",color:"var(--text3)",fontSize:16,cursor:"pointer",padding:4,flexShrink:0}}>✕</button>
      </div>
    )}
  </div>
)}
      {!selMode && isRecording && (
        <div style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 14px", background:"var(--red-bg)", borderTop:"1px solid var(--border)" }}>
          <div style={{ width:10, height:10, borderRadius:"50%", background:"var(--red)", animation:"pulse 1s ease infinite", flexShrink:0 }}/>
          <span style={{ fontSize:14, fontWeight:700, color:"var(--red)", flex:1 }}>Recording… {fmtRecordTime(recordSeconds)}</span>
          <button onClick={cancelRecording} style={{ padding:"7px 14px", border:"1px solid var(--border)", borderRadius:10, background:"transparent", color:"var(--text2)", fontSize:13, fontWeight:600, cursor:"pointer" }}>Cancel</button>
          <button onClick={stopRecording} style={{ padding:"7px 16px", border:"none", borderRadius:10, background:"var(--red)", color:"#fff", fontSize:13, fontWeight:700, cursor:"pointer" }}>Stop & Send</button>
        </div>
      )}
      {!selMode && (
        <div className="chat-input-bar" onFocus={() => {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior:"smooth", block:"end" }), 350);
        }}>
          <button className="btn-icon" onClick={()=>fileRef.current?.click()} title="Attach file">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
            </svg>
          </button>
          <button className="btn-icon" onClick={startRecording} title="Record voice note" disabled={!text.trim() ? false : true} style={{ display: text.trim() ? "none" : "flex" }}>
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" y1="19" x2="12" y2="23"/>
              <line x1="8" y1="23" x2="16" y2="23"/>
            </svg>
          </button>
          <div className="chat-input-wrap">
          <textarea ref={textareaRef} className="chat-input"
              placeholder="Note, link, or paste image..."
              value={text} rows={1}
              onFocus={() => {
                setTimeout(() => {
                  bottomRef.current?.scrollIntoView({ behavior:"smooth", block:"end" });
                }, 400);
              }}
              autoComplete="off" autoCorrect="off" autoCapitalize="sentences"
              spellCheck="false" enterKeyHint="send" inputMode="text"
              onChange={e=>{
                setText(e.target.value);
                e.target.style.height="auto";
                e.target.style.height=Math.min(e.target.scrollHeight,120)+"px";
              }}
              onKeyDown={e=>{ if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendText();} }}
              onPaste={handlePaste}
            />
          </div>
          <button className="send-btn" onClick={sendText} disabled={!text.trim()||uploading}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
          {/* Fix #2: Accept audio formats explicitly */}
          <input ref={fileRef} type="file" style={{display:"none"}}
            accept="image/*,audio/*,video/*,application/pdf,.doc,.docx,.txt,.zip"
            multiple
            onChange={e=>{const f=Array.from(e.target.files||[]);e.target.value="";handleFiles(f);}}
          />
        </div>
      )}

      {selMode && (
        <SelectionBar
          selected={selectedIds.size}
          onCopy={copySelected}
          onDelete={()=>setBulkDel(true)}
          onShare={shareSelected}
          onMove={()=>setBulkMove(true)}
          onTag={()=>setBulkTag(true)}
          onSession={()=>setBulkSession(true)}
          onClear={()=>setSelected(new Set())}
        />
      )}

      {pendingFiles.length>0 && (
        <MultiPreview
          files={pendingFiles}
          quality={uploadQuality}
          onQualityChange={setQuality}
          onRemove={i=>setPending(prev=>prev.filter((_,j)=>j!==i))}
          onSend={async caption=>{
            const files=[...pendingFiles];
            setPending([]);
            await doUploadBatch(files, caption, uploadQuality);
          }}
          onCancel={()=>setPending([])}
        />
      )}

      {bulkDelModal && (
        <BulkDeleteModal
          count={selectedIds.size}
          onConfirm={()=>{ setBulkDel(false); deleteResources([...selectedIds]); }}
          onCancel={()=>setBulkDel(false)}
        />
      )}

      {/* Bulk Move modal */}
      {bulkMoveModal && (
        <div className="modal-overlay" onClick={()=>setBulkMove(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Move {selectedIds.size} items to…</div>
            <BulkMoveTopicList
              uid={uid} currentTopicId={topicId}
              selectedIds={[...selectedIds]}
              resources={resources}
              onDone={(msg)=>{ showToast(msg); setSelected(new Set()); setBulkMove(false); }}
              onClose={()=>setBulkMove(false)}
            />
          </div>
        </div>
      )}

      {/* Bulk Tag modal */}
      {bulkTagModal && (
        <TagModal
          existingTags={[]}
          onAdd={bulkAddTag}
          onClose={()=>setBulkTag(false)}
        />
      )}

      {/* Bulk Session modal */}
      {bulkSessionModal && (
        <SessionLabelModal
          existingSessions={allSessions}
          currentLabel=""
          currentDate=""
          onSave={bulkSetSession}
          onRemove={()=>{}}
          onClose={()=>setBulkSession(false)}
        />
      )}

      {pinnedModal && (
        <div className="modal-overlay" onClick={()=>setPinnedModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <p style={{fontSize:16,fontWeight:700,color:"var(--text)",marginBottom:14}}>📌 Pinned</p>
            <div style={{display:"flex",flexDirection:"column",gap:8}}>
              {pinnedEntries.map(entry=>(
                <div key={entry.id}
                  style={{padding:"11px 13px",background:"var(--bg3)",borderRadius:"var(--r)",cursor:"pointer",border:"1px solid var(--border)"}}
                  onClick={()=>{setPinnedModal(false);setTimeout(()=>scrollToResource(entry.isGroup?entry.groupId:entry.res.id),100)}}
                >
                  {entry.isGroup ? (
                    <>
                      <p style={{fontSize:13,fontWeight:500,color:"var(--text)"}}>🗂️ Group · {entry.count} file{entry.count>1?"s":""} pinned</p>
                      <p style={{fontSize:11,color:"var(--text3)",marginTop:2}}>group · tap to jump</p>
                    </>
                  ) : (
                    <>
                      <p style={{fontSize:13,fontWeight:500,color:"var(--text)"}}>
                        {entry.res.type==="image"?"📷 Image":entry.res.type==="video"?"🎬 "+entry.res.fileName:entry.res.type==="audio"?"🎵 "+entry.res.fileName:entry.res.type==="pdf"||entry.res.type==="file"?"📄 "+entry.res.fileName:entry.res.content?.slice(0,60)||"Resource"}
                      </p>
                      <p style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{entry.res.type} · tap to jump</p>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {overdueModal && (
        <div className="modal-overlay" onClick={()=>setOverdueModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <p style={{fontSize:16,fontWeight:700,color:"var(--red)",marginBottom:14}}>⚠️ Overdue in this topic</p>
            <div style={{display:"flex",flexDirection:"column",gap:8}}>
              {overdueHere.map(r=>(
                <div key={r.id} style={{display:"flex",alignItems:"center",gap:8,
                  background:"var(--red-bg)",borderRadius:"var(--r)",padding:"9px 9px 9px 13px",border:"1px solid var(--border)"}}>
                  <div style={{flex:1,minWidth:0,cursor:(r.scrollId||r.resourceId)?"pointer":"default"}}
                    onClick={()=>{
                      const anchor = r.scrollId || r.resourceId;
                      if (!anchor) return;
                      setOverdueModal(false);
                      setTimeout(()=>scrollToResource(anchor), 100);
                    }}>
                    <p style={{fontSize:13,fontWeight:600,color:"var(--text)"}}>{r.text}</p>
                    {r.resourceCaption && <p style={{fontSize:11,color:"var(--red)",marginTop:2,fontWeight:600}}>{r.resourceCaption}</p>}
                  </div>
                  <button onClick={()=>markDoneHere(r.id)} title="Mark done"
                    style={{flexShrink:0,width:30,height:30,borderRadius:9,border:"1.5px solid var(--red)",
                      background:"transparent",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--red)" strokeWidth="2.3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}


      {/* ══ Floating Topic Chat Button ══ */}
      {!selMode && !chatOpen && (
        <button
          onClick={() => setChatOpen(true)}
          style={{
            position:"absolute", bottom:80, right:16, zIndex:50,
            width:48, height:48, borderRadius:"50%",
            background:"linear-gradient(135deg,#059669,#6366f1)",
            border:"none", cursor:"pointer", boxShadow:"0 4px 16px rgba(99,102,241,0.4)",
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:20, transition:"transform 0.15s",
          }}
          title="Chat with AI about this topic"
          onMouseOver={e=>e.currentTarget.style.transform="scale(1.08)"}
          onMouseOut={e=>e.currentTarget.style.transform="scale(1)"}
        >
          🤖
        </button>
      )}

      {/* ══ Topic AI Chat Panel ══ */}
      {chatOpen && (
        <div style={{
          position:"absolute", inset:0, zIndex:60,
          display:"flex", flexDirection:"column",
          background:"var(--bg)",
        }}>
          {/* Chat Header */}
          <div style={{
            display:"flex", alignItems:"center", gap:12,
            padding:"12px 14px", borderBottom:"1px solid var(--border)",
            flexShrink:0, background:"var(--nav-bg)",
            backdropFilter:"blur(16px)", WebkitBackdropFilter:"blur(16px)",
          }}>
            <button onClick={() => { setChatOpen(false); pdfContextCacheRef.current = "__NOT_LOADED__"; fileContextCacheRef.current = "__NOT_LOADED__"; }} style={{
              background:"none", border:"none", cursor:"pointer",
              color:"var(--text3)", padding:4, display:"flex", alignItems:"center",
            }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <polyline points="15 18 9 12 15 6"/>
              </svg>
            </button>
            <div style={{
              width:34, height:34, borderRadius:10,
              background:"linear-gradient(135deg,#059669,#6366f1)",
              display:"flex", alignItems:"center", justifyContent:"center", fontSize:16,
            }}>🤖</div>
            <div style={{flex:1}}>
              <p style={{fontSize:14, fontWeight:700, color:"var(--text)", lineHeight:1.2}}>
                AI · {decodeURIComponent(topicName||"Topic")}
              </p>
              <p style={{fontSize:11, color:"var(--text3)"}}>Ask anything about this topic</p>
            </div>
            {chatMsgs.length > 0 && (
              <button onClick={() => setChatMsgs([])} style={{
                background:"none", cursor:"pointer",
                color:"var(--text3)", fontSize:11, padding:"4px 8px",
                borderRadius:6, border:"1px solid var(--border)",
              }}>Clear</button>
            )}
          </div>

          {/* Messages */}
          <div style={{flex:1, overflowY:"auto", padding:"12px 14px", display:"flex", flexDirection:"column", gap:10}}>
            {chatMsgs.length === 0 && (
              <div style={{textAlign:"center", padding:"32px 16px"}}>
                <div style={{fontSize:36, marginBottom:12}}>🤖</div>
                <p style={{fontSize:14, fontWeight:700, color:"var(--text)", marginBottom:6}}>
                  Ask about this topic
                </p>
                <p style={{fontSize:12, color:"var(--text3)", lineHeight:1.6, marginBottom:20}}>
                  I can see all your notes, links, and files in{" "}
                  <strong>{decodeURIComponent(topicName||"Topic")}</strong>
                </p>
                {/* Quick suggestions */}
                {[
                  "📋 Summarize this topic",
                  "❓ Quiz me on this",
                  ...(allSessions.length>0 ? [`📚 Prep me for ${allSessions[allSessions.length-1]}`] : ["🔍 What are the key concepts?"]),
                  "📝 What should I focus on?",
                ].map(s => (
                  <div key={s}
                    onClick={() => { setChatInput(s.slice(s.indexOf(" ")+1)); chatInputRef.current?.focus(); }}
                    style={{
                      padding:"9px 13px", margin:"0 0 6px",
                      background:"var(--bg3)", border:"1px solid var(--border)",
                      borderRadius:10, cursor:"pointer", fontSize:13,
                      color:"var(--text2)", textAlign:"left",
                    }}
                  >{s}</div>
                ))}
              </div>
            )}
            {chatMsgs.map((m, i) => (
              <div key={i} style={{
                display:"flex", flexDirection:"column",
                alignItems: m.role === "user" ? "flex-end" : "flex-start",
              }}>
                <div style={{
                  maxWidth:"85%", padding:"10px 13px",
                  borderRadius: m.role === "user" ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
                  background: m.role === "user" ? "var(--green)" : "var(--bg3)",
                  border: m.role === "user" ? "none" : "1px solid var(--border)",
                  fontSize:13, color: m.role === "user" ? "#fff" : "var(--text)",
                  lineHeight:1.65, wordBreak:"break-word",
                }}>
                  {m.role === "user" ? (
                    <span style={{whiteSpace:"pre-wrap"}}>{m.content}</span>
                  ) : (
                    <div className="bubble-markdown">
                      <ReactMarkdown>{m.content}</ReactMarkdown>
                      {chatLoading && i === chatMsgs.length-1 && !m.content && (
                        <span style={{display:"inline-flex", gap:3, alignItems:"center"}}>
                          {[0,1,2].map(j => (
                            <span key={j} style={{
                              width:5, height:5, borderRadius:"50%",
                              background:"var(--text3)",
                              animation:`pulse ${0.6 + j*0.15}s ease infinite alternate`,
                            }}/>
                          ))}
                        </span>
                      )}
                      {chatLoading && i === chatMsgs.length-1 && m.content && (
                        <span style={{
                          display:"inline-block", width:2, height:13,
                          background:"var(--green)", marginLeft:2,
                          animation:"pulse 0.7s ease infinite",
                          verticalAlign:"text-bottom", borderRadius:1,
                        }}/>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            <div ref={chatEndRef}/>
          </div>

          {/* Input */}
          <div style={{
            padding:"10px 12px",
            paddingBottom:`max(10px, calc(env(safe-area-inset-bottom, 0px) + 10px))`,
            borderTop:"1px solid var(--border)",
            background:"var(--nav-bg)", backdropFilter:"blur(16px)",
            display:"flex", gap:8, alignItems:"flex-end", flexShrink:0,
            marginBottom:"var(--vvp-bottom,0px)",
          }}>
            <textarea
              ref={chatInputRef}
              value={chatInput}
              onChange={e => {
                setChatInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
              }}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendTopicChat(); }}}
              placeholder="Ask about this topic…"
              rows={1}
              style={{
                flex:1, resize:"none", border:"1.5px solid var(--border2)",
                borderRadius:12, padding:"10px 12px",
                background:"var(--bg3)", color:"var(--text)",
                fontSize:14, lineHeight:1.5, outline:"none",
                fontFamily:"inherit", minHeight:40, maxHeight:120,
                overflowY:"auto",
              }}
            />
            <button
              onClick={sendTopicChat}
              disabled={!chatInput.trim() || chatLoading}
              style={{
                width:40, height:40, borderRadius:12, border:"none",
                background: chatInput.trim() && !chatLoading ? "var(--green)" : "var(--bg3)",
                cursor: chatInput.trim() && !chatLoading ? "pointer" : "default",
                display:"flex", alignItems:"center", justifyContent:"center",
                flexShrink:0, transition:"background 0.15s",
              }}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none"
                stroke={chatInput.trim() && !chatLoading ? "#fff" : "var(--text3)"}
                strokeWidth="2.2" strokeLinecap="round">
                <line x1="22" y1="2" x2="11" y2="13"/>
                <polygon points="22 2 15 22 11 13 2 9 22 2"/>
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* ══ AI Tools Menu ══ */}
      {aiModal === "menu" && (
        <div className="modal-overlay" onClick={()=>setAiModal(null)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{display:"flex",alignItems:"center",gap:12,padding:"0 4px 16px",borderBottom:"1px solid var(--border)",marginBottom:14}}>
              <div style={{width:46,height:46,borderRadius:16,background:"linear-gradient(135deg,#059669,#6366f1)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>✨</div>
              <div>
                <p style={{fontSize:16,fontWeight:800,color:"var(--text)"}}>AI Tools</p>
                <p style={{fontSize:12,color:"var(--text3)"}}>Powered by Groq · Free &amp; fast</p>
              </div>
            </div>
            <div className="menu-list">
              <div className="menu-item" onClick={()=>runAi("summary")}>
                <div className="menu-item-icon" style={{background:"var(--green-bg)"}}>📋</div>
                <div>
                  <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>Summarize Topic</p>
                  <p style={{fontSize:12,color:"var(--text3)"}}>AI summary of all your notes</p>
                </div>
              </div>
              <div className="menu-item" onClick={()=>runAi("quiz")}>
                <div className="menu-item-icon" style={{background:"var(--purple-bg)"}}>❓</div>
                <div>
                  <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>Generate Quiz</p>
                  <p style={{fontSize:12,color:"var(--text3)"}}>5 MCQ questions from your notes</p>
                </div>
              </div>
              <div className="menu-item" onClick={()=>{
                if (allSessions.length===0) { showToast("⚠️ Label some content with a session first (e.g. Lecture 1)"); return; }
                setAiModal("prepPicker");
              }}>
                <div className="menu-item-icon" style={{background:"var(--amber-bg)"}}>📚</div>
                <div>
                  <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>Prep for a Session</p>
                  <p style={{fontSize:12,color:"var(--text3)"}}>Deep prep sheet for one lecture/class/date</p>
                </div>
              </div>
            </div>
            <button className="btn-cancel" style={{width:"100%",marginTop:12}} onClick={()=>setAiModal(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ══ Prep: pick which session ══ */}
      {aiModal === "prepPicker" && (
        <div className="modal-overlay" onClick={()=>setAiModal(null)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">📚 Prep which session?</div>
            <div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:6}}>
              {allSessions.map(s => {
                const count = resources.filter(r=>r.sessionLabel===s).length;
                return (
                  <div key={s} onClick={()=>{ setPrepSession(s); runAi("prep", s); }}
                    style={{display:"flex",alignItems:"center",gap:10,padding:"12px 14px",background:"var(--bg3)",borderRadius:"var(--r)",cursor:"pointer",border:"1px solid var(--border)"}}>
                    <span style={{fontSize:18}}>🗓️</span>
                    <div style={{flex:1}}>
                      <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>{s}</p>
                      <p style={{fontSize:11,color:"var(--text3)"}}>{count} resource{count>1?"s":""}</p>
                    </div>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
                  </div>
                );
              })}
            </div>
            <button className="btn-cancel" style={{width:"100%",marginTop:10}} onClick={()=>setAiModal(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ══ AI Summary / Prep Modal ══ */}
      {(aiModal === "summary" || aiModal === "prep") && (
        <div className="modal-overlay" onClick={()=>{if(!aiLoading)setAiModal(null);}}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"85dvh",display:"flex",flexDirection:"column"}}>
            <div className="modal-handle"/>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
              <div style={{display:"flex",alignItems:"center",gap:10}}>
                <div style={{width:36,height:36,borderRadius:12,background:aiModal==="prep"?"var(--amber-bg)":"var(--green-bg)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>{aiModal==="prep"?"📚":"📋"}</div>
                <div>
                  <p style={{fontSize:15,fontWeight:800,color:"var(--text)"}}>{aiModal==="prep" ? `Prep: ${prepSession}` : "Topic Summary"}</p>
                  <p style={{fontSize:11,color:"var(--text3)"}}>AI · Groq Llama 3.3 70B</p>
                </div>
              </div>
              {!aiLoading && (
                <button onClick={()=>setAiModal(null)} style={{background:"none",border:"none",color:"var(--text3)",fontSize:22,cursor:"pointer",padding:4}}>✕</button>
              )}
            </div>
            <div style={{flex:1,overflowY:"auto",padding:"4px 0",minHeight:80}}>
              {aiLoading && !aiResult && (
                <div style={{display:"flex",alignItems:"center",gap:10,padding:"20px 0",color:"var(--text3)"}}>
                  <div style={{width:16,height:16,borderRadius:"50%",border:"2px solid var(--border2)",borderTopColor:"var(--green)",animation:"spin 0.7s linear infinite"}}/>
                  <span style={{fontSize:13}}>{aiModal==="prep" ? "Building prep sheet…" : "Generating summary…"}</span>
                </div>
              )}
              {aiResult && (
                <div className="bubble-markdown" style={{fontSize:14,color:"var(--text)",lineHeight:1.7,wordBreak:"break-word"}}>
                  <ReactMarkdown>{aiResult}</ReactMarkdown>
                  {aiLoading && <span style={{display:"inline-block",width:2,height:14,background:"var(--green)",marginLeft:3,animation:"pulse 0.8s ease infinite",verticalAlign:"text-bottom",borderRadius:1}}/>}
                </div>
              )}
            </div>
            {!aiLoading && aiResult && (
              <div style={{display:"flex",gap:8,marginTop:14,flexShrink:0}}>
                <button onClick={()=>{navigator.clipboard.writeText(aiResult);showToast("📋 Copied!");}} className="btn-cancel" style={{flex:1}}>Copy</button>
                <button onClick={()=>setAiModal(null)} className="btn-create" style={{flex:1}}>Done</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══ AI Quiz Modal ══ */}
      {aiModal === "quiz" && (
        <div className="modal-overlay" onClick={()=>{if(!aiLoading)setAiModal(null);}}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"90dvh",display:"flex",flexDirection:"column"}}>
            <div className="modal-handle"/>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14,flexShrink:0}}>
              <div style={{display:"flex",alignItems:"center",gap:10}}>
                <div style={{width:36,height:36,borderRadius:12,background:"var(--purple-bg)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>❓</div>
                <div>
                  <p style={{fontSize:15,fontWeight:800,color:"var(--text)"}}>Quiz Mode</p>
                  <p style={{fontSize:11,color:"var(--text3)"}}>AI · Groq Llama 3.3 70B</p>
                </div>
              </div>
              {!aiLoading && <button onClick={()=>setAiModal(null)} style={{background:"none",border:"none",color:"var(--text3)",fontSize:22,cursor:"pointer",padding:4}}>✕</button>}
            </div>
            <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column",gap:16,paddingBottom:8}}>
              {aiLoading && (
                <div style={{display:"flex",alignItems:"center",gap:10,padding:"20px 0",color:"var(--text3)"}}>
                  <div style={{width:16,height:16,borderRadius:"50%",border:"2px solid var(--border2)",borderTopColor:"var(--purple)",animation:"spin 0.7s linear infinite"}}/>
                  <span style={{fontSize:13}}>Generating 5 questions…</span>
                </div>
              )}
              {aiQuizItems.map((item, qi) => (
                <div key={qi} style={{background:"var(--bg3)",border:"1px solid var(--border)",borderRadius:14,padding:"14px 15px"}}>
                  <p style={{fontSize:14,fontWeight:700,color:"var(--text)",marginBottom:10,lineHeight:1.5}}>
                    <span style={{color:"var(--green)",fontWeight:800}}>Q{qi+1}.</span> {item.q}
                  </p>
                  <div style={{display:"flex",flexDirection:"column",gap:7}}>
                    {(item.options||[]).map((opt, oi) => {
                      const isSelected = item.selected === oi;
                      const isCorrect  = oi === item.answer;
                      const revealed   = item.revealed;
                      let bg = "var(--bg2)"; let border = "var(--border)"; let color = "var(--text)";
                      if (revealed && isCorrect)   { bg="var(--green-bg)"; border="var(--green)"; color="var(--green)"; }
                      if (revealed && isSelected && !isCorrect) { bg="var(--red-bg)"; border="var(--red)"; color="var(--red)"; }
                      return (
                        <div key={oi}
                          onClick={()=>{ if(item.revealed) return; const updated=[...aiQuizItems]; updated[qi]={...item,selected:oi,revealed:true}; setAiQuiz(updated); }}
                          style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",background:bg,border:`1.5px solid ${border}`,borderRadius:10,cursor:item.revealed?"default":"pointer",transition:"all 0.15s"}}>
                          <div style={{width:22,height:22,borderRadius:"50%",background:border,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,fontSize:11,fontWeight:700,color:revealed?(isCorrect||isSelected?"#fff":"var(--text3)"):"var(--text3)",border:`1.5px solid ${border}`}}>
                            {String.fromCharCode(65+oi)}
                          </div>
                          <span style={{fontSize:13,color,fontWeight:isSelected||isCorrect?700:500,flex:1}}>{opt}</span>
                          {revealed && isCorrect  && <span style={{fontSize:14}}>✅</span>}
                          {revealed && isSelected && !isCorrect && <span style={{fontSize:14}}>❌</span>}
                        </div>
                      );
                    })}
                  </div>
                  {item.revealed && (
                    <p style={{fontSize:11,color:item.selected===item.answer?"var(--green)":"var(--red)",fontWeight:700,marginTop:8}}>
                      {item.selected===item.answer?"✅ Correct!":"❌ Wrong — correct answer: "+String.fromCharCode(65+item.answer)}
                    </p>
                  )}
                </div>
              ))}
              {!aiLoading && aiQuizItems.length > 0 && aiQuizItems.every(i=>i.revealed) && (
                <div style={{textAlign:"center",padding:"12px 0"}}>
                  <p style={{fontSize:15,fontWeight:800,color:"var(--text)"}}>
                    Score: {aiQuizItems.filter(i=>i.selected===i.answer).length}/{aiQuizItems.length} 🎯
                  </p>
                  <button onClick={()=>runAi("quiz")} className="btn-create" style={{marginTop:10}}>Try Again</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}