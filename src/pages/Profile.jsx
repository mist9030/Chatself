import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import { collection, getDocs } from "firebase/firestore";
import { auth, db } from "../firebase";
import useTheme from "../hooks/useTheme";
import { getRawStorageDoc, saveStorageConfig, testCloudinaryConfig } from "../lib/cloudinary";
import { getLastToken, unregisterPush } from "../lib/push";
import { showToast } from "../lib/toast";

export default function Profile() {
  const navigate = useNavigate();
  const user = auth.currentUser;
  const [stats, setStats] = useState({ topics:0,resources:0,images:0,pdfs:0,links:0,notes:0,videos:0,audio:0,totalSize:0,imageSize:0,pdfSize:0,videoSize:0,audioSize:0 });
  const [loading, setLoading] = useState(true);
  const [showSignOut, setShowSignOut] = useState(false);
  const [avatarErr, setAvatarErr] = useState(false);
  const { dark, toggle } = useTheme();

  // ── Own Cloudinary storage settings ─────────────────────────────────────
  const [storageDoc, setStorageDoc]     = useState(null); // raw firestore doc, null = not loaded yet
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [formCloudName, setFormCloudName] = useState("");
  const [formPreset,    setFormPreset]    = useState("");
  const [testState, setTestState] = useState("idle"); // idle | testing | ok | error
  const [testMsg,   setTestMsg]   = useState("");
  const [saving,    setSaving]    = useState(false);

  const loadStorageDoc = async () => {
    const d = await getRawStorageDoc(user.uid);
    setStorageDoc(d);
    setFormCloudName(d?.cloudName || "");
    setFormPreset(d?.uploadPreset || "");
  };

  useEffect(() => { loadStorageDoc(); }, [user.uid]);

  const isCustomStorage = !!(storageDoc?.enabled && storageDoc?.cloudName && storageDoc?.uploadPreset);

  const openStorageModal = () => {
    setTestState("idle"); setTestMsg("");
    setFormCloudName(storageDoc?.cloudName || "");
    setFormPreset(storageDoc?.uploadPreset || "");
    setShowStorageModal(true);
  };

  const handleTestStorage = async () => {
    setTestState("testing"); setTestMsg("");
    try {
      await testCloudinaryConfig(formCloudName, formPreset);
      setTestState("ok"); setTestMsg("Connected! Your Cloudinary account is ready.");
    } catch (e) {
      setTestState("error"); setTestMsg(e.message || "Couldn't connect — please check the values.");
    }
  };

  const handleSaveStorage = async () => {
    if (!formCloudName.trim() || !formPreset.trim()) {
      showToast("❌ Please fill in both fields"); return;
    }
    setSaving(true);
    try {
      await saveStorageConfig(user.uid, { cloudName: formCloudName, uploadPreset: formPreset, enabled: true });
      await loadStorageDoc();
      setShowStorageModal(false);
      showToast("✅ Your own storage is now active!");
    } catch (e) {
      showToast("❌ "+(e.message||"Failed to save"));
    }
    setSaving(false);
  };

  const handleUseDefaultStorage = async () => {
    setSaving(true);
    try {
      await saveStorageConfig(user.uid, { cloudName: formCloudName, uploadPreset: formPreset, enabled: false });
      await loadStorageDoc();
      setShowStorageModal(false);
      showToast("Switched back to app's default storage");
    } catch (e) {
      showToast("❌ "+(e.message||"Failed to save"));
    }
    setSaving(false);
  };

  useEffect(() => {
    (async () => {
      const uid = user.uid;
      const tSnap = await getDocs(collection(db,"users",uid,"topics"));
      let resources=0,images=0,pdfs=0,links=0,notes=0,videos=0,audio=0;
      let totalSize=0,imageSize=0,pdfSize=0,videoSize=0,audioSize=0;
      const perTopicSnaps = await Promise.all(
        tSnap.docs.map(tDoc => getDocs(collection(db,"users",uid,"topics",tDoc.id,"resources")))
      );
      for (const rSnap of perTopicSnaps) {
        for (const rDoc of rSnap.docs) {
          const r = rDoc.data(); resources++;
          const sz = r.fileSize||0;
          totalSize += sz;
          if (r.type==="image")  { images++; imageSize += sz; }
          else if (r.type==="pdf"||r.type==="file") { pdfs++; pdfSize += sz; }
          else if (r.type==="link")  links++;
          else if (r.type==="text")  notes++;
          else if (r.type==="video") { videos++; videoSize += sz; }
          else if (r.type==="audio") { audio++; audioSize += sz; }
        }
      }
      setStats({ topics:tSnap.size, resources, images, pdfs, links, notes, videos, audio, totalSize, imageSize, pdfSize, videoSize, audioSize });
      setLoading(false);
    })();
  }, [user.uid]);

  const fmt = b => b<1024?b+"B":b<1048576?(b/1024).toFixed(1)+"KB":(b/1048576).toFixed(1)+"MB";
  const initials = (user.displayName||"U").split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase();

  const STATS = [
    {label:"Topics",    value:stats.topics,    emoji:"💬", bg:"#E8F4FD"},
    {label:"Resources", value:stats.resources,  emoji:"📦", bg:"#F3E5F5"},
    {label:"Images",    value:stats.images,     emoji:"🖼️", bg:"#E8FAF0"},
    {label:"PDFs",      value:stats.pdfs,       emoji:"📄", bg:"#FFF0EF"},
    {label:"Videos",    value:stats.videos,     emoji:"🎬", bg:"#F3E5F5"},
    {label:"Audio",     value:stats.audio,      emoji:"🎵", bg:"#FFF3E0"},
    {label:"Links",     value:stats.links,      emoji:"🔗", bg:"#E3F2FD"},
    {label:"Notes",     value:stats.notes,      emoji:"📝", bg:"#FFF8E1"},
  ];

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Profile</h1>
        <div style={{width:36}}/>
      </div>

      <div style={{flex:1,overflowY:"auto"}}>
        {/* Hero */}
        <div className="profile-hero">
          {user.photoURL && !avatarErr
            ? <img src={user.photoURL} referrerPolicy="no-referrer" alt="" className="profile-avatar" onError={()=>setAvatarErr(true)}/>
            : <div className="profile-avatar-fallback">{initials}</div>
          }
          <p style={{fontSize:20,fontWeight:800,color:"var(--text)",marginTop:12,letterSpacing:"-0.3px"}}>{user.displayName||"User"}</p>
          <p style={{fontSize:13,color:"var(--text3)",marginTop:3}}>{user.email}</p>
          <div className="online-pill" style={{marginTop:10}}>
            <div className="online-dot"/>
            <span>Active</span>
          </div>
        </div>

        <div style={{padding:"16px 14px"}}>
          {/* Stats */}
          <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1.2,marginBottom:10}}>Your Stats</p>
          {loading
            ? <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:16}}>
                {[...Array(6)].map((_,i) => (
                  <div key={i} style={{background:"var(--bg2)",borderRadius:"var(--r)",padding:"13px 14px",border:"1px solid var(--border)",height:68,animation:"pulse 1.4s ease-in-out infinite"}}>
                    <div style={{height:12,borderRadius:6,background:"var(--border2)",width:"60%",marginBottom:8}}/>
                    <div style={{height:20,borderRadius:6,background:"var(--border2)",width:"40%"}}/>
                  </div>
                ))}
              </div>
            : <>
                <div className="stat-grid">
                  {STATS.map(s => (
                    <div key={s.label} className="stat-card">
                      <div className="stat-icon" style={{background:s.bg}}>{s.emoji}</div>
                      <div><div className="stat-val">{s.value}</div><div className="stat-lbl">{s.label}</div></div>
                    </div>
                  ))}
                </div>

                <div style={{background:"var(--bg2)",borderRadius:"var(--r)",padding:"16px",marginBottom:16,border:"1px solid var(--border)"}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <div style={{width:32,height:32,borderRadius:10,background:"#E8F4FD",display:"flex",alignItems:"center",justifyContent:"center",fontSize:15}}>☁️</div>
                      <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>Storage</p>
                    </div>
                    <p style={{fontSize:13,fontWeight:700,color:"var(--text)"}}>{fmt(stats.totalSize)}</p>
                  </div>
                  {/* Segmented bar */}
                  {stats.totalSize > 0 && (
                    <div style={{height:8,borderRadius:6,overflow:"hidden",display:"flex",marginBottom:10,gap:1}}>
                      {stats.imageSize>0 && <div style={{flex:stats.imageSize,background:"#3B82F6",borderRadius:"6px 0 0 6px"}}/>}
                      {stats.pdfSize>0   && <div style={{flex:stats.pdfSize,  background:"#F59E0B"}}/>}
                      {stats.videoSize>0 && <div style={{flex:stats.videoSize, background:"#8B5CF6"}}/>}
                      {stats.audioSize>0 && <div style={{flex:stats.audioSize, background:"#EC4899",borderRadius:"0 6px 6px 0"}}/>}
                    </div>
                  )}
                  {stats.totalSize === 0 && (
                    <div className="storage-track"><div className="storage-fill" style={{width:0}}/></div>
                  )}
                  {/* Legend */}
                  <div style={{display:"flex",flexWrap:"wrap",gap:"6px 14px",marginTop:6}}>
                    {[
                      {dot:"#3B82F6",label:"Images",  size:stats.imageSize, count:stats.images},
                      {dot:"#F59E0B",label:"Docs/PDFs",size:stats.pdfSize,  count:stats.pdfs},
                      {dot:"#8B5CF6",label:"Videos",  size:stats.videoSize, count:stats.videos},
                      {dot:"#EC4899",label:"Audio",   size:stats.audioSize, count:stats.audio},
                    ].filter(x=>x.count>0).map(x=>(
                      <div key={x.label} style={{display:"flex",alignItems:"center",gap:5}}>
                        <div style={{width:8,height:8,borderRadius:2,background:x.dot,flexShrink:0}}/>
                        <span style={{fontSize:11,color:"var(--text3)"}}>{x.label} <strong style={{color:"var(--text2)"}}>{fmt(x.size)}</strong></span>
                      </div>
                    ))}
                  </div>
                  <p style={{fontSize:11,color:"var(--text3)",marginTop:8}}>Cloudinary · {stats.resources} resources total</p>
                </div>

                {/* Own Cloudinary storage */}
                <div className="settings-card" style={{marginBottom:16}}>
                  <div className="settings-row" onClick={openStorageModal} style={{cursor:"pointer"}}>
                    <div className="settings-icon" style={{background: isCustomStorage ? "#E8FAF0" : "#FFF3E0"}}>
                      {isCustomStorage ? "🔑" : "☁️"}
                    </div>
                    <div style={{flex:1}}>
                      <p style={{fontSize:14,fontWeight:600,color:"var(--text)"}}>
                        {isCustomStorage ? "Your Own Storage" : "App's Free Storage"}
                      </p>
                      <p style={{fontSize:11,color:"var(--text3)",marginTop:1}}>
                        {isCustomStorage ? `Connected · ${storageDoc.cloudName}` : "Add your own Cloudinary for unlimited space"}
                      </p>
                    </div>
                    {isCustomStorage && (
                      <span style={{fontSize:10,fontWeight:800,color:"var(--green)",background:"var(--green-bg,#E8FAF0)",padding:"3px 8px",borderRadius:20,marginRight:6}}>ACTIVE</span>
                    )}
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
                  </div>
                </div>
              </>
          }

          {/* Quick links */}
          <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1.2,marginBottom:10}}>Tools</p>
          <div className="settings-card" style={{marginBottom:16}}>
            {[
              {icon:"🕐",bg:"#E8F4FD",label:"Recent Activity",   sub:"Recently added resources",    path:"/activity"},
              {icon:"⏰",bg:"#FFF3E0",label:"Reminders",          sub:"Set reminders for revision",  path:"/reminders"},
              {icon:"📦",bg:"#F3E5F5",label:"Archive",            sub:"View archived topics",        path:"/archive"},
              {icon:"💾",bg:"#E8FAF0",label:"Export Data",        sub:"Backup as JSON or Markdown",  path:"/export"},
              {icon:"🤖",bg:"var(--accent-bg)",label:"AI Assistant",   sub:"Ask anything about your content",path:"/ai"},
            ].map((item,i) => (
              <div key={i} className="settings-row" onClick={()=>navigate(item.path)} style={{cursor:"pointer"}}>
                <div className="settings-icon" style={{background:item.bg}}>{item.icon}</div>
                <div style={{flex:1}}>
                  <p style={{fontSize:14,fontWeight:600,color:"var(--text)"}}>{item.label}</p>
                  <p style={{fontSize:11,color:"var(--text3)",marginTop:1}}>{item.sub}</p>
                </div>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
            ))}
          </div>

          {/* App info */}
          <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1.2,marginBottom:10}}>App</p>
          <div className="settings-card">
            {[
              {icon:"🌐",bg:"#E3F2FD",label:"Live URL",  value:"chatself-dfd67.web.app", action:()=>window.open("https://chatself-dfd67.web.app")},
              {icon:"📱",bg:"#F3E5F5",label:"Version",    value:"2.0.0"},
              {icon:"⚡",bg:"#FFF3E0",label:"Platform",   value:"React PWA + Firebase"},
            ].map((item,i) => (
              <div key={i} className="settings-row" onClick={item.action} style={{cursor:item.action?"pointer":"default"}}>
                <div className="settings-icon" style={{background:item.bg}}>{item.icon}</div>
                <div style={{flex:1}}><p style={{fontSize:14,fontWeight:500,color:"var(--text)"}}>{item.label}</p></div>
                <p style={{fontSize:12,color:"var(--text3)"}}>{item.value}</p>
              </div>
            ))}
          </div>

          {/* Dark mode */}
          <div className="settings-card" style={{marginBottom:10}}>
            <div className="settings-row" onClick={toggle} style={{cursor:"pointer"}}>
              <div className="settings-icon" style={{background:dark?"#1A1A2E":"#FFF8E1"}}>{dark?"☀️":"🌙"}</div>
              <div style={{flex:1}}><p style={{fontSize:14,fontWeight:500,color:"var(--text)"}}>{dark?"Light mode":"Dark mode"}</p></div>
              <div className="toggle-track" style={{background:dark?"var(--green)":"var(--border2)"}}>
                <div className="toggle-thumb" style={{left:dark?22:3}}/>
              </div>
            </div>
          </div>

          {/* Sign out */}
          <button onClick={()=>setShowSignOut(true)} style={{
            width:"100%",padding:"14px",border:"1.5px solid var(--red-bg)",
            borderRadius:"var(--r-sm)",background:"var(--red-bg)",color:"var(--red)",
            fontSize:15,fontWeight:700,cursor:"pointer",
            display:"flex",alignItems:"center",justifyContent:"center",gap:10,marginBottom:24,
            transition:"all var(--t)"
          }}>
            <span>🚪</span> Sign out
          </button>
        </div>
      </div>

      {showSignOut && (
        <div className="modal-overlay" onClick={()=>setShowSignOut(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{textAlign:"center",padding:"8px 0 20px"}}>
              <div style={{width:68,height:68,background:"var(--red-bg)",borderRadius:22,display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,margin:"0 auto 14px"}}>🚪</div>
              <p style={{fontSize:18,fontWeight:800,color:"var(--text)",marginBottom:8}}>Sign out?</p>
              <p style={{fontSize:14,color:"var(--text3)",lineHeight:1.6}}>Your data stays safe in the cloud.<br/>Sign back in anytime.</p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setShowSignOut(false)}>Cancel</button>
              <button onClick={()=>{
                const tok = getLastToken();
                if (tok) unregisterPush(user.uid, tok).catch(()=>{});
                signOut(auth);
              }} style={{flex:1,padding:"13px",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,color:"#fff",background:"var(--red)",cursor:"pointer"}}>Sign out</button>
            </div>
          </div>
        </div>
      )}

      {showStorageModal && (
        <div className="modal-overlay" onClick={()=>setShowStorageModal(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"88vh",overflowY:"auto"}}>
            <div className="modal-handle"/>
            <div style={{textAlign:"center",padding:"4px 0 18px"}}>
              <div style={{width:60,height:60,background:"#E8FAF0",borderRadius:20,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,margin:"0 auto 12px"}}>☁️</div>
              <p style={{fontSize:17,fontWeight:800,color:"var(--text)",marginBottom:6}}>Connect Your Own Storage</p>
              <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6,padding:"0 8px"}}>
                By default, files go into this app's shared storage. Connect your own free Cloudinary account (10GB, no card needed) so your uploads never share a limit with anyone else.
              </p>
            </div>

            {/* Step-by-step guide */}
            <div style={{background:"var(--bg2)",borderRadius:"var(--r)",padding:"14px 16px",marginBottom:16,border:"1px solid var(--border)"}}>
              <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>How to get these (2 minutes)</p>
              {[
                { n:1, text:"Create a free account", link:"https://cloudinary.com/users/register/free", linkLabel:"cloudinary.com/register →" },
                { n:2, text:"On your Dashboard, copy the \"Cloud name\" shown at the top" },
                { n:3, text:"Go to Settings ⚙️ → Upload → click \"Add upload preset\"" },
                { n:4, text:"Set Signing Mode to \"Unsigned\", Save, then copy that preset's name" },
              ].map(s=>(
                <div key={s.n} style={{display:"flex",gap:10,marginBottom:9,alignItems:"flex-start"}}>
                  <div style={{width:20,height:20,borderRadius:"50%",background:"var(--green)",color:"#fff",fontSize:11,fontWeight:800,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,marginTop:1}}>{s.n}</div>
                  <div style={{flex:1}}>
                    <p style={{fontSize:13,color:"var(--text2)",lineHeight:1.5}}>{s.text}</p>
                    {s.link && (
                      <a href={s.link} target="_blank" rel="noopener noreferrer" style={{fontSize:12,fontWeight:700,color:"var(--green)"}}>{s.linkLabel}</a>
                    )}
                  </div>
                </div>
              ))}
              <p style={{fontSize:11,color:"var(--text4)",marginTop:6,lineHeight:1.5}}>
                No secret key needed — only the cloud name and an unsigned preset are used, so it's safe to store in the app.
              </p>
            </div>

            {/* Inputs */}
            <div style={{marginBottom:12}}>
              <label style={{fontSize:12,fontWeight:700,color:"var(--text3)",marginBottom:6,display:"block"}}>Cloud Name</label>
              <input
                value={formCloudName}
                onChange={e=>{setFormCloudName(e.target.value); setTestState("idle");}}
                placeholder="e.g. dabc12xyz"
                style={{width:"100%",padding:"12px 14px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:14,boxSizing:"border-box"}}
              />
            </div>
            <div style={{marginBottom:6}}>
              <label style={{fontSize:12,fontWeight:700,color:"var(--text3)",marginBottom:6,display:"block"}}>Upload Preset (Unsigned)</label>
              <input
                value={formPreset}
                onChange={e=>{setFormPreset(e.target.value); setTestState("idle");}}
                placeholder="e.g. my_unsigned_preset"
                style={{width:"100%",padding:"12px 14px",borderRadius:"var(--r-sm)",border:"1.5px solid var(--border)",background:"var(--bg2)",color:"var(--text)",fontSize:14,boxSizing:"border-box"}}
              />
            </div>

            {testMsg && (
              <p style={{fontSize:12,fontWeight:600,color: testState==="ok" ? "var(--green)" : "var(--red)", margin:"10px 2px 0"}}>
                {testState==="ok" ? "✅ " : "❌ "}{testMsg}
              </p>
            )}

            <button
              onClick={handleTestStorage}
              disabled={testState==="testing" || !formCloudName.trim() || !formPreset.trim()}
              style={{width:"100%",marginTop:14,padding:"12px",border:"1.5px solid var(--border)",borderRadius:"var(--r-sm)",background:"transparent",color:"var(--text2)",fontSize:14,fontWeight:700,cursor: (testState==="testing"||!formCloudName.trim()||!formPreset.trim())?"not-allowed":"pointer",opacity:(testState==="testing"||!formCloudName.trim()||!formPreset.trim())?0.5:1}}
            >
              {testState==="testing" ? "Testing…" : "Test Connection"}
            </button>

            <div className="modal-actions" style={{marginTop:10}}>
              {isCustomStorage ? (
                <button className="btn-cancel" onClick={handleUseDefaultStorage} disabled={saving}>Use App's Storage Instead</button>
              ) : (
                <button className="btn-cancel" onClick={()=>setShowStorageModal(false)}>Cancel</button>
              )}
              <button
                onClick={handleSaveStorage}
                disabled={saving || !formCloudName.trim() || !formPreset.trim()}
                style={{flex:1,padding:"13px",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,color:"#fff",background:"var(--green)",cursor:"pointer",opacity:(saving||!formCloudName.trim()||!formPreset.trim())?0.6:1}}
              >
                {saving ? "Saving…" : "Save & Use This"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
