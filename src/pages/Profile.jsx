import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import { collection, getDocs } from "firebase/firestore";
import { auth, db } from "../firebase";
import useTheme from "../hooks/useTheme";

export default function Profile() {
  const navigate = useNavigate();
  const user = auth.currentUser;
  const [stats, setStats] = useState({ topics:0, resources:0, images:0, pdfs:0, links:0, notes:0, totalSize:0 });
  const [loading, setLoading] = useState(true);
  const [showSignOut, setShowSignOut] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const { dark, toggle } = useTheme();

  useEffect(() => {
    (async () => {
      const uid = user.uid;
      const topicsSnap = await getDocs(collection(db,"users",uid,"topics"));
      let resources=0, images=0, pdfs=0, links=0, notes=0, totalSize=0;
      for (const tDoc of topicsSnap.docs) {
        const rSnap = await getDocs(collection(db,"users",uid,"topics",tDoc.id,"resources"));
        for (const rDoc of rSnap.docs) {
          const r = rDoc.data(); resources++;
          if (r.type==="image") images++;
          else if (r.type==="pdf"||r.type==="file") pdfs++;
          else if (r.type==="link") links++;
          else if (r.type==="text") notes++;
          if (r.fileSize) totalSize += r.fileSize;
        }
      }
      setStats({ topics: topicsSnap.size, resources, images, pdfs, links, notes, totalSize });
      setLoading(false);
    })();
  }, [user.uid]);

  const fmt = (b) => b < 1024 ? b+"B" : b < 1048576 ? (b/1024).toFixed(1)+"KB" : (b/1048576).toFixed(1)+"MB";
  const initials = (user.displayName||"U").split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase();

  const statItems = [
    { label:"Topics",      value:stats.topics,    emoji:"💬", bg:"#E8F4FD" },
    { label:"Resources",   value:stats.resources,  emoji:"📦", bg:"#F3E5F5" },
    { label:"Images",      value:stats.images,     emoji:"🖼️", bg:"#E8FAF0" },
    { label:"PDFs/Files",  value:stats.pdfs,       emoji:"📄", bg:"#FFF3E0" },
    { label:"Links",       value:stats.links,      emoji:"🔗", bg:"#E3F2FD" },
    { label:"Notes",       value:stats.notes,      emoji:"📝", bg:"#FFF8E1" },
  ];

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/", { replace: true })}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <h1 style={{ fontSize:18 }}>Profile</h1>
        <div style={{ width:36 }} />
      </div>

      <div style={{ flex:1, overflowY:"auto" }}>

        {/* Hero */}
        <div style={{ display:"flex", flexDirection:"column", alignItems:"center", padding:"28px 20px 24px", background:"linear-gradient(180deg, var(--green-bg) 0%, var(--bg) 100%)", borderBottom:"1px solid var(--border)", marginBottom:16 }}>
          <div className="profile-avatar-wrap" style={{ marginBottom:12 }}>
            {user.photoURL && !avatarError
              ? <img src={user.photoURL} referrerPolicy="no-referrer" alt="" className="profile-avatar" onError={() => setAvatarError(true)} />
              : <div className="profile-avatar-fallback">{initials}</div>
            }
          </div>
          <p style={{ fontSize:20, fontWeight:800, color:"var(--text)", marginBottom:3, letterSpacing:"-0.3px" }}>{user.displayName || "User"}</p>
          <p style={{ fontSize:13, color:"var(--text3)" }}>{user.email}</p>
          <div style={{ marginTop:12, padding:"4px 14px", background:"var(--green-bg)", borderRadius:20, display:"flex", alignItems:"center", gap:6 }}>
            <div style={{ width:7, height:7, borderRadius:"50%", background:"var(--green)" }}/>
            <span style={{ fontSize:12, fontWeight:600, color:"var(--green)" }}>Active</span>
          </div>
        </div>

        <div style={{ padding:"0 16px" }}>

          {/* Stats */}
          <p style={{ fontSize:12, fontWeight:700, color:"var(--text3)", textTransform:"uppercase", letterSpacing:0.8, marginBottom:10 }}>Your Stats</p>
          {loading ? (
            <div style={{ textAlign:"center", padding:32 }}>
              <div className="splash-spinner" style={{ margin:"0 auto" }}/>
            </div>
          ) : (
            <>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:16 }}>
                {statItems.map(item => (
                  <div key={item.label} className="stat-card">
                    <div className="stat-icon" style={{ background: item.bg }}>{item.emoji}</div>
                    <div>
                      <div className="stat-value">{item.value}</div>
                      <div className="stat-label">{item.label}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Storage */}
              <div style={{ background:"var(--bg2)", borderRadius:"var(--radius)", padding:"16px", marginBottom:20, border:"1px solid var(--border)" }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                    <div style={{ width:32, height:32, borderRadius:10, background:"#E8F4FD", display:"flex", alignItems:"center", justifyContent:"center", fontSize:16 }}>☁️</div>
                    <p style={{ fontSize:14, fontWeight:600, color:"var(--text)" }}>Storage used</p>
                  </div>
                  <p style={{ fontSize:13, fontWeight:700, color:"var(--text)" }}>{fmt(stats.totalSize)}</p>
                </div>
                <div className="storage-bar-bg">
                  <div className="storage-bar-fill" style={{ width:`${Math.min((stats.totalSize/(25*1024*1024*1024))*100,100)}%`, minWidth: stats.totalSize>0?8:0 }}/>
                </div>
                <p style={{ fontSize:11, color:"var(--text3)", marginTop:6 }}>25 GB available · Cloudinary</p>
              </div>
            </>
          )}

          {/* App info */}
          <p style={{ fontSize:12, fontWeight:700, color:"var(--text3)", textTransform:"uppercase", letterSpacing:0.8, marginBottom:10 }}>App</p>
          <div style={{ background:"var(--bg2)", borderRadius:"var(--radius)", overflow:"hidden", marginBottom:16, border:"1px solid var(--border)" }}>
            {[
              { icon:"🌐", bg:"#E3F2FD", label:"Live URL", value:"chatself-dfd67.web.app", action:()=>window.open("https://chatself-dfd67.web.app") },
              { icon:"📱", bg:"#F3E5F5", label:"Version",   value:"1.0.0" },
              { icon:"⚡", bg:"#FFF3E0", label:"Platform",  value:"React PWA + Firebase" },
            ].map((item,i) => (
              <div key={i} className="settings-row" onClick={item.action} style={{ cursor: item.action?"pointer":"default" }}>
                <div className="settings-row-icon" style={{ background: item.bg }}>{item.icon}</div>
                <div style={{ flex:1 }}><p style={{ fontSize:14, fontWeight:500, color:"var(--text)" }}>{item.label}</p></div>
                <p style={{ fontSize:12, color:"var(--text3)" }}>{item.value}</p>
              </div>
            ))}
          </div>

          {/* Dark mode */}
          <div style={{ background:"var(--bg2)", borderRadius:"var(--radius)", overflow:"hidden", marginBottom:10, border:"1px solid var(--border)" }}>
            <div className="settings-row" onClick={toggle} style={{ cursor:"pointer" }}>
              <div className="settings-row-icon" style={{ background: dark?"#1A1A2E":"#FFF8E1" }}>{dark?"☀️":"🌙"}</div>
              <div style={{ flex:1 }}><p style={{ fontSize:14, fontWeight:500, color:"var(--text)" }}>{dark?"Light mode":"Dark mode"}</p></div>
              <div className="toggle-track" style={{ background: dark?"var(--green)":"var(--border2)" }}>
                <div className="toggle-thumb" style={{ left: dark?23:3 }}/>
              </div>
            </div>
          </div>

          {/* Sign out */}
          <button onClick={() => setShowSignOut(true)} style={{
            width:"100%", padding:"14px", border:"1.5px solid var(--red-bg)",
            borderRadius:"var(--radius)", background:"var(--red-bg)",
            color:"var(--red)", fontSize:15, fontWeight:700,
            cursor:"pointer", display:"flex", alignItems:"center",
            justifyContent:"center", gap:10, marginBottom:24,
            transition:"all var(--transition)"
          }}>
            <span>🚪</span> Sign out
          </button>

        </div>
      </div>

      {/* Sign out confirm */}
      {showSignOut && (
        <div className="modal-overlay" onClick={() => setShowSignOut(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{ textAlign:"center", padding:"8px 0 20px" }}>
              <div style={{ width:70, height:70, background:"var(--red-bg)", borderRadius:22, display:"flex", alignItems:"center", justifyContent:"center", fontSize:32, margin:"0 auto 14px" }}>🚪</div>
              <p style={{ fontSize:18, fontWeight:800, color:"var(--text)", marginBottom:8 }}>Sign out?</p>
              <p style={{ fontSize:14, color:"var(--text3)", lineHeight:1.6 }}>
                Your data stays safe in the cloud.<br/>Sign back in anytime.
              </p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setShowSignOut(false)}>Cancel</button>
              <button onClick={() => signOut(auth)} style={{ flex:1, padding:"13px", border:"none", borderRadius:"var(--radius)", fontSize:14, fontWeight:700, color:"#fff", background:"var(--red)", cursor:"pointer" }}>
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
