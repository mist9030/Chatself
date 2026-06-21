import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs, query, orderBy } from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export default function Export() {
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  const [exporting, setExp] = useState(false);
  const [progress, setProg] = useState("");

  const exportJSON = async () => {
    setExp(true); setProg("Fetching topics...");
    try {
      const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
      const data = { exportedAt: new Date().toISOString(), topics: [] };

      await Promise.all(tSnap.docs.map(async (tDoc) => {
        const topic = { id:tDoc.id, ...tDoc.data(), createdAt: tDoc.data().createdAt?.toDate?.()?.toISOString(), updatedAt: tDoc.data().updatedAt?.toDate?.()?.toISOString(), resources: [] };
        setProg(`Fetching ${topic.name}...`);
        const rSnap = await getDocs(query(collection(db,"users",uid,"topics",tDoc.id,"resources"), orderBy("createdAt","asc")));
        for (const rDoc of rSnap.docs) {
          const r = { id:rDoc.id, ...rDoc.data(), createdAt: rDoc.data().createdAt?.toDate?.()?.toISOString() };
          topic.resources.push(r);
        }
        data.topics.push(topic);
      }));

      const blob = new Blob([JSON.stringify(data, null, 2)], { type:"application/json" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `chatself-backup-${new Date().toISOString().split("T")[0]}.json`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
      showToast("✅ Backup downloaded!");
    } catch(e) { showToast("❌ Export failed"); console.error(e); }
    setExp(false); setProg("");
  };

  const exportMarkdown = async () => {
    setExp(true); setProg("Building markdown...");
    try {
      const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
      let md = `# Chatself Export\n*Exported: ${new Date().toLocaleString()}*\n\n---\n\n`;

      const mdSections = await Promise.all(tSnap.docs.map(async (tDoc) => {
  const topic = tDoc.data();
  setProg(`Building ${topic.name}...`);
  let section = `## ${topic.emoji||"📚"} ${topic.name}\n\n`;
  const rSnap = await getDocs(query(collection(db,"users",uid,"topics",tDoc.id,"resources"), orderBy("createdAt","asc")));
  for (const rDoc of rSnap.docs) {
    const r = rDoc.data();
    if (r.type==="text") section += `- 📝 ${r.content}\n`;
    else if (r.type==="link") section += `- 🔗 [${r.linkTitle||r.content}](${r.content})\n`;
    else if (r.type==="image") section += `- 🖼️ [Image](${r.fileUrl}) — ${r.fileName||""}\n`;
    else if (r.type==="pdf") section += `- 📕 [${r.fileName}](${r.fileUrl})\n`;
    else section += `- 📄 [${r.fileName}](${r.fileUrl})\n`;
    if (r.caption) section += `  > ${r.caption}\n`;
    if (r.tags?.length) section += `  Tags: ${r.tags.join(", ")}\n`;
  }
  return section + "\n";
}));
md += mdSections.join("");

      const blob = new Blob([md], { type:"text/markdown" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `chatself-export-${new Date().toISOString().split("T")[0]}.md`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
      showToast("✅ Markdown exported!");
    } catch(e) { showToast("❌ Export failed"); console.error(e); }
    setExp(false); setProg("");
  };

  const exportCSV = async () => {
    setExp(true); setProg("Building CSV...");
    try {
      const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
      let csv = "Topic,Type,Content/URL,FileName,Tags,Caption,CreatedAt\n";
      const csvRows = await Promise.all(tSnap.docs.map(async (tDoc) => {
  const topic = tDoc.data();
  setProg(`Building ${topic.name}...`);
  const rSnap = await getDocs(query(collection(db,"users",uid,"topics",tDoc.id,"resources"), orderBy("createdAt","asc")));
  return rSnap.docs.map(rDoc => {
    const r = rDoc.data();
    return [
      `"${topic.name}"`,
      r.type,
      `"${(r.content||r.fileUrl||"").replace(/"/g,'""')}"`,
      `"${(r.fileName||"").replace(/"/g,'""')}"`,
      `"${(r.tags||[]).join(", ")}"`,
      `"${(r.caption||"").replace(/"/g,'""')}"`,
      r.createdAt?.toDate?.()?.toISOString()||"",
    ].join(",");
  }).join("\n") + "\n";
}));
csv += csvRows.join("");
      const blob = new Blob([csv], { type:"text/csv" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `chatself-export-${new Date().toISOString().split("T")[0]}.csv`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
      showToast("✅ CSV exported!");
    } catch(e) { showToast("❌ Export failed"); }
    setExp(false); setProg("");
  };

  const exportHTML = async () => {
    setExp(true); setProg("Building PDF-ready HTML...");
    try {
      const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
      let sections = "";
      const htmlSections = await Promise.all(tSnap.docs.map(async (tDoc) => {
  const topic = tDoc.data();
  setProg(`Building ${topic.name}...`);
  const rSnap = await getDocs(query(collection(db,"users",uid,"topics",tDoc.id,"resources"), orderBy("createdAt","asc")));
  let rows = "";
  for (const rDoc of rSnap.docs) {
    const r = rDoc.data();
    const date = r.createdAt?.toDate?.()?.toLocaleDateString("en",{month:"short",day:"numeric",year:"numeric"})||"";
    let content = "";
    if (r.type==="text") content = `<p>${escapeHtml(r.content).replace(/\n/g,"<br>")}</p>`;
    else if (r.type==="link") content = `<a href="${escapeHtml(r.content)}" target="_blank">${escapeHtml(r.linkTitle||r.content)}</a>${r.linkDescription?`<p class="sub">${escapeHtml(r.linkDescription)}</p>`:""}`;
    else if (r.type==="image") content = `<img src="${escapeHtml(r.fileUrl)}" alt="${escapeHtml(r.fileName||"")}"/>${r.caption?`<p class="sub">${escapeHtml(r.caption)}</p>`:""}`;
    else content = `<a href="${escapeHtml(r.fileUrl)}" target="_blank">📄 ${escapeHtml(r.fileName||"File")}</a>`;
    rows += `<tr><td class="t">${escapeHtml(r.type)}</td><td>${content}</td><td class="sub">${escapeHtml((r.tags||[]).join(" "))}</td><td class="sub">${escapeHtml(date)}</td></tr>`;
  }
  return `<section><h2>${topic.emoji||"📚"} ${topic.name}</h2><table><thead><tr><th>Type</th><th>Content</th><th>Tags</th><th>Date</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}));
sections += htmlSections.join("");
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Chatself Export</title><style>
        body{font-family:system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 20px;color:#1a202c}
        h1{font-size:24px;margin-bottom:4px}h2{font-size:18px;margin:32px 0 12px;padding-bottom:6px;border-bottom:2px solid #e2e8f0}
        table{width:100%;border-collapse:collapse;margin-bottom:8px}th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.8px;color:#718096;padding:6px 8px;border-bottom:1px solid #e2e8f0}
        td{padding:8px;border-bottom:1px solid #f7fafc;vertical-align:top;font-size:13px}.t{color:#718096;font-size:11px;text-transform:uppercase;white-space:nowrap}
        .sub{font-size:11px;color:#a0aec0}img{max-width:200px;border-radius:6px;display:block;margin-top:4px}a{color:#16a34a}
        @media print{h2{page-break-before:always}}
      </style></head><body>
        <h1>📚 Chatself Export</h1><p style="color:#718096;font-size:13px">Exported ${new Date().toLocaleString()}</p>
        ${sections}
      </body></html>`;
      const blob = new Blob([html], { type:"text/html" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = `chatself-export-${new Date().toISOString().split("T")[0]}.html`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
      showToast("✅ HTML exported — open & print as PDF!");
    } catch(e) { showToast("❌ Export failed"); console.error(e); }
    setExp(false); setProg("");
  };

  const exportOptions = [
    { icon:"🗂️", title:"JSON Backup",     desc:"Complete backup with all metadata, tags, and links. Best for restoring data.", action: exportJSON,     color:"#E8F4FD", badge:"Recommended" },
    { icon:"🖨️", title:"HTML / PDF",       desc:"Open in browser and print as PDF. Formatted table with all your resources.",    action: exportHTML,     color:"#FFF3E0", badge:"New" },
    { icon:"📝", title:"Markdown (.md)",   desc:"Human-readable. Great for Obsidian, Notion, or any text editor.",               action: exportMarkdown, color:"#F3E5F5", badge:"" },
    { icon:"📊", title:"CSV Spreadsheet",  desc:"Open in Excel or Google Sheets. One row per resource.",                         action: exportCSV,      color:"#E8FAF0", badge:"" },
  ];

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <h1 style={{fontSize:18}}>Export Data</h1>
        <div style={{width:36}}/>
      </div>

      <div style={{flex:1,overflowY:"auto",padding:"20px 16px"}}>
        <p style={{fontSize:13,color:"var(--text3)",marginBottom:24,lineHeight:1.6}}>
          Export all your topics and resources. Your files (images, PDFs) will be linked via their Cloudinary URLs.
        </p>

        {exporting && (
          <div style={{background:"var(--green-bg)",border:"1px solid var(--green)",borderRadius:"var(--r)",padding:"14px 16px",marginBottom:16,display:"flex",alignItems:"center",gap:12}}>
            <div className="splash-spinner" style={{width:20,height:20,borderWidth:2,flexShrink:0}}/>
            <p style={{fontSize:13,fontWeight:600,color:"var(--green)"}}>{progress}</p>
          </div>
        )}

        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          {exportOptions.map(opt => (
            <div key={opt.title} style={{background:"var(--bg2)",border:"1px solid var(--border)",borderRadius:"var(--r)",padding:"18px 16px",cursor:exporting?"not-allowed":"pointer",opacity:exporting?0.6:1,transition:"all var(--t)"}}
              onClick={!exporting?opt.action:undefined}
              onMouseEnter={e=>{if(!exporting)e.currentTarget.style.background="var(--bg3)"}}
              onMouseLeave={e=>e.currentTarget.style.background="var(--bg2)"}
            >
              <div style={{display:"flex",alignItems:"flex-start",gap:14}}>
                <div style={{width:48,height:48,borderRadius:16,background:opt.color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:24,flexShrink:0}}>
                  {opt.icon}
                </div>
                <div style={{flex:1}}>
                  <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                    <p style={{fontSize:15,fontWeight:700,color:"var(--text)"}}>{opt.title}</p>
                    {opt.badge && <span style={{fontSize:10,fontWeight:700,padding:"2px 7px",borderRadius:6,background:"var(--green-bg)",color:"var(--green)"}}>{opt.badge}</span>}
                  </div>
                  <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.5}}>{opt.desc}</p>
                </div>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="var(--text4)" strokeWidth="2" strokeLinecap="round" style={{flexShrink:0,marginTop:4}}>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                </svg>
              </div>
            </div>
          ))}
        </div>

        <div style={{marginTop:24,padding:"14px 16px",background:"var(--amber-bg)",border:"1px solid var(--amber)",borderRadius:"var(--r)"}}>
          <p style={{fontSize:13,fontWeight:600,color:"var(--amber)",marginBottom:4}}>⚠️ Note</p>
          <p style={{fontSize:12,color:"var(--text3)",lineHeight:1.6}}>File downloads (images, PDFs) are not included in the export — they remain accessible via their Cloudinary URLs included in the export.</p>
        </div>
      </div>
    </div>
  );
}
