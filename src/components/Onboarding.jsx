import { useState } from "react";

const STEPS = [
  {
    emoji: "💬",
    title: "Welcome to Chatself",
    desc: "Your personal knowledge vault. Save anything — notes, links, PDFs, images — organized by topic.",
  },
  {
    emoji: "📂",
    title: "Create Topic Spaces",
    desc: "Tap + to create a topic like \"OS Final\" or \"Research Notes\". Everything related stays in one place.",
  },
  {
    emoji: "📎",
    title: "Save Anything Instantly",
    desc: "Type notes, paste images with Ctrl+V, drag & drop files, or share links directly from your browser.",
  },
  {
    emoji: "🔍",
    title: "Find Anything Fast",
    desc: "Search across all topics by text, filename, tags, or date. Long-press resources to star, pin, or tag them.",
  },
];

export default function Onboarding({ onDone }) {
  const [step, setStep] = useState(0);
  const isLast = step === STEPS.length - 1;
  const s = STEPS[step];

  return (
    <div style={{
      position:"fixed", inset:0, zIndex:9999,
      background:"rgba(15,15,17,0.45)",
      display:"flex", alignItems:"flex-end", justifyContent:"center",
      animation:"fadeIn 0.2s ease",
    }}>
      <div style={{
        background:"var(--bg2)",
        borderRadius:"20px 20px 0 0",
        padding:"28px 24px 44px", width:"100%", maxWidth:480,
        animation:"slideUp 0.28s cubic-bezier(.4,0,.2,1)",
        borderTop:"1px solid var(--border2)",
        boxShadow:"var(--shadow-xl)",
      }}>
        {/* Step dots */}
        <div style={{display:"flex",gap:6,justifyContent:"center",marginBottom:28}}>
          {STEPS.map((_,i)=>(
            <div key={i} style={{
              width: i===step ? 22 : 7, height:7, borderRadius:4,
              background: i===step ? "var(--green)" : "var(--border2)",
              transition:"all 0.3s cubic-bezier(.34,1.56,.64,1)",
            }}/>
          ))}
        </div>

        <div style={{textAlign:"center",marginBottom:32}}>
          <div style={{
            width:96, height:96, borderRadius:24,
            background:"var(--green-bg)",
            border:"1px solid var(--border2)",
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:46, margin:"0 auto 20px",
            boxShadow:"var(--shadow-sm)",
            animation:"splashPop 0.4s cubic-bezier(.34,1.56,.64,1)",
          }}>{s.emoji}</div>
          <p style={{fontSize:22,fontWeight:800,color:"var(--text)",letterSpacing:"-0.5px",marginBottom:10}}>{s.title}</p>
          <p style={{fontSize:15,color:"var(--text3)",lineHeight:1.65,maxWidth:300,margin:"0 auto"}}>{s.desc}</p>
        </div>

        <div style={{display:"flex",gap:10}}>
          {step > 0 && (
            <button onClick={()=>setStep(s=>s-1)} style={{
              flex:1, padding:14, border:"1.5px solid var(--border2)", borderRadius:"var(--r-sm)",
              fontSize:15, fontWeight:600, color:"var(--text2)", background:"transparent", cursor:"pointer",
            }}>Back</button>
          )}
          <button onClick={()=>{ if(isLast) onDone(); else setStep(s=>s+1); }} style={{
            flex:2, padding:14, border:"none", borderRadius:"var(--r-sm)",
            fontSize:15, fontWeight:700, color:"#fff",
            background:"linear-gradient(135deg, var(--green), #15803d)",
            cursor:"pointer", boxShadow:"0 2px 10px rgba(22,163,74,.35)",
          }}>{isLast ? "Get Started 🚀" : "Next"}</button>
        </div>

        {!isLast && (
          <button onClick={onDone} style={{
            display:"block", margin:"14px auto 0",
            background:"none", border:"none", cursor:"pointer",
            fontSize:13, color:"var(--text4)", fontWeight:500,
          }}>Skip intro</button>
        )}
      </div>
    </div>
  );
}
