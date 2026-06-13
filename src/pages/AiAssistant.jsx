import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs, query, orderBy } from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";

// ── Free AI: OpenRouter (free models, no credit card needed) ──────────────────
// Get free key: https://openrouter.ai/keys
// Free models: meta-llama/llama-3.1-8b-instruct:free, mistralai/mistral-7b-instruct:free
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const FREE_MODELS = [
  "meta-llama/llama-3.2-3b-instruct:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
  "nousresearch/hermes-3-llama-3.1-405b:free",
  "qwen/qwen3-next-80b-a3b-instruct:free",
];

export default function AiAssistant() {
  const navigate   = useNavigate();
  const uid        = auth.currentUser?.uid;
  const [messages, setMsgs]    = useState([]);
  const [input,    setInput]   = useState("");
  const [loading,  setLoad]    = useState(false);
  const [context,  setCtx]     = useState(null);
  const [apiKey,   setApiKey]  = useState(() => localStorage.getItem("cs_openrouter_key") || "");
  const [showKey,  setShowKey] = useState(false);
  const [keyInput, setKeyInput]= useState("");
  const bottomRef   = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior:"smooth" }); }, [messages]);

  // ── Call OpenRouter with fallback models ─────────────────────────────────────
  const callOpenRouter = async (key, msgs, modelIndex = 0) => {
    if (modelIndex >= FREE_MODELS.length) throw new Error("All models exhausted");
    const model = FREE_MODELS[modelIndex];
    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`,
        "HTTP-Referer": "https://chatself.app",
        "X-Title": "Chatself",
      },
      body: JSON.stringify({
        model,
        messages: msgs,
        max_tokens: 800,
        temperature: 0.7,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const status = data?.error?.code || res.status;
      // Try next model on rate limit or model error
      if (status === 429 || status === 503 || res.status === 429) {
        // silent fallback
        return callOpenRouter(key, msgs, modelIndex + 1);
      }
      throw { status: res.status, data };
    }
    return { data, model };
  };

  // ── Save key (no test call — avoids wasting rate limit) ────────────────────
  const saveKey = () => {
    if (!keyInput.trim()) return;
    const trimmed = keyInput.trim();
    if (!trimmed.startsWith("sk-or-")) {
      showToast("❌ Invalid key format — should start with sk-or-");
      return;
    }
    localStorage.setItem("cs_openrouter_key", trimmed);
    setApiKey(trimmed);
    setShowKey(false);
    setKeyInput("");
    showToast("✅ Key saved! Send a message to test.");
  };

  // ── Load all topics as context ───────────────────────────────────────────────
  const loadContext = async () => {
    if (context) return context;
    showToast("📚 Loading your data...");
    const tSnap = await getDocs(query(collection(db,"users",uid,"topics"), orderBy("updatedAt","desc")));
    const topics = [];
    for (const tDoc of tSnap.docs) {
      const topic = { name: tDoc.data().name, resources: [] };
      const rSnap = await getDocs(query(collection(db,"users",uid,"topics",tDoc.id,"resources"), orderBy("createdAt","desc")));
      for (const rDoc of rSnap.docs) {
        const r = rDoc.data();
        if (r.type==="text")                    topic.resources.push({ type:"text", content:r.content?.slice(0,300), tags:r.tags });
        else if (r.type==="link")               topic.resources.push({ type:"link", title:r.linkTitle, url:r.content, tags:r.tags });
        else if (r.type==="pdf"||r.type==="file") topic.resources.push({ type:"file", name:r.fileName, tags:r.tags });
        else if (r.type==="image")              topic.resources.push({ type:"image", caption:r.caption, ocrText:r.ocrText, tags:r.tags });
        else if (r.type==="video")              topic.resources.push({ type:"video", name:r.fileName, tags:r.tags });
        else if (r.type==="audio")              topic.resources.push({ type:"audio", name:r.fileName, tags:r.tags });
      }
      if (topic.resources.length > 0) topics.push(topic);
    }
    const ctx = JSON.stringify(topics, null, 2).slice(0, 6000);
    setCtx(ctx);
    return ctx;
  };

  // ── Send message ─────────────────────────────────────────────────────────────
  const send = async () => {
    if (!input.trim() || loading) return;
    if (!apiKey.trim()) { setShowKey(true); return; }

    const userMsg = input.trim();
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    setMsgs(prev => [...prev, { role:"user", content:userMsg }]);
    setLoad(true);

    try {
      const ctx = await loadContext();

      const systemMsg = {
        role: "system",
        content: `You are a helpful AI assistant for Chatself — a personal knowledge vault app.

The user's saved topics and resources:
${ctx}

Be concise and helpful. Reference specific topics/resources when relevant. Answer in the same language the user writes in.`,
      };

      const history = messages.slice(-8).map(m => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }));

      const msgs = [systemMsg, ...history, { role: "user", content: userMsg }];

      const { data, model } = await callOpenRouter(apiKey, msgs);
      const reply = data?.choices?.[0]?.message?.content || "No response";
      setMsgs(prev => [...prev, { role:"assistant", content:reply, model }]);
    } catch(e) {
      console.error("AI error:", e);
      const msg = e?.data?.error?.message || "";
      if (msg.includes("key") || msg.includes("auth") || e?.status === 401) {
        showToast("❌ Invalid API key — re-enter");
        setShowKey(true);
      } else if (e?.status === 429) {
        showToast("⚠️ All free models busy — try again in 1 min");
      } else {
        showToast("❌ Request failed — check internet");
      }
    }
    setLoad(false);
  };


  // ── Simple markdown renderer ─────────────────────────────────────────────────
  const renderMarkdown = (text) => {
    const lines = text.split("\n");
    const elements = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^#{1,3} /.test(line)) {
        const level = line.match(/^(#{1,3}) /)[1].length;
        const txt = line.replace(/^#{1,3} /, "");
        elements.push(<div key={i} style={{fontWeight:800,fontSize:level===1?16:level===2?15:14,marginTop:8,marginBottom:2,color:"var(--text)"}}>{txt}</div>);
      } else if (/^[*-] /.test(line)) {
        elements.push(<div key={i} style={{display:"flex",gap:6,marginTop:2}}><span style={{color:"var(--accent)",marginTop:2}}>•</span><span>{renderInline(line.replace(/^[*-] /,""))}</span></div>);
      } else if (/^\d+\. /.test(line)) {
        const num = line.match(/^(\d+)\. /)[1];
        elements.push(<div key={i} style={{display:"flex",gap:6,marginTop:2}}><span style={{color:"var(--accent)",minWidth:16}}>{num}.</span><span>{renderInline(line.replace(/^\d+\. /,""))}</span></div>);
      } else if (line.trim() === "") {
        elements.push(<div key={i} style={{height:6}}/>);
      } else {
        elements.push(<div key={i} style={{marginTop:2}}>{renderInline(line)}</div>);
      }
      i++;
    }
    return elements;
  };

  const renderInline = (text) => {
  const parts = text.split(/(\[([^\]]+)\]\((https?:\/\/[^)]+)\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  const result = [];
  let i = 0;
  while (i < parts.length) {
    const p = parts[i];
    if (!p) { i++; continue; }
    if (p.startsWith("[") && p.includes("](")) {
      const match = p.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (match) {
        result.push(<a key={i} href={match[2]} target="_blank" rel="noopener noreferrer"
          style={{color:"var(--accent)",textDecoration:"underline",wordBreak:"break-all"}}>{match[1]}</a>);
        i += 3; continue;
      }
    }
    if (p.startsWith("**") && p.endsWith("**")) { result.push(<strong key={i}>{p.slice(2,-2)}</strong>); i++; continue; }
    if (p.startsWith("*") && p.endsWith("*")) { result.push(<em key={i}>{p.slice(1,-1)}</em>); i++; continue; }
    if (p.startsWith("`") && p.endsWith("`")) { result.push(<code key={i} style={{background:"rgba(14,165,233,0.15)",padding:"1px 5px",borderRadius:4,fontSize:12,fontFamily:"monospace"}}>{p.slice(1,-1)}</code>); i++; continue; }
    result.push(p); i++;
  }
  return result;
};
  const SUGGESTIONS = [
    "Summarize all my topics",
    "What have I saved recently?",
    "Find all links I saved",
    "Which topic has the most resources?",
  ];

  return (
    <div className="home-page">
      {/* Header */}
      <div className="home-header">
        <button className="btn-icon" onClick={()=>navigate(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <div style={{width:34,height:34,borderRadius:11,background:"linear-gradient(135deg, var(--accent), var(--accent2))",display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,boxShadow:"0 4px 12px rgba(14,165,233,0.30)"}}>🤖</div>
          <div>
            <p style={{fontSize:15,fontWeight:800,color:"var(--text)",letterSpacing:"-0.3px"}}>AI Assistant</p>
            <p style={{fontSize:10,color:"var(--green)",fontWeight:700,letterSpacing:"0.3px"}}>OpenRouter · Free</p>
          </div>
        </div>
        <button className="btn-icon" onClick={()=>setShowKey(true)} title="API Key" style={{fontSize:16}}>🔑</button>
      </div>

      {/* API Key Modal */}
      {showKey && (
        <div className="modal-overlay" onClick={()=>{ if(!testing) setShowKey(false); }}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()}>
            <div className="modal-handle"/>
            <div style={{textAlign:"center",marginBottom:20}}>
              <div style={{width:64,height:64,borderRadius:20,background:"var(--accent-glass)",border:"1px solid var(--border2)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,margin:"0 auto 14px",boxShadow:"0 8px 24px rgba(14,165,233,0.18)"}}>🔑</div>
              <p style={{fontSize:17,fontWeight:800,color:"var(--text)",marginBottom:6}}>OpenRouter API Key</p>
              <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.6}}>Free models · No credit card needed</p>
            </div>
            <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer"
              style={{display:"block",padding:"10px 14px",background:"var(--accent-glass)",border:"1px solid var(--border2)",borderRadius:"var(--r-sm)",color:"var(--accent)",fontSize:13,fontWeight:700,textAlign:"center",marginBottom:12,textDecoration:"none"}}>
              🔗 Get free key from OpenRouter →
            </a>
            <input
              className="modal-input"
              placeholder="Paste your OpenRouter API key here..."
              value={keyInput}
              onChange={e=>setKeyInput(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&saveKey()}
              autoFocus
            />
            {apiKey && (
              <p style={{fontSize:11,color:"var(--green)",marginBottom:10,fontWeight:600}}>
                ✅ Current key: {apiKey.slice(0,8)}••••••••
                <button onClick={()=>{ localStorage.removeItem("cs_openrouter_key"); setApiKey(""); showToast("Key removed"); }} style={{marginLeft:10,background:"none",border:"none",color:"var(--red)",cursor:"pointer",fontSize:11,fontWeight:700}}>Remove</button>
              </p>
            )}
            <div className="modal-actions">
              <button className="btn-cancel" onClick={()=>{ if(!testing) setShowKey(false); }}>Cancel</button>
              <button className="btn-create" onClick={saveKey} disabled={!keyInput.trim()}>
                "Save Key"
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chat feed */}
      <div style={{flex:1,overflowY:"auto",padding:"16px 14px 8px",display:"flex",flexDirection:"column",gap:10}}>
        {messages.length === 0 && (
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",padding:"32px 20px",textAlign:"center",gap:14}}>
            <div style={{width:88,height:88,borderRadius:30,background:"var(--accent-glass)",border:"1px solid var(--border2)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:42,boxShadow:"0 8px 32px rgba(14,165,233,0.18)"}}>🤖</div>
            <p style={{fontSize:19,fontWeight:800,color:"var(--text)",letterSpacing:"-0.4px"}}>Ask about your content</p>
            <p style={{fontSize:13,color:"var(--text3)",lineHeight:1.65,maxWidth:260}}>
              {apiKey ? "Ask me anything about your saved topics and resources." : "Add a free OpenRouter API key to get started."}
            </p>
            {!apiKey && (
              <button onClick={()=>setShowKey(true)} style={{padding:"12px 28px",background:"linear-gradient(135deg, var(--accent), var(--accent2))",color:"#fff",border:"none",borderRadius:"var(--r-sm)",fontSize:14,fontWeight:700,cursor:"pointer",boxShadow:"0 4px 16px rgba(14,165,233,0.30)"}}>
                Get Free API Key →
              </button>
            )}
            {apiKey && (
              <div style={{display:"flex",flexDirection:"column",gap:7,width:"100%",maxWidth:300}}>
                {SUGGESTIONS.map(s=>(
                  <button key={s} onClick={()=>{ setInput(s); textareaRef.current?.focus(); }}
                    style={{padding:"10px 14px",border:"1.5px solid var(--glass-border)",borderRadius:14,background:"var(--glass)",color:"var(--text2)",fontSize:13,fontWeight:600,cursor:"pointer",textAlign:"left"}}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.map((m,i) => (
          <div key={i} style={{alignSelf:m.role==="user"?"flex-end":"flex-start",maxWidth:"84%"}}>
            {m.role==="assistant" && (
              <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:5}}>
                <div style={{width:22,height:22,borderRadius:8,background:"linear-gradient(135deg, var(--accent), var(--accent2))",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11}}>🤖</div>
                <span style={{fontSize:11,fontWeight:700,color:"var(--accent)"}}>
                  {m.model ? m.model.split("/")[1]?.replace(":free","") : "AI"}
                </span>
              </div>
            )}
            <div style={{
              padding:"11px 14px",borderRadius:18,
              borderBottomRightRadius:m.role==="user"?5:18,
              borderBottomLeftRadius:m.role==="assistant"?5:18,
              background:m.role==="user"?"linear-gradient(135deg, var(--green), var(--green-deep))":"var(--glass)",
              backdropFilter:m.role==="assistant"?"blur(16px)":"none",
              border:m.role==="assistant"?"1px solid var(--glass-border)":"none",
              color:m.role==="user"?"#fff":"var(--text)",
              fontSize:14,lineHeight:1.6,fontWeight:500,
              boxShadow:m.role==="user"?"0 4px 14px rgba(5,150,105,0.30)":"var(--bubble-shadow)",
              whiteSpace:"pre-wrap",wordBreak:"break-word",
            }}>{m.role==="assistant" ? renderMarkdown(m.content) : m.content}</div>
          </div>
        ))}

        {loading && (
          <div style={{alignSelf:"flex-start",display:"flex",alignItems:"center",gap:8,padding:"10px 14px",background:"var(--glass)",border:"1px solid var(--glass-border)",borderRadius:18,borderBottomLeftRadius:5,boxShadow:"var(--bubble-shadow)"}}>
            {[0,1,2].map(i=>(
              <div key={i} style={{width:7,height:7,borderRadius:"50%",background:"var(--accent)",animation:`pulse 1.2s ease ${i*0.2}s infinite`}}/>
            ))}
          </div>
        )}
        <div ref={bottomRef}/>
      </div>

      {/* Input */}
      <div className="chat-input-bar">
        <div className="chat-input-wrap">
          <textarea
            ref={textareaRef}
            className="chat-input"
            placeholder={apiKey ? "Ask about your content…" : "Add API key first →"}
            value={input}
            onChange={e=>{ setInput(e.target.value); e.target.style.height="auto"; e.target.style.height=Math.min(e.target.scrollHeight,120)+"px"; }}
            onKeyDown={e=>{ if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();} }}
            rows={1}
            disabled={loading}
          />
        </div>
        <button className="send-btn" onClick={send} disabled={!input.trim()||loading}>
          {loading
            ? <div className="splash-spinner" style={{width:16,height:16,borderWidth:2}}/>
            : <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          }
        </button>
      </div>
    </div>
  );
}