import { useState, useRef, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection, getDocs, query, orderBy,
  doc, setDoc, deleteDoc, onSnapshot
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { showToast } from "../lib/toast";
import { extractPdfText as extractPdfTextFromUrl, extractFileText as extractFileTextFromUrl } from "../lib/textExtract";

// ── Groq API — Free, fastest LLM API available ───────────────────────────────
// Free tier: 14,400 req/day, 30 RPM, Llama 3.3 70B
// Get free key: https://console.groq.com/keys (no credit card)
// Key saved to Firebase → syncs across ALL devices automatically
const GROQ_URL        = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_AUDIO_URL  = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct"; // free vision model
const GROQ_AUDIO_MODEL  = "whisper-large-v3-turbo"; // free, fastest whisper

const GROQ_MODELS = [
  { id: "llama-3.3-70b-versatile",                label: "Llama 3.3 70B",   rpm: 30, rpd: 14400 },
  { id: "meta-llama/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout (Vision)", rpm: 30, rpd: 14400 },
  { id: "llama-3.1-8b-instant",                   label: "Llama 3.1 8B",    rpm: 30, rpd: 14400 },
  { id: "gemma2-9b-it",                           label: "Gemma 2 9B",       rpm: 30, rpd: 14400 },
  { id: "mixtral-8x7b-32768",                     label: "Mixtral 8x7B",     rpm: 30, rpd: 14400 },
];

// Max sizes
const MAX_IMAGE_MB = 20;
const MAX_AUDIO_MB = 25;
const MAX_PDF_MB   = 10;

const SUGGESTIONS = [
  "📋 Summarize all my topics",
  "🔗 Find all links I saved",
  "🖼️ What images have I uploaded?",
  "📅 What did I save recently?",
  "💡 Which topic has the most notes?",
];

const timeAgo = ts => {
  if (!ts) return "";
  const d = Date.now() - ts, m = Math.floor(d/60000), h = Math.floor(d/3600000), days = Math.floor(d/86400000);
  if (d < 60000) return "just now";
  if (m < 60)    return `${m}m ago`;
  if (h < 24)    return `${h}h ago`;
  if (days < 7)  return `${days}d ago`;
  return new Date(ts).toLocaleDateString("en", { month:"short", day:"numeric" });
};

export default function AiAssistant() {
  const navigate = useNavigate();
  const uid      = auth.currentUser?.uid;

  const [messages,      setMsgs]        = useState([]);
  const [input,         setInput]        = useState("");
  const [loading,       setLoad]         = useState(false);
  const [streaming,     setStreaming]     = useState(false);
  const [context,       setCtx]          = useState(null);
  const [apiKey,        setApiKey]       = useState("");
  const [keyInput,      setKeyInput]     = useState("");
  const [showKeyModal,  setShowKeyModal] = useState(false);
  const [keyLoading,    setKeyLoading]   = useState(true);
  const [selectedModel, setModel]        = useState(GROQ_MODELS[0].id);
  const [chatId,        setChatId]       = useState(null);
  const [chatList,      setChatList]     = useState([]);
  const [sidebarOpen,   setSidebar]      = useState(false);
  const [renamingId,    setRenamingId]   = useState(null);
  const [renameValue,   setRenameValue]  = useState("");
  const [chatsLoading,  setChatsLoading] = useState(true);
  const [streamBuffer,  setStreamBuffer] = useState("");
  const [attachment,    setAttachment]   = useState(null); // {file, type:"image"|"audio"|"pdf", previewUrl, name, base64}
  const [attLoading,    setAttLoading]   = useState(false);

  const bottomRef     = useRef(null);
  const textareaRef   = useRef(null);
  const abortRef      = useRef(null);
  const fileInputRef  = useRef(null);

  
  useEffect(() => {
    if (!uid) return;
    const ref = doc(db, "users", uid, "settings", "ai");
    const unsub = onSnapshot(ref, snap => {
      const key   = snap.data()?.groqKey || "";
      const model = snap.data()?.groqModel || GROQ_MODELS[0].id;
      setApiKey(key);
      setModel(model);
      setKeyLoading(false);
      if (!key) setShowKeyModal(true);
    }, () => setKeyLoading(false));
    return unsub;
  }, [uid]);

  // ── Load chat list from Firebase (syncs across devices) ──────────────────
  useEffect(() => {
    if (!uid) return;
    const ref   = collection(db, "users", uid, "aiChats");
    const q     = query(ref, orderBy("updatedAt", "desc"));
    const unsub = onSnapshot(q, snap => {
      setChatList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setChatsLoading(false);
    }, () => setChatsLoading(false));
    return unsub;
  }, [uid]);

  // ── Auto-scroll ───────────────────────────────────────────────────────────
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamBuffer]);

  // ── Save key to Firebase ──────────────────────────────────────────────────
  const saveKey = async () => {
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    if (trimmed.length < 20) {
      showToast("❌ Key too short — check and try again");
      return;
    }
    try {
      await setDoc(
        doc(db, "users", uid, "settings", "ai"),
        { groqKey: trimmed, groqModel: selectedModel },
        { merge: true }
      );
      setApiKey(trimmed);
      setKeyInput("");
      setShowKeyModal(false);
      showToast("✅ Key saved to all your devices!");
    } catch { showToast("❌ Failed to save — check connection"); }
  };

  const removeKey = async () => {
    await setDoc(doc(db, "users", uid, "settings", "ai"), { groqKey: "" }, { merge: true });
    setApiKey("");
    setShowKeyModal(true);
  };

  const saveModelPref = async (modelId) => {
    setModel(modelId);
    if (uid) await setDoc(doc(db,"users",uid,"settings","ai"), { groqModel: modelId }, { merge:true });
  };

  // ── Persist chat to Firebase ──────────────────────────────────────────────
  const persistChat = useCallback(async (msgs, id) => {
    if (!uid || msgs.length === 0) return;
    const preview = msgs.find(m => m.role==="user")?.content?.slice(0,60) || "Chat";
    const chats   = chatList;
    const existing = chats.find(c => c.id === id);
    await setDoc(
      doc(db, "users", uid, "aiChats", id),
      {
        title:     existing?.customTitle ? existing.title : preview,
        messages:  msgs.map(m => ({
          role:    m.role,
          content: typeof m.content === "string" ? m.content : "",
          model:   m.model || null,
          error:   m.error || false,
        })),
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  }, [uid, chatList]);

  // ── Shared file processor (used by file picker + paste) ──────────────────
  const processFile = async (file) => {
    const isImage = file.type.startsWith("image/");
    const isAudio = file.type.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|flac|webm|opus)$/i.test(file.name);
    const isPdf   = file.type === "application/pdf" || file.name.endsWith(".pdf");

    if (!isImage && !isAudio && !isPdf) {
      showToast("⚠️ Only images, audio, and PDFs are supported");
      return;
    }
    const maxMB = isImage ? MAX_IMAGE_MB : isAudio ? MAX_AUDIO_MB : MAX_PDF_MB;
    if (file.size > maxMB * 1024 * 1024) {
      showToast(`⚠️ File too large — max ${maxMB}MB`);
      return;
    }

    setAttLoading(true);
    showToast(isImage ? "🖼️ Loading image…" : isAudio ? "🎵 Loading audio…" : "📄 Reading PDF…");

    try {
      if (isImage) {
        const base64    = await fileToBase64(file);
        const previewUrl = URL.createObjectURL(file);
        setAttachment({ file, type:"image", previewUrl, name: file.name || "pasted-image.png", base64, mimeType: file.type || "image/png" });
        showToast("✅ Image ready — ask anything about it!");

      } else if (isAudio) {
        const previewUrl = URL.createObjectURL(file);
        setAttachment({ file, type:"audio", previewUrl, name:file.name, transcribing:true });
        showToast("🎙️ Transcribing audio…");
        const form = new FormData();
        form.append("file", file, file.name);
        form.append("model", GROQ_AUDIO_MODEL);
        form.append("response_format", "text");
        const res = await fetch(GROQ_AUDIO_URL, {
          method:"POST", headers:{"Authorization":`Bearer ${apiKey}`}, body:form
        });
        const transcript = await res.text();
        if (!res.ok) throw new Error(transcript);
        setAttachment({ file, type:"audio", previewUrl, name:file.name, transcript, transcribing:false });
        showToast("✅ Transcribed! Ask anything about it.");

      } else if (isPdf) {
        const text = await extractPdfText(file);
        setAttachment({ file, type:"pdf", previewUrl:null, name:file.name, pdfText:text });
        showToast(`✅ PDF read — ${text.length} chars extracted`);
      }
    } catch(err) {
      console.error("Attachment error:", err);
      showToast("❌ " + (err.message?.slice(0,50) || "Try again"));
      setAttachment(null);
    }
    setAttLoading(false);
  };

  // ── File picker ───────────────────────────────────────────────────────────
  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await processFile(file);
  };

  // ── Ctrl+V / paste image (screenshot, clipboard image) ───────────────────
  const handlePaste = useCallback(async (e) => {
    if (attachment || attLoading) return; // already has attachment
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) { await processFile(file); return; }
      }
    }
    // If no image in clipboard, let normal paste happen (text)
  }, [attachment, attLoading, apiKey]);

  // ── Attach paste handler to window ───────────────────────────────────────
  useEffect(() => {
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [handlePaste]);

  const fileToBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const extractPdfText = async (file) => {
    // Use PDF.js CDN to extract text
    if (!window.pdfjsLib) {
      await new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
        s.onload = res; s.onerror = rej;
        document.head.appendChild(s);
      });
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }
    const buffer   = await file.arrayBuffer();
    const pdf      = await window.pdfjsLib.getDocument({ data: buffer }).promise;
    const texts    = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 20); p++) {
      const page    = await pdf.getPage(p);
      const content = await page.getTextContent();
      texts.push(content.items.map(i => i.str).join(" "));
    }
    return texts.join("\n\n").slice(0, 12000);
  };

  const removeAttachment = () => {
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    setAttachment(null);
  };

  // ── Load Firestore topic context ──────────────────────────────────────────
  const loadContext = async () => {

    try {
      const tSnap = await getDocs(collection(db, "users", uid, "topics"));
      const activeDocs = tSnap.docs.filter(tDoc => !tDoc.data().isArchived);

      const topics = await Promise.all(activeDocs.map(async (tDoc) => {
        const data = tDoc.data();
        const topic = {
          name: data.name || tDoc.id,
          emoji: data.emoji || "",
          subOf: data.parentId || null,
          knownCount: data.resourceCount || 0,
          resources: [],
          fetchFailed: false,
        };

        try {
          const rSnap = await getDocs(
            collection(db, "users", uid, "topics", tDoc.id, "resources")
          );

          for (const rDoc of rSnap.docs) {
            const r = rDoc.data();
            if (!r.type) continue;
            const sTag = r.sessionLabel ? `, session:"${r.sessionLabel}"${r.sessionDate?` (${r.sessionDate})`:""}` : "";
            if (r.type==="text")                      topic.resources.push({ type:"text",  content:r.content?.slice(0,300), tags:r.tags, sTag });
            else if (r.type==="link")                 topic.resources.push({ type:"link",  title:r.linkTitle||r.content?.slice(0,60), url:r.content, tags:r.tags, sTag });
            else if (r.type==="pdf"||r.type==="file") topic.resources.push({ type:"file",  name:r.fileName, fileUrl:r.fileUrl||null, sourceType:r.type, tags:r.tags, sTag });
            else if (r.type==="image")                topic.resources.push({ type:"image", caption:r.caption, fileName:r.fileName, ocrText:r.ocrText?.slice(0,200), tags:r.tags, sTag });
            else if (r.type==="video")                topic.resources.push({ type:"video", name:r.fileName, tags:r.tags, sTag });
            else if (r.type==="audio")                topic.resources.push({ type:"audio", name:r.fileName, tags:r.tags, sTag });
            else                                      topic.resources.push({ type:r.type,  name:r.fileName||r.content?.slice(0,60), sTag });
          }

          if (topic.resources.length === 0 && rSnap.docs.length > 0) {
            console.warn(`[debug] "${topic.name}" has ${rSnap.docs.length} raw resource doc(s) but none matched — raw data:`, rSnap.docs.map(d => d.data()));
          }

        } catch(e) {
          console.warn("Could not load resources for topic:", tDoc.id, e);
          topic.fetchFailed = true;
        }
        return topic;
      }));

      // ── Read actual PDF/.docx/.txt content — capped across the WHOLE account
      // (not per-topic) since this runs on every message here, unlike the
      // per-topic Topic Chat. Cached by URL in lib/textExtract, so repeat
      // messages in the same session don't re-download/re-parse. ────────────
      const readableDocs = [];
      for (const t of topics) {
        for (const r of t.resources) {
          if (r.type === "file" && r.fileUrl) readableDocs.push({ topicName: t.name, name: r.name, fileUrl: r.fileUrl, sourceType: r.sourceType });
          if (readableDocs.length >= 4) break;
        }
        if (readableDocs.length >= 4) break;
      }
      let docContext = "";
      if (readableDocs.length > 0) {
        const cache = window.__csTextExtractCache || {};
        const uncached = readableDocs.filter(d => cache[d.fileUrl] === undefined).length;
        if (uncached > 0) showToast(`📄 Reading ${uncached} document${uncached>1?"s":""}…`);
        const docTexts = await Promise.all(readableDocs.map(async d => {
          const text = d.sourceType === "pdf"
            ? await extractPdfTextFromUrl(d.fileUrl)
            : await extractFileTextFromUrl(d.fileUrl, d.name || "");
          return text ? `--- "${d.name}" (in topic "${d.topicName}") ---\n${text}` : null;
        }));
        docContext = docTexts.filter(Boolean).join("\n\n");
      }

      const lines = [
        `The user has ${topics.length} topics in total.`,
        `Topic names: ${topics.map(t => `"${t.name}"${t.subOf ? " (sub-topic)" : ""}`).join(", ")}.`,
        ``,
        ...topics.map(t => {
          const label = `Topic "${t.name}"${t.subOf ? " — this is a SUB-TOPIC nested inside another topic, not the same as a top-level topic with the same name" : ""}`;
          if (t.fetchFailed) {
            return `${label} — could not load resource details due to a fetch error. The topic record shows approximately ${t.knownCount} resources; do NOT say this topic is empty, say the count is uncertain instead.`;
          }
          return `${label} — ${t.resources.length} resources:\n` +
            (t.resources.length === 0
              ? "  (empty)"
              : t.resources.map((r,i) => {
                  if (r.type==="text")  return `  ${i+1}. [text]${r.sTag||""} ${r.content?.slice(0,80)||""}`;
                  if (r.type==="link")  return `  ${i+1}. [link]${r.sTag||""} ${r.title||""} — ${r.url||""}`;
                  if (r.type==="image") return `  ${i+1}. [image]${r.sTag||""} ${r.fileName||r.caption||""} ${r.ocrText?"OCR:"+r.ocrText.slice(0,60):""}`;
                  if (r.type==="file")  return `  ${i+1}. [file]${r.sTag||""} ${r.name||""}`;
                  if (r.type==="audio") return `  ${i+1}. [audio]${r.sTag||""} ${r.name||""}`;
                  if (r.type==="video") return `  ${i+1}. [video]${r.sTag||""} ${r.name||""}`;
                  return `  ${i+1}. [${r.type}]${r.sTag||""} ${r.name||""}`;
                }).join("\n"));
        })
      ];

      const ctx = (lines.join("\n") + (docContext ? `\n\nDOCUMENT CONTENT (actual text read from PDF/Word/text files above):\n${docContext}` : "")).slice(0, 50000);
      setCtx(ctx);
      return ctx;
    } catch(e) {
      console.error("loadContext error:", e);
      return "Could not load topics.";
    }
  };

  // ── Send with streaming ───────────────────────────────────────────────────
  const send = useCallback(async () => {
    if (!input.trim() && !attachment) return;
    if (loading) return;
    if (!apiKey) { setShowKeyModal(true); return; }

    const userMsg = input.trim();
    const att     = attachment;
    setInput("");
    setAttachment(null);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    // Build display message
    const displayMsg = {
      role:           "user",
      content:        userMsg,
      attachType:     att?.type  || null,
      attachName:     att?.name  || null,
      attachPreview:  att?.previewUrl || null,
      attachTranscript: att?.transcript || null,
    };
    const newMsgs = [...messages, displayMsg];
    setMsgs(newMsgs);
    setLoad(true);
    setStreaming(true);
    setStreamBuffer("");

    try {
      const ctx = await loadContext();
      const systemPrompt = `You are a helpful AI assistant for Chatself — a personal knowledge vault app.

IMPORTANT: The user's COMPLETE data is listed below. You can see ALL their topics and resources.

${ctx}

Rules:
- Some resources show a "session:" tag (e.g. session:"Lecture 1" (2026-07-01)) — this means the user organized it under that class/lecture/date. When asked about a specific session/date/class, ONLY use resources tagged with it.
- Always refer to the EXACT topic names and counts from the data above.
- Never say you can't see topics — all topics are provided above.
- Be concise and helpful.
- Answer in the same language the user writes in.
- Format responses with markdown when helpful.`;
      const history = messages.slice(-12).map(m => ({
        role:    m.role === "assistant" ? "assistant" : "user",
        content: typeof m.content === "string" ? m.content : "",
      }));

      // ── Build the user content for this turn ──
      let userContent;

      if (att?.type === "image" && att.base64) {
        // Vision: send image + text
        const useVisionModel = GROQ_VISION_MODEL;
        userContent = [
          { type:"image_url", image_url:{ url:`data:${att.mimeType};base64,${att.base64}` } },
          { type:"text",      text: userMsg || "Please describe this image in detail." },
        ];
        // Vision needs specific model
        const controller = new AbortController();
        abortRef.current = controller;
        const res = await fetch(GROQ_URL, {
          method:  "POST",
          headers: { "Content-Type":"application/json", "Authorization":`Bearer ${apiKey}` },
          signal:  controller.signal,
          body: JSON.stringify({
            model:       useVisionModel,
            messages:    [
              { role:"system", content: systemPrompt },
              ...history,
              { role:"user", content: userContent },
            ],
            max_tokens:  1024,
            temperature: 0.7,
            stream:      true,
          }),
        });
        await streamResponse(res, newMsgs, useVisionModel);
        return;
      }

      if (att?.type === "audio" && att.transcript) {
        // Audio: inject transcript as context
        userContent = userMsg
          ? `[Audio transcript: "${att.transcript}"]\n\n${userMsg}`
          : `Please summarize or analyze this audio transcript:\n\n"${att.transcript}"`;
      } else if (att?.type === "pdf" && att.pdfText) {
        // PDF: inject extracted text
        userContent = userMsg
          ? `[PDF: ${att.name}]\nContent:\n${att.pdfText.slice(0,6000)}\n\n${userMsg}`
          : `Please summarize this PDF (${att.name}):\n\n${att.pdfText.slice(0,6000)}`;
      } else {
        userContent = userMsg;
      }

      // ── Stream with text model ──
      const controller = new AbortController();
      abortRef.current = controller;
      const res = await fetch(GROQ_URL, {
        method:  "POST",
        headers: { "Content-Type":"application/json", "Authorization":`Bearer ${apiKey}` },
        signal:  controller.signal,
        body: JSON.stringify({
          model:       selectedModel,
          messages:    [
            { role:"system", content: systemPrompt },
            ...history,
            { role:"user", content: userContent },
          ],
          max_tokens:  1024,
          temperature: 0.7,
          stream:      true,
        }),
      });
      await streamResponse(res, newMsgs, selectedModel);

    } catch(e) {
      if (e.name === "AbortError") { setLoad(false); setStreaming(false); return; }
      console.error("Groq error:", e);
      showToast("❌ " + (e.message?.slice(0,60) || "Request failed"));
      setMsgs(prev => [...prev, { role:"assistant", content:"Sorry, couldn't get a response. Please try again.", error:true }]);
      setStreamBuffer("");
      setLoad(false);
      setStreaming(false);
    }
  }, [input, attachment, loading, apiKey, messages, context, chatId, selectedModel, persistChat]);

  // ── Stream reader helper ─────────────────────────────────────────────────
  const streamResponse = async (res, prevMsgs, modelUsed) => {
    if (!res.ok) {
      const data = await res.json().catch(()=>({}));
      const err  = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 401) { showToast("❌ Invalid API key"); setShowKeyModal(true); setLoad(false); setStreaming(false); return; }
      if (res.status === 429) {
        const idx  = GROQ_MODELS.findIndex(m => m.id === selectedModel);
        const next = GROQ_MODELS[(idx + 1) % GROQ_MODELS.length];
        saveModelPref(next.id);
        showToast(`⚠️ Rate limit → switched to ${next.label}`);
        setLoad(false); setStreaming(false); return;
      }
      throw new Error(err);
    }
    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let   full    = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream:true });
      for (const line of chunk.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        const json = line.slice(6);
        if (json === "[DONE]") break;
        try {
          const delta = JSON.parse(json)?.choices?.[0]?.delta?.content;
          if (delta) { full += delta; setStreamBuffer(prev => prev + delta); }
        } catch {}
      }
    }
    const finalMsgs = [...prevMsgs, { role:"assistant", content:full, model:modelUsed }];
    setMsgs(finalMsgs);
    setStreamBuffer("");
    let cid = chatId;
    if (!cid) { cid = Date.now().toString(); setChatId(cid); }
    await persistChat(finalMsgs, cid);
    setLoad(false);
    setStreaming(false);
    abortRef.current = null;
  };

    const stopStream = () => {
    abortRef.current?.abort();
    setLoad(false);
    setStreaming(false);
    if (streamBuffer) {
      setMsgs(prev => [...prev, { role:"assistant", content:streamBuffer, model:selectedModel }]);
      setStreamBuffer("");
    }
  };

  // ── Chat management ───────────────────────────────────────────────────────
  const openChat = chat => {
    setMsgs(chat.messages || []);
    setChatId(chat.id);
    setSidebar(false);
    setInput("");
    setStreamBuffer("");
  };

  const newChat = () => {
    setMsgs([]); setChatId(null); setInput(""); setSidebar(false); setStreamBuffer("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  };

  const deleteChat = async (id, e) => {
    e.stopPropagation();
    try {
      await deleteDoc(doc(db,"users",uid,"aiChats",id));
      if (chatId === id) newChat();
      showToast("🗑️ Deleted");
    } catch { showToast("Failed to delete"); }
  };

  const startRename  = (chat, e) => { e.stopPropagation(); setRenamingId(chat.id); setRenameValue(chat.title); };
  const confirmRename = async id => {
    const title = renameValue.trim();
    if (title) {
      try { await setDoc(doc(db,"users",uid,"aiChats",id), { title, customTitle:true }, { merge:true }); }
      catch {}
    }
    setRenamingId(null);
  };

  const copyText  = t => navigator.clipboard.writeText(typeof t==="string"?t:String(t??"")).then(()=>showToast("📋 Copied!"));
  const retryLast = () => {
    const last = [...messages].reverse().find(m=>m.role==="user");
    if (last) { setInput(last.content); setTimeout(send, 50); }
  };

  // ── Markdown renderer ─────────────────────────────────────────────────────
  const renderMarkdown = (rawText) => {
    const text  = typeof rawText === "string" ? rawText : String(rawText ?? "");
    const lines = text.split("\n");
    const out   = []; let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      // Code block
      if (line.startsWith("```")) {
        const lang = line.slice(3).trim(), code = []; i++;
        while (i < lines.length && !lines[i].startsWith("```")) { code.push(lines[i]); i++; }
        out.push(
          <div key={i} style={{margin:"8px 0",borderRadius:10,overflow:"hidden",
            background:"rgba(0,0,0,0.28)",border:"1px solid rgba(255,255,255,0.08)"}}>
            {lang && <div style={{padding:"3px 12px",fontSize:10,fontWeight:700,
              color:"rgba(255,255,255,0.4)",borderBottom:"1px solid rgba(255,255,255,0.07)",
              fontFamily:"monospace",textTransform:"uppercase"}}>{lang}</div>}
            <pre style={{margin:0,padding:"10px 12px",fontSize:12,lineHeight:1.7,
              fontFamily:"monospace",overflowX:"auto",color:"#e2e8f0",
              whiteSpace:"pre-wrap",wordBreak:"break-all"}}>{code.join("\n")}</pre>
          </div>
        );
        i++; continue;
      }
      if (/^### /.test(line)) { out.push(<div key={i} style={{fontWeight:800,fontSize:13,marginTop:12,marginBottom:3,color:"var(--text)"}}>{renderInline(line.slice(4))}</div>); i++; continue; }
      if (/^## /.test(line))  { out.push(<div key={i} style={{fontWeight:800,fontSize:14,marginTop:14,marginBottom:4,color:"var(--text)",borderBottom:"1px solid var(--border)",paddingBottom:4}}>{renderInline(line.slice(3))}</div>); i++; continue; }
      if (/^# /.test(line))   { out.push(<div key={i} style={{fontWeight:900,fontSize:15,marginTop:14,marginBottom:5,color:"var(--text)"}}>{renderInline(line.slice(2))}</div>); i++; continue; }
      if (/^---+$/.test(line.trim())) { out.push(<hr key={i} style={{border:"none",borderTop:"1px solid var(--border)",margin:"10px 0"}}/>); i++; continue; }
      if (/^[*\-] /.test(line)) {
        out.push(<div key={i} style={{display:"flex",gap:8,marginTop:3,alignItems:"flex-start"}}>
          <span style={{color:"var(--accent)",marginTop:4,flexShrink:0,fontSize:10}}>●</span>
          <span style={{lineHeight:1.65}}>{renderInline(line.replace(/^[*\-] /,""))}</span>
        </div>); i++; continue;
      }
      if (/^\d+\. /.test(line)) {
        const n = line.match(/^(\d+)\./)[1];
        out.push(<div key={i} style={{display:"flex",gap:8,marginTop:3,alignItems:"flex-start"}}>
          <span style={{color:"var(--accent)",minWidth:20,fontWeight:700,fontSize:12,marginTop:2,flexShrink:0,textAlign:"right"}}>{n}.</span>
          <span style={{lineHeight:1.65}}>{renderInline(line.replace(/^\d+\. /,""))}</span>
        </div>); i++; continue;
      }
      if (/^> /.test(line)) {
        out.push(<div key={i} style={{borderLeft:"3px solid var(--accent)",paddingLeft:10,margin:"4px 0",color:"var(--text3)",fontStyle:"italic",fontSize:13}}>{renderInline(line.slice(2))}</div>); i++; continue;
      }
      if (line.trim()==="") { out.push(<div key={i} style={{height:6}}/>); i++; continue; }
      out.push(<div key={i} style={{marginTop:2,lineHeight:1.7}}>{renderInline(line)}</div>);
      i++;
    }
    return out;
  };

  const renderInline = text => {
    if (!text) return null;
    const parts = text.split(/(\[([^\]]+)\]\((https?:\/\/[^)]+)\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|https?:\/\/[^\s,)>\]]+)/g);
    const result = []; let j = 0;
    while (j < parts.length) {
      const p = parts[j];
      if (!p) { j++; continue; }
      if (p.startsWith("[") && p.includes("](")) {
        const m = p.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
        if (m) { result.push(<a key={j} href={m[2]} target="_blank" rel="noopener noreferrer" style={{color:"var(--accent)",textDecoration:"underline",textDecorationColor:"rgba(14,165,233,0.4)",wordBreak:"break-all",fontWeight:500}}>{m[1]}</a>); j+=4; continue; }
      }
      if (p.startsWith("**")&&p.endsWith("**")&&p.length>4) { result.push(<strong key={j} style={{fontWeight:800,color:"var(--text)"}}>{p.slice(2,-2)}</strong>); j++; continue; }
      if (p.startsWith("*") &&p.endsWith("*") &&p.length>2) { result.push(<em key={j}>{p.slice(1,-1)}</em>); j++; continue; }
      if (p.startsWith("`") &&p.endsWith("`") &&p.length>2) { result.push(<code key={j} style={{background:"rgba(14,165,233,0.12)",padding:"1px 6px",borderRadius:5,fontSize:12,fontFamily:"monospace",color:"var(--accent)",border:"1px solid rgba(14,165,233,0.18)"}}>{p.slice(1,-1)}</code>); j++; continue; }
      if (/^https?:\/\//.test(p)) { result.push(<a key={j} href={p} target="_blank" rel="noopener noreferrer" style={{color:"var(--accent)",textDecoration:"underline",wordBreak:"break-all",fontSize:13}}>{p.length>48?p.slice(0,45)+"…":p}</a>); j++; continue; }
      result.push(<span key={j}>{p}</span>);
      j++;
    }
    return result;
  };

  const modelInfo = GROQ_MODELS.find(m => m.id === selectedModel) || GROQ_MODELS[0];

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="home-page" style={{position:"relative",overflow:"hidden"}}>

      {/* ══ API Key Modal ══ */}
      {showKeyModal && (
        <div className="modal-overlay" onClick={()=>{ if (apiKey) setShowKeyModal(false); }}>
          <div className="modal-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"92vh",overflowY:"auto"}}>
            <div className="modal-handle"/>
            <div style={{textAlign:"center",marginBottom:18}}>
              <div style={{width:64,height:64,borderRadius:20,
                background:"linear-gradient(135deg,rgba(14,165,233,0.12),rgba(99,102,241,0.12))",
                border:"1px solid rgba(14,165,233,0.25)",
                display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,
                margin:"0 auto 12px"}}>⚡</div>
              <p style={{fontSize:17,fontWeight:800,color:"var(--text)",marginBottom:4}}>Groq API Key</p>
              <p style={{fontSize:12,color:"var(--text3)",lineHeight:1.6}}>
                Free · 14,400 requests/day · fastest available<br/>
                Key saved to Firebase — synced across your devices
              </p>
            </div>

            {/* Steps */}
            <div style={{background:"var(--bg3)",borderRadius:14,padding:"12px 14px",marginBottom:12,border:"1px solid var(--border)"}}>
                            <p style={{fontSize:12,fontWeight:800,color:"var(--text)",marginBottom:10}}>How to get your key (1 minute):</p>
              {[
                ["1","Open the link below → Sign up (free)"],
                ["2","Click \"Create API Key\""],
                ["3","Copy your key (starts with gsk_)"],
                ["4","Paste it below → Save"],
              ].map(([n,t])=>(
                <div key={n} style={{display:"flex",gap:10,alignItems:"center",marginBottom:7}}>
                  <div style={{width:22,height:22,borderRadius:"50%",flexShrink:0,
                    background:"var(--accent)",display:"flex",alignItems:"center",
                    justifyContent:"center",fontSize:11,fontWeight:800,color:"#fff"}}>{n}</div>
                  <span style={{fontSize:13,color:"var(--text2)"}}>{t}</span>
                </div>
              ))}
            </div>

            <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer"
              style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                padding:"12px 16px",
                background:"linear-gradient(135deg,#0ea5e9,#6366f1)",
                borderRadius:14,color:"#fff",fontSize:14,fontWeight:700,
                marginBottom:12,textDecoration:"none",
                boxShadow:"0 4px 14px rgba(14,165,233,0.35)"}}>
              ⚡ Groq Console → Free Key
            </a>

            <input className="modal-input"
              placeholder="Paste your gsk_... key here"              value={keyInput}
              onChange={e=>setKeyInput(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&saveKey()}
              autoFocus={!apiKey}
            />

            {/* Model selector */}
            <p style={{fontSize:12,fontWeight:700,color:"var(--text2)",marginBottom:6}}>Choose a model:</p>            <div style={{display:"flex",flexDirection:"column",gap:5,marginBottom:12}}>
              {GROQ_MODELS.map(m=>(
                <div key={m.id}
                  onClick={()=>setModel(m.id)}
                  style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",
                    borderRadius:11,border:`1.5px solid ${selectedModel===m.id?"var(--accent)":"var(--border)"}`,
                    background:selectedModel===m.id?"rgba(14,165,233,0.06)":"var(--glass)",cursor:"pointer"}}>
                  <div style={{width:18,height:18,borderRadius:"50%",border:`2px solid ${selectedModel===m.id?"var(--accent)":"var(--border)"}`,
                    display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                    {selectedModel===m.id && <div style={{width:8,height:8,borderRadius:"50%",background:"var(--accent)"}}/>}
                  </div>
                  <div style={{flex:1}}>
                    <p style={{fontSize:13,fontWeight:700,color:"var(--text)"}}>{m.label}</p>
                    <p style={{fontSize:10,color:"var(--text3)"}}>{m.rpd.toLocaleString()} req/day · {m.rpm} RPM</p>
                  </div>
                  {m.id === GROQ_MODELS[0].id && (
                    <span style={{fontSize:10,fontWeight:700,color:"var(--accent)",
                      background:"rgba(14,165,233,0.1)",padding:"2px 7px",borderRadius:6}}>Best</span>
                  )}
                </div>
              ))}
            </div>

            {apiKey && (
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",
                padding:"8px 12px",background:"rgba(14,165,233,0.08)",
                border:"1px solid rgba(14,165,233,0.2)",borderRadius:10,marginBottom:10}}>
                <p style={{fontSize:12,color:"var(--accent)",fontWeight:600}}>
                  ✅ Saved: {apiKey.slice(0,10)}••• (all devices)
                </p>
                <button onClick={removeKey}
                  style={{background:"none",border:"none",color:"var(--red)",
                    cursor:"pointer",fontSize:11,fontWeight:700}}>Remove</button>
              </div>
            )}

            <div style={{background:"rgba(14,165,233,0.05)",borderRadius:10,padding:"10px 12px",
              marginBottom:14,border:"1px solid rgba(14,165,233,0.12)"}}>
              <p style={{fontSize:11,color:"var(--text3)",lineHeight:1.65}}>
                ✅ Completely free — no credit card required<br/>
                ✅ 14,400 requests/day — resets automatically<br/>
                ✅ Fastest free model — under 0.5s response<br/>
                ✅ Firebase sync — same key on every device
              </p>
            </div>

            <div className="modal-actions">
              {apiKey && <button className="btn-cancel" onClick={()=>setShowKeyModal(false)}>Cancel</button>}
              <button className="btn-create" onClick={saveKey} disabled={!keyInput.trim()} style={{flex:1}}>
                ✅ Save to All Devices
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ History Sidebar ══ */}
      {sidebarOpen && (
        <div style={{position:"absolute",inset:0,zIndex:200,display:"flex"}}>
          <div style={{position:"absolute",inset:0,background:"rgba(0,0,0,0.45)",backdropFilter:"blur(4px)"}}
            onClick={()=>setSidebar(false)}/>
          <div style={{position:"relative",zIndex:1,width:"82%",maxWidth:320,height:"100%",
            background:"var(--bg2)",borderRight:"1px solid var(--border)",
            display:"flex",flexDirection:"column",
            boxShadow:"4px 0 32px rgba(0,0,0,0.28)",
            animation:"slideInLeft 0.22s cubic-bezier(.4,0,.2,1)"}}>

            <div style={{padding:`max(16px, calc(env(safe-area-inset-top) + 12px)) 16px 12px`,
              borderBottom:"1px solid var(--border)",
              display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <div>
                <p style={{fontSize:16,fontWeight:800,color:"var(--text)"}}>Chat History</p>
                <p style={{fontSize:11,color:"var(--accent)",fontWeight:600,marginTop:1}}>☁️ Synced · all devices</p>
              </div>
              <button onClick={()=>setSidebar(false)}
                style={{width:32,height:32,borderRadius:"50%",border:"none",
                  background:"var(--bg3)",color:"var(--text3)",fontSize:16,cursor:"pointer",
                  display:"flex",alignItems:"center",justifyContent:"center"}}>✕</button>
            </div>

            <div style={{padding:"10px 10px 6px"}}>
              <button onClick={newChat}
                style={{width:"100%",padding:"11px 14px",
                  background:"linear-gradient(135deg,var(--accent),#6366f1)",
                  border:"none",borderRadius:14,color:"#fff",fontSize:14,fontWeight:700,
                  cursor:"pointer",display:"flex",alignItems:"center",gap:8,
                  boxShadow:"0 4px 14px rgba(14,165,233,0.30)"}}>
                <span style={{fontSize:18}}>✏️</span> New Chat
              </button>
            </div>

            <div style={{flex:1,overflowY:"auto",padding:"4px 8px 20px"}}>
              {chatsLoading ? (
                <div style={{padding:"24px",textAlign:"center",color:"var(--text4)",fontSize:13}}>Loading…</div>
              ) : chatList.length === 0 ? (
                <div style={{padding:"32px 16px",textAlign:"center",color:"var(--text4)",fontSize:13}}>
                  No chats yet.<br/>Start a conversation!
                </div>
              ) : chatList.map(chat=>(
                <div key={chat.id}
                  onClick={()=>renamingId!==chat.id&&openChat(chat)}
                  style={{display:"flex",alignItems:"center",gap:9,
                    padding:"11px 10px",borderRadius:12,cursor:"pointer",
                    background:chat.id===chatId?"rgba(14,165,233,0.08)":"transparent",
                    border:chat.id===chatId?"1px solid rgba(14,165,233,0.2)":"1px solid transparent",
                    marginBottom:3,transition:"background 0.15s"}}>
                  <div style={{width:34,height:34,borderRadius:10,flexShrink:0,
                    background:"linear-gradient(135deg,rgba(14,165,233,0.12),rgba(99,102,241,0.12))",
                    border:"1px solid rgba(14,165,233,0.15)",
                    display:"flex",alignItems:"center",justifyContent:"center",fontSize:15}}>💬</div>
                  <div style={{flex:1,minWidth:0}}>
                    {renamingId===chat.id ? (
                      <input autoFocus value={renameValue}
                        onClick={e=>e.stopPropagation()}
                        onChange={e=>setRenameValue(e.target.value)}
                        onBlur={()=>confirmRename(chat.id)}
                        onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();confirmRename(chat.id);}if(e.key==="Escape"){e.preventDefault();setRenamingId(null);}}}
                        style={{width:"100%",fontSize:13,fontWeight:600,color:"var(--text)",
                          background:"var(--bg3)",border:"1px solid var(--border)",
                          borderRadius:7,padding:"3px 7px",marginBottom:2,outline:"none"}}/>
                    ) : (
                      <p style={{fontSize:13,fontWeight:600,color:"var(--text)",
                        overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",marginBottom:2}}>
                        {chat.title}
                      </p>
                    )}
                    <p style={{fontSize:10,color:"var(--text4)"}}>
                      {(chat.messages||[]).length} msgs · {timeAgo(chat.updatedAt)}
                    </p>
                  </div>
                  <button onClick={e=>startRename(chat,e)}
                    style={{width:26,height:26,borderRadius:"50%",border:"none",background:"transparent",
                      color:"var(--text4)",fontSize:12,cursor:"pointer",flexShrink:0,
                      display:"flex",alignItems:"center",justifyContent:"center"}}>✏️</button>
                  <button onClick={e=>deleteChat(chat.id,e)}
                    style={{width:26,height:26,borderRadius:"50%",border:"none",background:"transparent",
                      color:"var(--text4)",fontSize:13,cursor:"pointer",flexShrink:0,
                      display:"flex",alignItems:"center",justifyContent:"center"}}>🗑️</button>
                </div>
              ))}
            </div>

            <div style={{padding:"10px 12px",borderTop:"1px solid var(--border)",display:"flex",flexDirection:"column",gap:6}}>
              <button onClick={()=>{setSidebar(false);setShowKeyModal(true);}}
                style={{width:"100%",padding:"9px 14px",border:"1px solid var(--border)",
                  borderRadius:11,background:"var(--glass)",color:"var(--text3)",
                  fontSize:12,fontWeight:600,cursor:"pointer",
                  display:"flex",alignItems:"center",gap:8}}>
                🔑 {apiKey?`Key: ${apiKey.slice(0,10)}•••`:"Add Groq Key"}
              </button>
              <div style={{display:"flex",gap:5}}>
                {GROQ_MODELS.slice(0,2).map(m=>(
                  <button key={m.id} onClick={()=>saveModelPref(m.id)}
                    style={{flex:1,padding:"6px 8px",borderRadius:9,border:`1.5px solid ${selectedModel===m.id?"var(--accent)":"var(--border)"}`,
                      background:selectedModel===m.id?"rgba(14,165,233,0.08)":"var(--glass)",
                      color:selectedModel===m.id?"var(--accent)":"var(--text3)",
                      fontSize:10,fontWeight:700,cursor:"pointer"}}>
                    {m.label.split(" ").slice(0,2).join(" ")}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ Header ══ */}
      <div className="home-header">
        <div style={{display:"flex",alignItems:"center",gap:2}}>
          <button className="btn-icon" onClick={()=>navigate("/", { replace: true })}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
          <button className="btn-icon" onClick={()=>setSidebar(true)}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
        </div>

        <div style={{display:"flex",alignItems:"center",gap:8,flex:1,justifyContent:"center"}}>
          <div style={{width:32,height:32,borderRadius:10,
            background:"linear-gradient(135deg,#0ea5e9,#6366f1)",
            display:"flex",alignItems:"center",justifyContent:"center",fontSize:15,
            boxShadow:"0 4px 12px rgba(14,165,233,0.35)"}}>⚡</div>
          <div>
            <p style={{fontSize:15,fontWeight:800,color:"var(--text)",letterSpacing:"-0.3px"}}>AI Assistant</p>
            <div style={{display:"flex",alignItems:"center",gap:5}}>
              <div style={{width:6,height:6,borderRadius:"50%",
                background:apiKey?"var(--accent)":"#f59e0b",
                boxShadow:apiKey?"0 0 6px var(--accent)":"none"}}/>
              <p style={{fontSize:10,fontWeight:700,
                color:apiKey?"var(--accent)":"#f59e0b"}}>
                {keyLoading?"Loading…":apiKey?`Groq · ${modelInfo.label}`:"Key needed"}
              </p>
            </div>
          </div>
        </div>

        <button className="btn-icon" onClick={newChat} title="New Chat">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
          </svg>
        </button>
      </div>

      {/* ══ Chat Feed ══ */}
      <div style={{flex:1,overflowY:"auto",padding:"16px 14px 8px",
        display:"flex",flexDirection:"column",gap:10}}>

        {/* Empty state */}
        {messages.length===0 && !streaming && (
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",
            padding:"28px 20px 16px",textAlign:"center",gap:12}}>
            <div style={{width:84,height:84,borderRadius:26,
              background:"linear-gradient(135deg,rgba(14,165,233,0.1),rgba(99,102,241,0.1))",
              border:"1px solid rgba(14,165,233,0.2)",
              display:"flex",alignItems:"center",justifyContent:"center",fontSize:40}}>⚡</div>
            <div>
              <p style={{fontSize:19,fontWeight:800,color:"var(--text)",letterSpacing:"-0.4px",marginBottom:5}}>
                Ask about your content
              </p>
              <p style={{fontSize:12,color:"var(--text3)",lineHeight:1.6,maxWidth:260}}>
                {apiKey
                  ? `Powered by Groq — fastest free AI.\n${modelInfo.label} · 14,400 req/day · Cross-device sync`
                  : "Add your free Groq API key to get started."}
              </p>
            </div>
            <div style={{display:"flex",gap:5,flexWrap:"wrap",justifyContent:"center",maxWidth:290}}>
              {["⚡ Fastest free AI","☁️ Cross-device","🆓 14,400/day","🔄 Auto-reset"].map(t=>(
                <div key={t} style={{padding:"4px 10px",borderRadius:20,
                  background:"var(--glass)",border:"1px solid var(--glass-border)",
                  fontSize:10,fontWeight:700,color:"var(--text2)"}}>{t}</div>
              ))}
            </div>
            {!apiKey ? (
              <button onClick={()=>setShowKeyModal(true)}
                style={{padding:"12px 28px",
                  background:"linear-gradient(135deg,#0ea5e9,#6366f1)",
                  color:"#fff",border:"none",borderRadius:14,fontSize:14,fontWeight:700,
                  cursor:"pointer",boxShadow:"0 4px 16px rgba(14,165,233,0.35)"}}>
                ⚡ Add Free Groq Key →
              </button>
            ) : (
              <div style={{display:"flex",flexDirection:"column",gap:6,width:"100%",maxWidth:310}}>
                {SUGGESTIONS.map(s=>(
                  <button key={s}
                    onClick={()=>{setInput(s.replace(/^[^\s]+ /,""));textareaRef.current?.focus();}}
                    style={{padding:"10px 14px",border:"1.5px solid var(--glass-border)",
                      borderRadius:13,background:"var(--glass)",color:"var(--text2)",
                      fontSize:13,fontWeight:600,cursor:"pointer",textAlign:"left"}}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Messages */}
        {messages.map((m,i)=>(
          <div key={i}
            style={{alignSelf:m.role==="user"?"flex-end":"flex-start",
              maxWidth:"88%",display:"flex",flexDirection:"column",
              alignItems:m.role==="user"?"flex-end":"flex-start",gap:3}}>

            {m.role==="assistant" && (
              <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:2,paddingLeft:2}}>
                <div style={{width:18,height:18,borderRadius:6,
                  background:"linear-gradient(135deg,#0ea5e9,#6366f1)",
                  display:"flex",alignItems:"center",justifyContent:"center",fontSize:9}}>⚡</div>
                <span style={{fontSize:10,fontWeight:700,color:"var(--accent)"}}>
                  {GROQ_MODELS.find(x=>x.id===m.model)?.label || "Groq AI"}
                </span>
              </div>
            )}

           <div className="ai-copyable" style={{
              padding:"11px 14px",borderRadius:18,
              borderBottomRightRadius:m.role==="user"?5:18,
              borderBottomLeftRadius:m.role==="assistant"?5:18,
              background:m.role==="user"
                ?"linear-gradient(135deg,var(--green),var(--green-deep))"
                :m.error?"rgba(220,38,38,0.08)":"var(--glass)",
              backdropFilter:m.role==="assistant"?"blur(16px)":"none",
              border:m.role==="assistant"
                ?m.error?"1px solid rgba(220,38,38,0.2)":"1px solid var(--glass-border)":"none",
              color:m.role==="user"?"#fff":m.error?"var(--red)":"var(--text)",
              fontSize:14,lineHeight:1.6,fontWeight:500,
              boxShadow:m.role==="user"?"0 4px 14px rgba(5,150,105,0.28)":"var(--bubble-shadow)",
              wordBreak:"break-word",WebkitUserSelect:"text",userSelect:"text",
            }}>
              {/* Attachment display in bubble */}
              {m.attachType==="image" && m.attachPreview && (
                <img src={m.attachPreview} alt={m.attachName}
                  style={{maxWidth:200,maxHeight:200,borderRadius:10,
                    display:"block",objectFit:"cover",
                    marginBottom:m.content?8:0,border:"2px solid rgba(255,255,255,0.15)"}}/>
              )}
              {m.attachType==="audio" && (
                <div style={{display:"flex",alignItems:"center",gap:7,padding:"6px 10px",
                  borderRadius:10,background:"rgba(255,255,255,0.12)",
                  marginBottom:m.content?8:0}}>
                  <span style={{fontSize:16}}>🎵</span>
                  <div>
                    <p style={{fontSize:12,fontWeight:700,color:"#fff"}}>{m.attachName}</p>
                    {m.attachTranscript && (
                      <p style={{fontSize:10,color:"rgba(255,255,255,0.7)",marginTop:1}}>
                        "{m.attachTranscript.slice(0,50)}…"
                      </p>
                    )}
                  </div>
                </div>
              )}
              {m.attachType==="pdf" && (
                <div style={{display:"flex",alignItems:"center",gap:7,padding:"6px 10px",
                  borderRadius:10,background:"rgba(255,255,255,0.12)",
                  marginBottom:m.content?8:0}}>
                  <span style={{fontSize:16}}>📄</span>
                  <p style={{fontSize:12,fontWeight:700,color:"#fff"}}>{m.attachName}</p>
                </div>
              )}
              {m.role==="assistant" ? renderMarkdown(m.content) : m.content}
            </div>

            <div style={{display:"flex",gap:4,
              paddingLeft:m.role==="user"?0:4,paddingRight:m.role==="user"?4:0}}>
              <button onClick={()=>copyText(m.content)}
                style={{padding:"3px 9px",borderRadius:20,border:"1px solid var(--border)",
                  background:"var(--glass)",color:"var(--text3)",fontSize:10,fontWeight:700,cursor:"pointer"}}>
                📋 Copy
              </button>
              {m.role==="user" && (
                <button onClick={()=>setInput(m.content)}
                  style={{padding:"3px 9px",borderRadius:20,border:"1px solid var(--border)",
                    background:"var(--glass)",color:"var(--text3)",fontSize:10,fontWeight:700,cursor:"pointer"}}>
                  ✏️ Edit
                </button>
              )}
              {m.role==="assistant" && i===messages.length-1 && !loading && (
                <button onClick={retryLast}
                  style={{padding:"3px 9px",borderRadius:20,border:"1px solid var(--border)",
                    background:"var(--glass)",color:"var(--text3)",fontSize:10,fontWeight:700,cursor:"pointer"}}>
                  🔄 Retry
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Streaming bubble */}
        {streaming && streamBuffer && (
          <div style={{alignSelf:"flex-start",maxWidth:"88%",display:"flex",flexDirection:"column",gap:3}}>
            <div style={{display:"flex",alignItems:"center",gap:5,marginBottom:2,paddingLeft:2}}>
              <div style={{width:18,height:18,borderRadius:6,
                background:"linear-gradient(135deg,#0ea5e9,#6366f1)",
                display:"flex",alignItems:"center",justifyContent:"center",fontSize:9}}>⚡</div>
              <span style={{fontSize:10,fontWeight:700,color:"var(--accent)"}}>
                {modelInfo.label} · typing…
              </span>
            </div>
           <div className="ai-copyable" style={{padding:"11px 14px",borderRadius:18,borderBottomLeftRadius:5,
              background:"var(--glass)",backdropFilter:"blur(16px)",
              border:"1px solid var(--glass-border)",color:"var(--text)",
              fontSize:14,lineHeight:1.6,fontWeight:500,
              boxShadow:"var(--bubble-shadow)",wordBreak:"break-word",
              WebkitUserSelect:"text",userSelect:"text"}}>
              {renderMarkdown(streamBuffer)}
              <span style={{display:"inline-block",width:2,height:14,
                background:"var(--accent)",marginLeft:2,borderRadius:1,
                animation:"pulse 0.8s ease infinite",verticalAlign:"text-bottom"}}/>
            </div>
          </div>
        )}

        {/* Loading dots (before streaming starts) */}
        {loading && !streamBuffer && (
          <div style={{alignSelf:"flex-start",display:"flex",alignItems:"center",gap:6,
            padding:"12px 16px",background:"var(--glass)",border:"1px solid var(--glass-border)",
            borderRadius:18,borderBottomLeftRadius:5,boxShadow:"var(--bubble-shadow)"}}>
            {[0,1,2].map(i=>(
              <div key={i} style={{width:7,height:7,borderRadius:"50%",background:"var(--accent)",
                animation:`pulse 1.2s ease ${i*0.2}s infinite`}}/>
            ))}
          </div>
        )}
        <div ref={bottomRef}/>
      </div>

      {/* ══ Attachment preview ══ */}
      {(attachment || attLoading) && (
        <div style={{margin:"0 14px 8px",padding:"8px 10px",borderRadius:14,
          background:"var(--glass)",border:"1px solid var(--glass-border)",
          display:"flex",alignItems:"center",gap:10}}>
          {attLoading ? (
            <>
              <div style={{width:40,height:40,borderRadius:10,flexShrink:0,
                background:"var(--bg3)",display:"flex",alignItems:"center",
                justifyContent:"center",fontSize:20}}>⏳</div>
              <div style={{flex:1}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text)"}}>Processing…</p>
                <p style={{fontSize:10,color:"var(--text3)"}}>Please wait</p>
              </div>
            </>
          ) : attachment?.type === "image" ? (
            <>
              <img src={attachment.previewUrl} alt={attachment.name}
                style={{width:44,height:44,borderRadius:10,objectFit:"cover",flexShrink:0}}/>
              <div style={{flex:1,minWidth:0}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text)",
                  overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{attachment.name}</p>
                <p style={{fontSize:10,color:"var(--accent)"}}>🖼️ Image · Vision AI</p>
              </div>
            </>
          ) : attachment?.type === "audio" ? (
            <>
              <div style={{width:44,height:44,borderRadius:10,flexShrink:0,
                background:"linear-gradient(135deg,rgba(139,92,246,0.15),rgba(99,102,241,0.15))",
                border:"1px solid rgba(139,92,246,0.2)",
                display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>🎵</div>
              <div style={{flex:1,minWidth:0}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text)",
                  overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{attachment.name}</p>
                <p style={{fontSize:10,color:attachment.transcribing?"#f59e0b":"#8b5cf6"}}>
                  {attachment.transcribing?"⏳ Transcribing…":"✅ Transcribed · Whisper"}
                </p>
                {attachment.transcript && (
                  <p style={{fontSize:10,color:"var(--text3)",marginTop:2,
                    overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                    "{attachment.transcript.slice(0,60)}…"
                  </p>
                )}
              </div>
            </>
          ) : attachment?.type === "pdf" ? (
            <>
              <div style={{width:44,height:44,borderRadius:10,flexShrink:0,
                background:"linear-gradient(135deg,rgba(239,68,68,0.12),rgba(220,38,38,0.12))",
                border:"1px solid rgba(239,68,68,0.2)",
                display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>📄</div>
              <div style={{flex:1,minWidth:0}}>
                <p style={{fontSize:12,fontWeight:700,color:"var(--text)",
                  overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{attachment.name}</p>
                <p style={{fontSize:10,color:"var(--red)"}}>
                  ✅ PDF · {attachment.pdfText?.length?.toLocaleString()} chars
                </p>
              </div>
            </>
          ) : null}
          {!attLoading && (
            <button onClick={removeAttachment}
              style={{width:26,height:26,borderRadius:"50%",border:"none",
                background:"var(--bg3)",color:"var(--text3)",fontSize:14,
                cursor:"pointer",flexShrink:0,display:"flex",
                alignItems:"center",justifyContent:"center"}}>✕</button>
          )}
        </div>
      )}

      {/* ══ Input bar ══ */}
      <div className="chat-input-bar">
        {/* Hidden file input */}
        <input ref={fileInputRef} type="file"
          accept="image/*,audio/*,.pdf,audio/mp3,audio/wav,audio/ogg,audio/m4a"
          style={{display:"none"}} onChange={handleFileSelect}/>

        {/* Attach button */}
        <button className="btn-icon" style={{flexShrink:0,position:"relative"}}
          onClick={()=>fileInputRef.current?.click()}
          disabled={loading||attLoading||!!attachment}
          title="Attach image/audio/PDF · or Ctrl+V to paste">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/>
          </svg>
        </button>
        <div className="chat-input-wrap" style={{position:"relative"}}>
          <textarea ref={textareaRef} className="chat-input"
            placeholder={apiKey ? (attachment ? "Add a question (or send as-is)…" : "Ask anything… or Ctrl+V to paste image") : "Add Groq API key first →"}
            value={input}
            onChange={e=>{setInput(e.target.value);e.target.style.height="auto";e.target.style.height=Math.min(e.target.scrollHeight,120)+"px";}}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}}}
            rows={1} disabled={loading||!apiKey}/>
        </div>
        {streaming ? (
          <button onClick={stopStream}
            style={{width:40,height:40,borderRadius:"50%",flexShrink:0,
              background:"var(--red)",border:"none",color:"#fff",
              fontSize:16,cursor:"pointer",display:"flex",
              alignItems:"center",justifyContent:"center",
              boxShadow:"0 2px 8px rgba(220,38,38,0.35)"}}>
            ⏹
          </button>
        ) : (
          <button className="send-btn" onClick={send} disabled={(!input.trim()&&!attachment)||loading||!apiKey}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="22" y1="2" x2="11" y2="13"/>
              <polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
        )}
      </div>

      <style>{`
        @keyframes slideInLeft{from{transform:translateX(-100%);opacity:0;}to{transform:translateX(0);opacity:1;}}
      `}</style>
    </div>
  );
}