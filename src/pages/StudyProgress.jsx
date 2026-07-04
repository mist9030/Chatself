import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, onSnapshot, query, orderBy, getDocs } from "firebase/firestore";
import { auth, db } from "../firebase";

function ring(pct, size=52, stroke=5, color="var(--green)") {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dash = circ * Math.min(pct, 100) / 100;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{flexShrink:0}}>
      <circle cx={size/2} cy={size/2} r={r} fill="none"
        stroke="var(--border)" strokeWidth={stroke}/>
      <circle cx={size/2} cy={size/2} r={r} fill="none"
        stroke={color} strokeWidth={stroke}
        strokeDasharray={`${dash} ${circ}`}
        strokeLinecap="round"
        transform={`rotate(-90 ${size/2} ${size/2})`}/>
      <text x={size/2} y={size/2+4} textAnchor="middle"
        fontSize={pct===100?10:11} fontWeight={700}
        fill={color}>{Math.round(pct)}%</text>
    </svg>
  );
}

export default function StudyProgress() {
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;

  const [topics,    setTopics]    = useState([]);
  const [reminders, setReminders] = useState([]);
  const [resources, setResources] = useState({}); // topicId → [{classLabel,...}]
  const [loading,   setLoading]   = useState(true);
  const [tab,       setTab]       = useState("topics"); // "topics" | "labels"

  // Load topics
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc"));
    return onSnapshot(q, snap => {
      setTopics(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>!t.isArchived&&!t.parentId));
    });
  }, [uid]);

  // Load reminders
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db,"users",uid,"reminders"), orderBy("dueAt","asc"));
    return onSnapshot(q, snap => {
      setReminders(snap.docs.map(d=>({id:d.id,...d.data()})));
      setLoading(false);
    });
  }, [uid]);

  // Load resources for each topic (for label breakdown)
  useEffect(() => {
    if (!uid || topics.length === 0) return;
    const load = async () => {
      const map = {};
      await Promise.all(topics.map(async t => {
        const snap = await getDocs(collection(db,"users",uid,"topics",t.id,"resources"));
        map[t.id] = snap.docs.map(d=>({id:d.id,...d.data()}));
      }));
      setResources(map);
    };
    load();
  }, [uid, topics.length]);

  // ── Compute stats ────────────────────────────────────────────────────────
  const totalRem   = reminders.length;
  const doneRem    = reminders.filter(r=>r.status==="done").length;
  const overdueRem = reminders.filter(r=>r.status!=="done" && r.dueAt && new Date(r.dueAt)<=new Date()).length;
  const overallPct = totalRem ? (doneRem/totalRem)*100 : 0;

  // Per-topic reminder stats
  const topicStats = topics.map(t => {
    const tRem  = reminders.filter(r=>r.topicId===t.id);
    const tDone = tRem.filter(r=>r.status==="done").length;
    const tOver = tRem.filter(r=>r.status!=="done" && r.dueAt && new Date(r.dueAt)<=new Date()).length;
    const pct   = tRem.length ? (tDone/tRem.length)*100 : 0;
    // Count resources with labels
    const res   = resources[t.id] || [];
    const labels = [...new Set(res.map(r=>r.classLabel).filter(Boolean))];
    return { ...t, tRem:tRem.length, tDone, tOver, pct, labels, resCount:res.length };
  }).filter(t => t.tRem > 0 || (resources[t.id]||[]).some(r=>r.classLabel));

  // Per-label stats across all topics
  const topicById = Object.fromEntries(topics.map(t => [t.id, t]));
  const labelMap = {};
  reminders.forEach(r => {
    if (!r.classLabel) return;
    const key = `${r.topicName||"?"} · ${r.classLabel}`;
    if (!labelMap[key]) {
      const t = topicById[r.topicId] || {};
      labelMap[key] = { total:0, done:0, topicId:r.topicId, topicName:r.topicName,
        topicEmoji:t.emoji||"📚", topicBg:t.bg||"#E1F5EE", label:r.classLabel };
    }
    labelMap[key].total++;
    if (r.status==="done") labelMap[key].done++;
  });
  const labelStats = Object.entries(labelMap).map(([k,v])=>({key:k,...v,pct:v.total?(v.done/v.total)*100:0}))
    .sort((a,b)=>b.total-a.total);

  const StatCard = ({label, value, sub, icon, color="var(--text)", tint="var(--bg3)"}) => (
    <div style={{background:"var(--bg2)",border:"1px solid var(--border)",borderRadius:16,
      padding:"13px 14px",flex:1,minWidth:0,boxShadow:"var(--shadow-xs)"}}>
      <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:9}}>
        <div style={{width:24,height:24,borderRadius:8,background:tint,flexShrink:0,
          display:"flex",alignItems:"center",justifyContent:"center",fontSize:12}}>{icon}</div>
        <p style={{fontSize:10,color:"var(--text3)",fontWeight:700,textTransform:"uppercase",
          letterSpacing:0.4,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{label}</p>
      </div>
      <p style={{fontSize:23,fontWeight:800,color,letterSpacing:"-0.6px",lineHeight:1}}>{value}</p>
      {sub && <p style={{fontSize:10.5,color:"var(--text3)",marginTop:5,fontWeight:600}}>{sub}</p>}
    </div>
  );

  return (
    <div className="home-page">
      {/* ── Header ── */}
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
            strokeWidth="2.3" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div style={{display:"flex",alignItems:"center",gap:8,flex:1,justifyContent:"center"}}>
          <div style={{width:30,height:30,borderRadius:10,
            background:"linear-gradient(135deg,rgba(5,150,105,0.12),rgba(99,102,241,0.12))",
            border:"1px solid rgba(5,150,105,0.2)",
            display:"flex",alignItems:"center",justifyContent:"center",fontSize:15}}>📊</div>
          <p style={{fontSize:15,fontWeight:800,color:"var(--text)",letterSpacing:"-0.3px"}}>Study Progress</p>
        </div>
        <div style={{width:36}}/>
      </div>

      <div style={{padding:"12px 14px",overflowY:"auto",flex:1,display:"flex",flexDirection:"column",gap:14}}>

        {/* ── Overall stats row ── */}
        <div style={{display:"flex",gap:8}}>
          <StatCard label="Total" value={totalRem} sub="reminders set" icon="⏰" tint="var(--accent-glass)"/>
          <StatCard label="Completed" value={doneRem}
            sub={`${Math.round(overallPct)}% done`} icon="✅" tint="var(--green-glass)" color="var(--green)"/>
          <StatCard label="Overdue" value={overdueRem}
            sub="need attention" icon="⚠️" tint={overdueRem>0?"var(--red-bg)":"var(--bg3)"} color={overdueRem>0?"var(--red)":"var(--text)"}/>
        </div>

        {/* ── Overall progress bar ── */}
        <div style={{background:"var(--bg2)",border:"1px solid var(--border)",borderRadius:16,padding:"15px 16px",boxShadow:"var(--shadow-xs)"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",marginBottom:11}}>
            <div>
              <p style={{fontSize:12.5,fontWeight:700,color:"var(--text2)",marginBottom:2}}>Overall completion</p>
              <p style={{fontSize:11,color:"var(--text3)"}}>
                {overallPct===100 && totalRem>0 ? "All caught up 🎉" : overdueRem>0 ? `${overdueRem} need attention` : "Keep going"}
              </p>
            </div>
            <p style={{fontSize:26,fontWeight:800,color:"var(--green)",letterSpacing:"-0.7px"}}>{Math.round(overallPct)}<span style={{fontSize:14}}>%</span></p>
          </div>
          <div style={{height:10,background:"var(--bg3)",borderRadius:6,overflow:"hidden"}}>
            <div style={{height:"100%",width:`${overallPct}%`,
              background:"linear-gradient(90deg,var(--green),var(--green-l))",
              boxShadow:overallPct>0?"0 0 8px var(--green-shadow)":"none",
              borderRadius:6,transition:"width 0.6s ease"}}/>
          </div>
          {overdueRem > 0 && (
            <p style={{fontSize:11,color:"var(--red)",marginTop:10,fontWeight:600}}>
              ⚠️ {overdueRem} overdue — tap a topic to review
            </p>
          )}
        </div>

        {/* ── Tabs ── */}
        <div style={{display:"flex",gap:6,background:"var(--bg3)",borderRadius:12,padding:4}}>
          {[["topics","📚 By Topic"],["labels","🏷️ By Class"]].map(([key,lbl])=>(
            <button key={key} onClick={()=>setTab(key)}
              style={{flex:1,padding:"8px 12px",borderRadius:9,border:"none",cursor:"pointer",
                fontWeight:700,fontSize:13,transition:"all 0.15s",
                background:tab===key?"var(--bg2)":"transparent",
                color:tab===key?"var(--text)":"var(--text3)",
                boxShadow:tab===key?"var(--shadow-xs)":"none"}}>
              {lbl}
            </button>
          ))}
        </div>

        {/* ── By Topic ── */}
        {tab === "topics" && (
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {loading ? (
              <p style={{textAlign:"center",color:"var(--text3)",fontSize:13,padding:"24px 0"}}>Loading…</p>
            ) : topicStats.length === 0 ? (
              <div style={{textAlign:"center",padding:"32px 16px"}}>
                <div style={{width:56,height:56,borderRadius:18,margin:"0 auto 12px",
                  background:"var(--accent-glass)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:26}}>📚</div>
                <p style={{fontSize:14,fontWeight:700,color:"var(--text)",marginBottom:4}}>No data yet</p>
                <p style={{fontSize:12,color:"var(--text3)",lineHeight:1.6}}>
                  Set reminders on topic resources<br/>to track your study progress
                </p>
              </div>
            ) : topicStats.map(t => (
              <div key={t.id}
                onClick={()=>navigate(`/topic/${t.id}/${encodeURIComponent(t.name)}/${t.emoji||"📚"}/${encodeURIComponent(t.bg||"#E1F5EE")}`)}
                style={{background:"var(--bg2)",border:"1px solid var(--border)",
                  borderRadius:16,padding:"13px 14px",cursor:"pointer",
                  display:"flex",alignItems:"center",gap:13,
                  boxShadow:"var(--shadow-xs)",
                  transition:"box-shadow 0.15s, transform 0.15s"}}
                onMouseOver={e=>{e.currentTarget.style.boxShadow="var(--shadow-sm)";e.currentTarget.style.transform="translateY(-1px)";}}
                onMouseOut={e=>{e.currentTarget.style.boxShadow="var(--shadow-xs)";e.currentTarget.style.transform="translateY(0)";}}>
                {/* Ring */}
                {ring(t.pct, 52, 5,
                  t.pct===100?"var(--green)":t.tOver>0?"var(--red)":"var(--accent)")}
                {/* Info */}
                <div style={{flex:1,minWidth:0}}>
                  <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:6}}>
                    <span style={{fontSize:16}}>{t.emoji||"📚"}</span>
                    <p style={{fontSize:14,fontWeight:700,color:"var(--text)",
                      whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                      {t.name}
                    </p>
                  </div>
                  <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8}}>
                    <span style={{fontSize:10.5,color:"var(--green)",fontWeight:700,
                      background:"var(--green-glass)",borderRadius:20,padding:"2px 8px"}}>
                      ✅ {t.tDone}/{t.tRem}
                    </span>
                    {t.tOver > 0 && (
                      <span style={{fontSize:10.5,color:"var(--red)",fontWeight:700,
                        background:"var(--red-bg)",borderRadius:20,padding:"2px 8px"}}>
                        ⚠️ {t.tOver} overdue
                      </span>
                    )}
                    {t.labels.length > 0 && (
                      <span style={{fontSize:10.5,color:"var(--accent)",fontWeight:700,
                        background:"var(--accent-glass)",borderRadius:20,padding:"2px 8px",
                        overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:150}}>
                        📚 {t.labels.join(", ")}
                      </span>
                    )}
                  </div>
                  {/* Progress bar */}
                  <div style={{height:4,background:"var(--bg3)",borderRadius:4,overflow:"hidden"}}>
                    <div style={{height:"100%",width:`${t.pct}%`,borderRadius:4,
                      background:t.pct===100?"var(--green)":t.tOver>0?"var(--red)":"var(--accent)",
                      transition:"width 0.5s ease"}}/>
                  </div>
                </div>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                  stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round" style={{flexShrink:0}}>
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </div>
            ))}
          </div>
        )}

        {/* ── By Class Label ── */}
        {tab === "labels" && (
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {labelStats.length === 0 ? (
              <div style={{textAlign:"center",padding:"32px 16px"}}>
                <div style={{width:56,height:56,borderRadius:18,margin:"0 auto 12px",
                  background:"var(--accent-glass)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:26}}>🏷️</div>
                <p style={{fontSize:14,fontWeight:700,color:"var(--text)",marginBottom:4}}>No class labels yet</p>
                <p style={{fontSize:12,color:"var(--text3)",lineHeight:1.6}}>
                  Long press a resource → "Add Class Label"<br/>
                  then set a reminder on it
                </p>
              </div>
            ) : labelStats.map(ls => (
              <div key={ls.key}
                onClick={()=>ls.topicId && navigate(`/topic/${ls.topicId}/${encodeURIComponent(ls.topicName||"Topic")}/${encodeURIComponent(ls.topicEmoji||"📚")}/${encodeURIComponent(ls.topicBg||"#E1F5EE")}`)}
                style={{background:"var(--bg2)",border:"1px solid var(--border)",
                  borderRadius:16,padding:"13px 14px",cursor:ls.topicId?"pointer":"default",
                  display:"flex",alignItems:"center",gap:12,
                  boxShadow:"var(--shadow-xs)",transition:"box-shadow 0.15s, transform 0.15s"}}
                onMouseOver={e=>{if(ls.topicId){e.currentTarget.style.boxShadow="var(--shadow-sm)";e.currentTarget.style.transform="translateY(-1px)";}}}
                onMouseOut={e=>{e.currentTarget.style.boxShadow="var(--shadow-xs)";e.currentTarget.style.transform="translateY(0)";}}>
                {ring(ls.pct, 48, 4,
                  ls.pct===100?"var(--green)":"var(--accent)")}
                <div style={{flex:1,minWidth:0}}>
                  <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:6,flexWrap:"wrap"}}>
                    <span style={{fontSize:10.5,fontWeight:700,color:"var(--accent)",
                      background:"var(--accent-glass)",borderRadius:20,padding:"2px 8px",flexShrink:0}}>
                      📚 {ls.label}
                    </span>
                    {ls.topicName && (
                      <p style={{fontSize:11,color:"var(--text3)",fontWeight:600,
                        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                        {ls.topicEmoji} {ls.topicName}
                      </p>
                    )}
                  </div>
                  <span style={{display:"inline-block",fontSize:10.5,color:"var(--green)",fontWeight:700,
                    background:"var(--green-glass)",borderRadius:20,padding:"2px 8px",marginBottom:8}}>
                    ✅ {ls.done}/{ls.total} done
                  </span>
                  <div style={{height:4,background:"var(--bg3)",borderRadius:4,overflow:"hidden"}}>
                    <div style={{height:"100%",width:`${ls.pct}%`,borderRadius:4,
                      background:ls.pct===100?"var(--green)":"var(--accent)",
                      transition:"width 0.5s ease"}}/>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div style={{height:20}}/>
      </div>
    </div>
  );
}