import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { collection, addDoc, onSnapshot, query, orderBy, serverTimestamp, doc, updateDoc, deleteDoc, where } from "firebase/firestore";
import { auth, db } from "../firebase";
import TopicItem from "../components/TopicItem";
import ScheduleBar from "../components/ScheduleBar";
import { TopicSkeletonList } from "../components/Skeletons";
import Onboarding from "../components/Onboarding";
import { showToast } from "../lib/toast";
import useTheme from "../hooks/useTheme";

const EMOJIS = ["📚","💻","🤖","🔬","🗒️","🎯","🧪","💡","📝","🗄️","🎨","🏆","🔐","⚡","🌍","🎵","📊","🔭","🧬","🎮"];
const COLORS  = ["#E1F5EE","#EEEDFE","#FAEEDA","#FAECE7","#E6F1FB","#EAF3DE","#FBEAF0","#F1EFE8","#E8F4FD","#FFF3E0","#FCE4EC","#F3E5F5","#E0F7FA","#FFF8E1","#F9FBE7"];

// activeTopicId prop — for PC sidebar highlight
export default function Home({ user, activeTopicId }) {
  const navigate = useNavigate();
  const { dark, toggle } = useTheme();
  const [topics, setTopics]     = useState([]);
  const [topicsLoading, setTopicsLoading] = useState(true);
  const [showOnboarding, setShowOnboarding] = useState(() => !localStorage.getItem("cs_onboarded"));
  const [showNew, setShowNew]   = useState(false);
  const [name, setName]         = useState("");
  const [emoji, setEmoji]       = useState("📚");
  const [color, setColor]       = useState(COLORS[0]);
  const [creating, setCreating] = useState(false);
  const [search, setSearch]     = useState("");
  const [menu, setMenu]         = useState(null);
  const [delModal, setDelModal] = useState(null);
  const [renModal, setRenModal] = useState(null);
  const [renName, setRenName]   = useState("");
  const menuRef = useRef(null);

  useEffect(() => {
    const q = query(collection(db,"users",user.uid,"topics"), orderBy("updatedAt","desc"));
    return onSnapshot(q, snap => { setTopics(snap.docs.map(d => ({ id:d.id, ...d.data() })).filter(t => !t.parentId && !t.isArchived)); setTopicsLoading(false); });
  }, [user.uid]);

  useEffect(() => {
    const h = e => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(null); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Fix 9: Keyboard shortcuts — Ctrl+K = search, Ctrl+N = new topic
  useEffect(() => {
    const h = e => {
      if (e.ctrlKey || e.metaKey) {
        if (e.key === "k") { e.preventDefault(); navigate("/search", { replace: true }); }
        if (e.key === "n") { e.preventDefault(); setShowNew(true); }
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [navigate]);

  // Note: intentionally NOT resetting search on topic change
  // so user can keep searching while browsing topics on PC

  const create = async () => {
    if (!name.trim()) return;
    setCreating(true);
    await addDoc(collection(db,"users",user.uid,"topics"), {
      name:name.trim(), emoji, bg:color,
      resourceCount:0, lastPreview:"No resources yet",
      isPinned:false, createdAt:serverTimestamp(), updatedAt:serverTimestamp(),
    });
    setName(""); setEmoji("📚"); setColor(COLORS[0]); setShowNew(false); setCreating(false);
    showToast("✅ Topic created!");
  };

 const deleteTopic = async (id) => {
    const { getDocs } = await import("firebase/firestore");

    // Also clean up any reminders/schedule entries linked to a topic —
    // otherwise they're left pointing at a topic that no longer exists.
    const cleanupLinked = async (topicId) => {
      const [remSnap, schedSnap] = await Promise.all([
        getDocs(query(collection(db,"users",user.uid,"reminders"), where("topicId","==",topicId))),
        getDocs(query(collection(db,"users",user.uid,"schedule"),  where("topicId","==",topicId))),
      ]);
      await Promise.all([
        ...remSnap.docs.map(d => deleteDoc(doc(db,"users",user.uid,"reminders",d.id))),
        ...schedSnap.docs.map(d => deleteDoc(doc(db,"users",user.uid,"schedule",d.id))),
      ]);
    };

    // Delete subtopics (and their resources) first
    const subSnap = await getDocs(query(collection(db,"users",user.uid,"topics"), where("parentId","==",id)));
    await Promise.all(subSnap.docs.map(async (subDoc) => {
      const subResSnap = await getDocs(collection(db,"users",user.uid,"topics",subDoc.id,"resources"));
      await Promise.all(subResSnap.docs.map(r => deleteDoc(doc(db,"users",user.uid,"topics",subDoc.id,"resources",r.id))));
      await cleanupLinked(subDoc.id);
      await deleteDoc(doc(db,"users",user.uid,"topics",subDoc.id));
    }));

    // Delete the topic's own resources, then the topic itself
    const snap = await getDocs(collection(db,"users",user.uid,"topics",id,"resources"));
    await Promise.all(snap.docs.map(d => deleteDoc(doc(db,"users",user.uid,"topics",id,"resources",d.id))));
    await cleanupLinked(id);
    await deleteDoc(doc(db,"users",user.uid,"topics",id));
    setDelModal(null); setMenu(null); showToast("🗑️ Deleted");
  };

  const pin = async (t) => {
    await updateDoc(doc(db,"users",user.uid,"topics",t.id), { isPinned:!t.isPinned, updatedAt:serverTimestamp() });
    setMenu(null); showToast(t.isPinned?"Unpinned":"📌 Pinned");
  };

  const rename = async () => {
    if (!renName.trim()) return;
    await updateDoc(doc(db,"users",user.uid,"topics",renModal.id), {
      name:renName.trim(), emoji, bg:color, updatedAt:serverTimestamp()
    });
    setRenModal(null); showToast("✅ Topic updated");
  };

  const pinned   = topics.filter(t => t.isPinned);
  const unpinned = topics.filter(t => !t.isPinned && !t.isFavorite);
  const filt     = arr => arr.filter(t => t.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="home-page">
      {showOnboarding && (
        <Onboarding onDone={()=>{ localStorage.setItem("cs_onboarded","1"); setShowOnboarding(false); }}/>
      )}
      <div className="home-header">
        <div className="header-logo">
          <div className="header-logo-icon">
          <img src="/icon-512.png" style={{width:37,height:37,borderRadius:6}} alt=""/>
        </div>
          <h1>Chatself</h1>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:6}}>
          <button className="btn-icon" onClick={() => navigate("/progress")} title="Study Progress">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
              <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>
            </svg>
          </button>
          <button className="btn-icon" onClick={() => navigate("/routine")} title="Class Routine">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
              <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
          </button>
          <button className="btn-icon" onClick={() => navigate("/ai")} title="AI Assistant" style={{fontSize:17}}>
            ✨       
            </button>
          <button className="btn-icon" onClick={() => navigate("/profile")}>
          {user.photoURL
            ? <img src={user.photoURL} referrerPolicy="no-referrer" alt="" style={{width:32,height:32,borderRadius:"50%",border:"2.5px solid var(--green)",boxShadow:"0 0 0 2px var(--green-glass)"}}/>
            : <div style={{width:30,height:30,borderRadius:"50%",background:"var(--green)",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700}}>
                {user.displayName?.[0]||"U"}
              </div>
          }
        </button>
        </div>
      </div>

      <div className="search-wrap">
        <div className="search-box">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input className="search-input" placeholder="Search topics... (Ctrl+K for all)" value={search} onChange={e=>setSearch(e.target.value)} autoComplete="off" autoCorrect="off" spellCheck="false"/>
          {search && <button className="search-clear" onClick={()=>setSearch("")}>✕</button>}
        </div>
      </div>

      <ScheduleBar uid={user.uid} topics={topics}/>

      <div className="topic-list">
        {topicsLoading && <TopicSkeletonList count={6}/>}
        {/* Favorites */}
      {topics.filter(t=>t.isFavorite&&!t.isArchived&&!t.parentId).length > 0 && (
        <>
          <div className="section-label">⭐ Favorites</div>
          {filt(topics.filter(t=>t.isFavorite&&!t.isArchived&&!t.parentId)).map(t => (
            <TopicItem key={t.id} topic={t} onLongPress={()=>setMenu(t)} isActive={activeTopicId===t.id}/>
          ))}
        </>
      )}

      {pinned.length > 0 && filt(pinned).length > 0 && (
          <>
            <div className="section-label">📌 Pinned</div>
            {filt(pinned).map(t => (
              <TopicItem key={t.id} topic={t} onLongPress={()=>setMenu(t)} isActive={activeTopicId===t.id}/>
            ))}
            <div className="section-label" style={{marginTop:4}}>All Topics</div>
          </>
        )}
        {filt(unpinned).length===0 && filt(pinned).length===0
          ? <div className="empty-state">
              <div className="empty-icon">💬</div>
              <p>{search?"No topics found":"Start organizing"}</p>
              <small>{search?`No results for "${search}"`:"Tap + to create your first topic"}</small>
            </div>
          : filt(unpinned).map(t => (
              <TopicItem key={t.id} topic={t} onLongPress={()=>setMenu(t)} isActive={activeTopicId===t.id}/>
            ))
        }
      </div>

      <button className="fab" onClick={()=>setShowNew(true)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
      </button>

      <div className="bottom-nav">
        <button className="nav-item active">
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          Topics <div className="nav-dot"/>
        </button>
        <button className="nav-item" onClick={()=>navigate("/starred", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          Starred
        </button>
        <button className="nav-item" onClick={()=>navigate("/search", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          Search
        </button>
        <button className="nav-item" onClick={()=>navigate("/progress", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
          Progress
        </button>
        <button className="nav-item" onClick={()=>navigate("/profile", { replace: true })}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          Profile
        </button>
      </div>

      {/* Context menu */}
      {menu && (
        <div className="modal-overlay" onClick={()=>setMenu(null)}>
          <div className="modal-sheet" ref={menuRef} onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{display:"flex",alignItems:"center",gap:12,padding:"0 4px 14px",borderBottom:"1px solid var(--border)",marginBottom:8}}>
              <div style={{width:46,height:46,borderRadius:16,background:menu.bg,display:"flex",alignItems:"center",justifyContent:"center",fontSize:24,boxShadow:"var(--shadow-sm)"}}>{menu.emoji}</div>
              <div>
                <p style={{fontSize:16,fontWeight:700,color:"var(--text)"}}>{menu.name}</p>
                <p style={{fontSize:12,color:"var(--text3)"}}>{menu.resourceCount||0} resources</p>
              </div>
            </div>
            <div className="menu-list">
              <div className="menu-item" onClick={()=>{setRenModal(menu);setRenName(menu.name);setEmoji(menu.emoji||"📚");setColor(menu.bg||COLORS[0]);setMenu(null);}}>
                <div className="menu-item-icon" style={{background:"var(--bg3)"}}>✏️</div> Rename
              </div>
              <div className="menu-item" onClick={()=>pin(menu)}>
                <div className="menu-item-icon" style={{background:"var(--bg3)"}}>📌</div> {menu.isPinned?"Unpin":"Pin to top"}
              </div>
              <div className="menu-item" onClick={async()=>{
                const {updateDoc,doc,serverTimestamp} = await import("firebase/firestore");
                await updateDoc(doc(db,"users",user.uid,"topics",menu.id),{isFavorite:!menu.isFavorite,updatedAt:serverTimestamp()});
                setMenu(null); showToast(menu.isFavorite?"Removed from favorites":"⭐ Added to favorites");
              }}>
                <div className="menu-item-icon" style={{background:"var(--bg3)"}}>{menu.isFavorite?"💔":"⭐"}</div> {menu.isFavorite?"Remove favorite":"Add to favorites"}
              </div>
              <div className="menu-item" onClick={async()=>{
                await import("firebase/firestore").then(({updateDoc,doc,serverTimestamp})=>
                  updateDoc(doc(db,"users",user.uid,"topics",menu.id),{isArchived:true,updatedAt:serverTimestamp()})
                );
                setMenu(null); showToast("📦 Topic archived");
              }}>
                <div className="menu-item-icon" style={{background:"var(--bg3)"}}>📦</div> Archive topic
              </div>
              <div className="menu-item menu-danger" onClick={()=>{setDelModal(menu);setMenu(null);}}>
                <div className="menu-item-icon">🗑️</div> Delete topic
              </div>
            </div>
          </div>
        </div>
      )}

      {delModal && (
        <div className="modal-overlay" onClick={()=>setDelModal(null)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{textAlign:"center",padding:"8px 0 20px"}}>
              <div style={{width:68,height:68,background:"var(--red-bg)",borderRadius:22,display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,margin:"0 auto 14px"}}>🗑️</div>
              <p style={{fontSize:17,fontWeight:800,color:"var(--text)",marginBottom:6}}>Delete "{delModal.name}"?</p>
              <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.5}}>All resources will be permanently deleted.</p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setDelModal(null)}>Cancel</button>
              <button onClick={()=>deleteTopic(delModal.id)} style={{flex:1,padding:"13px",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,color:"#fff",background:"var(--red)",cursor:"pointer"}}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {renModal && (
        <div className="modal-overlay" onClick={()=>setRenModal(null)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">Edit Topic</div>
            <input className="modal-input" value={renName} onChange={e=>setRenName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&rename()} autoFocus placeholder="Topic name"/>
            <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1.2,marginBottom:9}}>Icon</p>
            <div className="emoji-row">
              {EMOJIS.map(em=>(
                <div key={em} className={`emoji-opt${emoji===em?" selected":""}`} onClick={()=>setEmoji(em)}>{em}</div>
              ))}
            </div>
            <p style={{fontSize:11,fontWeight:800,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1.2,marginBottom:9}}>Color</p>
            <div className="color-row">
              {COLORS.map(c=>(
                <div key={c} className={`color-opt${color===c?" selected":""}`} style={{background:c}} onClick={()=>setColor(c)}/>
              ))}
            </div>
            {/* Live preview */}
            <div style={{display:"flex",alignItems:"center",gap:12,padding:"11px 13px",background:"var(--bg3)",borderRadius:"var(--r-sm)",marginBottom:14,border:"1px solid var(--border)"}}>
              <div style={{width:42,height:42,borderRadius:14,background:color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0}}>{emoji}</div>
              <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>{renName||"Topic name"}</p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setRenModal(null)}>Cancel</button>
              <button className="btn-create" onClick={rename} disabled={!renName.trim()}>Save</button>
            </div>
          </div>
        </div>
      )}

      {showNew && (
        <div className="modal-overlay" onClick={()=>setShowNew(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">New Topic</div>
            <input className="modal-input" placeholder="Topic name (e.g. OS Final, Project)"
              value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&create()} autoFocus/>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>Icon</p>
            <div className="emoji-row">{EMOJIS.map(em=><div key={em} className={`emoji-opt${emoji===em?" selected":""}`} onClick={()=>setEmoji(em)}>{em}</div>)}</div>
            <p style={{fontSize:11,fontWeight:700,color:"var(--text4)",textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>Color</p>
            <div className="color-row">{COLORS.map(c=><div key={c} className={`color-opt${color===c?" selected":""}`} style={{background:c}} onClick={()=>setColor(c)}/>)}</div>
            {/* Preview */}
            <div style={{display:"flex",alignItems:"center",gap:12,padding:"11px 13px",background:"var(--bg3)",borderRadius:"var(--r-sm)",marginBottom:14,border:"1px solid var(--border)"}}>
              <div style={{width:42,height:42,borderRadius:14,background:color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>{emoji}</div>
              <div>
                <p style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>{name||"Topic name"}</p>
                <p style={{fontSize:11,color:"var(--text3)"}}>Preview</p>
              </div>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setShowNew(false)}>Cancel</button>
              <button className="btn-create" onClick={create} disabled={!name.trim()||creating}>{creating?"Creating...":"Create"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
