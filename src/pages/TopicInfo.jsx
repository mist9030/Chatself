import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  collection, onSnapshot, query, orderBy,
  doc, deleteDoc, getDocs, addDoc, serverTimestamp, where
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";

const TYPE_ICON = { image:"🖼️", pdf:"📕", file:"📄", link:"🔗", text:"📝", video:"🎬", audio:"🎵" };
const TYPE_COLOR = { image:"#E8FAF0", pdf:"#FFF0EF", file:"#E3F2FD", link:"#E8F4FD", text:"#FFF8E1", video:"#F3E5F5", audio:"#FFF3E0" };
const TYPE_BG   = { image:"#E8FAF0", pdf:"#FFF0EF", file:"#FFF0EF", link:"#E3F2FD", text:"#FFF8E1", video:"#F3E5F5", audio:"#FFF3E0" };

export default function TopicInfo() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  const [resources, setRes]  = useState([]);
  const [tab, setTab]        = useState("all");
  const [deleteModal, setDel]= useState(false);
  const [subfolders, setSubs] = useState([]);
  const [showNewSub, setNewSub] = useState(false);
  const [subName, setSubName]   = useState("");

  const name  = decodeURIComponent(topicName  || "Topic");
  const emoji = decodeURIComponent(topicEmoji || "📚");
  const bg    = decodeURIComponent(topicBg    || "#E1F5EE");

  useEffect(() => {
    if (!uid||!topicId) return;
    return onSnapshot(
      query(collection(db,"users",uid,"topics",topicId,"resources"), orderBy("createdAt","desc")),
      snap => setRes(snap.docs.map(d => ({ id:d.id, ...d.data() })))
    );
  }, [topicId, uid]);

  // Subfolders: topics with this topic as parentId
  useEffect(() => {
    if (!uid||!topicId) return;
    return onSnapshot(
      query(collection(db,"users",uid,"topics"), orderBy("createdAt","asc")),
      snap => setSubs(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>t.parentId===topicId))
    );
  }, [topicId, uid]);

  const createSubfolder = async () => {
    if (!subName.trim()) return;
    await addDoc(collection(db,"users",uid,"topics"), {
      name:subName.trim(), emoji:"📁", bg:"#F1EFE8",
      parentId:topicId, resourceCount:0, lastPreview:"Empty folder",
      isPinned:false, createdAt:serverTimestamp(), updatedAt:serverTimestamp()
    });
    setSubName(""); setNewSub(false);
  };

  const handleDelete = async () => {
    // Delete subtopics (and their resources) first
    const subSnap = await getDocs(query(collection(db,"users",uid,"topics"), where("parentId","==",topicId)));
    await Promise.all(subSnap.docs.map(async (subDoc) => {
      const subResSnap = await getDocs(collection(db,"users",uid,"topics",subDoc.id,"resources"));
      await Promise.all(subResSnap.docs.map(r => deleteDoc(doc(db,"users",uid,"topics",subDoc.id,"resources",r.id))));
      await deleteDoc(doc(db,"users",uid,"topics",subDoc.id));
    }));

    // Delete the topic's own resources, then the topic itself
    const snap = await getDocs(collection(db,"users",uid,"topics",topicId,"resources"));
    await Promise.all(snap.docs.map(d => deleteDoc(doc(db,"users",uid,"topics",topicId,"resources",d.id))));
    await deleteDoc(doc(db,"users",uid,"topics",topicId));
    setDel(false);
    showToast("🗑️ Topic deleted");
    navigate("/", { replace: true });
  };

  // Intentionally navigate(-1) rather than building a fresh URL — this keeps the
  // Topic page mounted on PC, which the scroll-to-resource custom event depends on.
  const goToTopic = () => {
    navigate(-1);
  };

  // Click resource → navigate to topic and scroll to it
  const handleResourceClick = (r) => {
    if (r.type === "link") {
      window.open(r.content, "_blank");
      return;
    }
    // Navigate with ?scroll= param — Topic's useEffect picks it up
    // Also fire custom event as secondary signal (PC: Topic stays mounted)
    goToTopic(r.id);
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("chatself:scrollTo", { detail: { id: r.id } }));
    }, 300);
  };

  const TABS = [
    { key:"all",      label:"All",       icon:"📦" },
    { key:"image",    label:"Images",    icon:"🖼️" },
    { key:"pdf",      label:"PDFs",      icon:"📕" },
    { key:"video",    label:"Videos",    icon:"🎬" },
    { key:"audio",    label:"Audio",     icon:"🎵" },
    { key:"link",     label:"Links",     icon:"🔗" },
    { key:"text",     label:"Notes",     icon:"📝" },
    { key:"folders",  label:"Folders",   icon:"📁" },
  ];

  const filtered = tab==="all" ? resources : resources.filter(r=>r.type===tab||(tab==="pdf"&&r.type==="file"));
  const counts = {
    all:     resources.length,
    image:   resources.filter(r=>r.type==="image").length,
    pdf:     resources.filter(r=>r.type==="pdf"||r.type==="file").length,
    video:   resources.filter(r=>r.type==="video").length,
    audio:   resources.filter(r=>r.type==="audio").length,
    link:    resources.filter(r=>r.type==="link").length,
    text:    resources.filter(r=>r.type==="text").length,
    folders: subfolders.length,
  };

  const totalSize = resources.reduce((a,r)=>a+(r.fileSize||0),0);
  const fmt = b => b<1024?b+"B":b<1048576?(b/1024).toFixed(1)+"KB":(b/1048576).toFixed(1)+"MB";

  const previewText = r => {
    if (r.type==="text") return r.content?.slice(0,55)||"Note";
    return r.fileName||r.linkTitle||r.content?.slice(0,55)||"Resource";
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", height:"100%", background:"var(--bg)", overflow:"hidden" }}>

      {/* Header */}
      <div style={{ display:"flex", alignItems:"center", gap:10, padding:"0 12px", height:56, flexShrink:0, background:"var(--header-bg)", borderBottom:"1px solid var(--border)" }}>
        <button className="btn-icon" onClick={()=>goToTopic()}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <p style={{ flex:1, fontSize:17, fontWeight:700, color:"var(--text)", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
          {emoji} {name}
        </p>
        <button className="btn-icon" onClick={()=>setDel(true)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="var(--red)" strokeWidth="2" strokeLinecap="round">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
            <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
          </svg>
        </button>
      </div>

      {/* Hero */}
      <div style={{ padding:"18px 16px 14px", background:`linear-gradient(135deg,${bg}66,${bg}22)`, borderBottom:"1px solid var(--border)", flexShrink:0 }}>
        <div style={{ display:"flex", alignItems:"center", gap:14, marginBottom:14 }}>
          <div style={{ width:58, height:58, borderRadius:18, background:bg, display:"flex", alignItems:"center", justifyContent:"center", fontSize:28, flexShrink:0, boxShadow:"var(--shadow-md)" }}>
            {emoji}
          </div>
          <div>
            <p style={{ fontSize:20, fontWeight:800, color:"var(--text)", letterSpacing:"-0.3px" }}>{name}</p>
            <p style={{ fontSize:13, color:"var(--text3)", marginTop:2 }}>{resources.length} resources · {fmt(totalSize)}</p>
          </div>
        </div>

        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
          {[
            { icon:"🖼️", count:counts.image, label:"Images" },
            { icon:"📕", count:counts.pdf,   label:"PDFs"   },
            { icon:"🔗", count:counts.link,  label:"Links"  },
            { icon:"📝", count:counts.text,  label:"Notes"  },
          ].map(s => (
            <div key={s.label} style={{ display:"flex", alignItems:"center", gap:6, padding:"6px 11px", background:"var(--bg)", borderRadius:10, border:"1px solid var(--border)" }}>
              <span style={{ fontSize:13 }}>{s.icon}</span>
              <span style={{ fontSize:13, fontWeight:700, color:"var(--text)" }}>{s.count}</span>
              <span style={{ fontSize:11, color:"var(--text3)" }}>{s.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display:"flex", borderBottom:"1px solid var(--border)", flexShrink:0, overflowX:"auto", background:"var(--bg)" }}>
        {TABS.filter(t => counts[t.key] > 0 || t.key === "all" || t.key === "folders").map(t => (
          <button key={t.key} className={`info-tab${tab===t.key?" active":""}`} onClick={()=>setTab(t.key)}>
            {t.icon} {t.label}
            {counts[t.key]>0 && (
              <span style={{ marginLeft:4, fontSize:10, fontWeight:700, color:tab===t.key?"var(--green)":"var(--text3)" }}>
                ({counts[t.key]})
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Resource list */}
      <div style={{ flex:1, overflowY:"auto", padding:"8px 0" }}>
        {/* Subfolders tab */}
        {tab==="folders" && (
          <>
            <div style={{padding:"10px 16px 4px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <p style={{fontSize:12,fontWeight:700,color:"var(--text3)",textTransform:"uppercase",letterSpacing:0.8}}>Subfolders</p>
              <button onClick={()=>setNewSub(true)} style={{background:"none",border:"none",cursor:"pointer",color:"var(--green)",fontSize:22,lineHeight:1}}>+</button>
            </div>
            {subfolders.length===0 && (
              <div className="empty-state">
                <div className="empty-icon">📁</div>
                <p>No subfolders yet</p>
                <small>Tap + to create a subfolder</small>
              </div>
            )}
            {subfolders.map(sub => (
              <div key={sub.id} className="subfolder-item" onClick={()=>navigate(`/topic/${sub.id}/${encodeURIComponent(sub.name)}/${encodeURIComponent(sub.emoji||"📁")}/${encodeURIComponent(sub.bg||"#F1EFE8")}`)}>
                <div className="subfolder-icon">📁</div>
                <div style={{flex:1}}>
                  <p style={{fontSize:14,fontWeight:600,color:"var(--text)"}}>{sub.name}</p>
                  <p style={{fontSize:12,color:"var(--text3)"}}>{sub.resourceCount||0} items</p>
                </div>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"/></svg>
              </div>
            ))}
          </>
        )}

        {tab!=="folders" && filtered.length===0 && (
          <div className="empty-state">
            <div className="empty-icon">📂</div>
            <p>No {tab==="all"?"resources":tab+"s"} yet</p>
          </div>
        )}

        {filtered.map(r => (
          <div
            key={r.id}
            onClick={() => handleResourceClick(r)}
            style={{ display:"flex", alignItems:"center", gap:12, padding:"11px 16px", cursor:"pointer", borderBottom:"1px solid var(--border)", transition:"background 0.12s" }}
            onMouseEnter={e => e.currentTarget.style.background="var(--bg2)"}
            onMouseLeave={e => e.currentTarget.style.background="transparent"}
          >
            {r.type==="image" && r.fileUrl && !r.fileUrl.startsWith("blob:")
              ? <img src={r.fileUrl} alt="" style={{ width:46,height:46,borderRadius:14,objectFit:"cover",flexShrink:0,boxShadow:"var(--shadow-xs)" }}/>
              : <div style={{ width:46,height:46,borderRadius:14,background:TYPE_BG[r.type]||"var(--bg3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0 }}>
                  {TYPE_ICON[r.type]||"📦"}
                </div>
            }
            <div style={{ flex:1, minWidth:0 }}>
              <p style={{ fontSize:14, fontWeight:600, color:"var(--text)", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>
                {previewText(r)}
              </p>
              <p style={{ fontSize:12, color:"var(--text3)", marginTop:2 }}>
                {r.fileSize?fmt(r.fileSize)+" · ":""}{r.type}{r.isStarred?" · ⭐":""}{r.isPinned?" · 📌":""}
              </p>
            </div>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="var(--text4)" strokeWidth="2.5" strokeLinecap="round" style={{flexShrink:0}}>
              <polyline points="9 18 15 12 9 6"/>
            </svg>
          </div>
        ))}
      </div>

      {/* Delete confirm modal */}
      {showNewSub && (
        <div className="modal-overlay" onClick={()=>setNewSub(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-title">New Subfolder</div>
            <input className="modal-input" placeholder="Folder name (e.g. Slides, PDFs)"
              value={subName} onChange={e=>setSubName(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&createSubfolder()} autoFocus/>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setNewSub(false)}>Cancel</button>
              <button className="btn-create" onClick={createSubfolder} disabled={!subName.trim()}>Create</button>
            </div>
          </div>
        </div>
      )}

      {deleteModal && (
        <div className="modal-overlay" onClick={()=>setDel(false)}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{ textAlign:"center", padding:"8px 0 20px" }}>
              <div style={{ width:68,height:68,background:"var(--red-bg)",borderRadius:22,display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,margin:"0 auto 14px" }}>🗑️</div>
              <p style={{ fontSize:18,fontWeight:800,color:"var(--text)",marginBottom:8 }}>Delete "{name}"?</p>
              <p style={{ fontSize:14,color:"var(--text3)",lineHeight:1.6 }}>
                All {resources.length} resources will be permanently deleted.
              </p>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>setDel(false)}>Cancel</button>
              <button onClick={handleDelete} style={{ flex:1,padding:"13px",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,color:"#fff",background:"var(--red)",cursor:"pointer" }}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
