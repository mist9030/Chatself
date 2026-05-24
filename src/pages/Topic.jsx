import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  collection, addDoc, onSnapshot,
  query, orderBy, serverTimestamp, doc, updateDoc, increment
} from "firebase/firestore";
import { auth, db } from "../firebase";

const CLOUD_NAME = "di0hvyxcl";
const UPLOAD_PRESET = "chatself_uploads";

function timeStr(ts) {
  if (!ts) return "";
  return ts.toDate().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
}

function ResourceBubble({ res }) {
  if (res.type === "text") return (
    <div className="bubble bubble-text">
      <p>{res.content}</p>
      <span className="bubble-time">{timeStr(res.createdAt)}</span>
    </div>
  );
  if (res.type === "image") return (
    <div className="bubble bubble-img">
      <img src={res.fileUrl} alt="" onClick={() => window.open(res.fileUrl)} />
      <span className="bubble-time">{timeStr(res.createdAt)}</span>
    </div>
  );
  if (res.type === "pdf" || res.type === "file") return (
    <div className="bubble bubble-file" onClick={() => window.open(res.fileUrl)}>
      <div className="file-icon">📄</div>
      <div className="file-info">
        <p>{res.fileName}</p>
        <span>{res.fileSize ? (res.fileSize / 1024 / 1024).toFixed(1) + " MB" : ""} · tap to open</span>
      </div>
      <span className="bubble-time" style={{ alignSelf: "flex-end" }}>{timeStr(res.createdAt)}</span>
    </div>
  );
  if (res.type === "link") return (
    <div className="bubble bubble-link" onClick={() => window.open(res.content, "_blank")}>
      <div className="link-icon">🔗</div>
      <div className="link-info">
        <p>{res.content}</p>
        <span>tap to open</span>
      </div>
      <span className="bubble-time" style={{ alignSelf: "flex-end" }}>{timeStr(res.createdAt)}</span>
    </div>
  );
  return null;
}

export default function Topic() {
  const { topicId, topicName, topicEmoji, topicBg } = useParams();
  const navigate = useNavigate();
  const uid = auth.currentUser?.uid;
  const [resources, setResources] = useState([]);
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    const q = query(
      collection(db, "users", uid, "topics", topicId, "resources"),
      orderBy("createdAt", "asc")
    );
    const unsub = onSnapshot(q, snap => {
      setResources(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    });
    return () => unsub();
  }, [topicId, uid]);

  const updateTopicMeta = async (preview) => {
    await updateDoc(doc(db, "users", uid, "topics", topicId), {
      lastPreview: preview,
      updatedAt: serverTimestamp(),
      resourceCount: increment(1)
    });
  };

  const sendText = async () => {
    if (!text.trim()) return;
    const t = text.trim();
    setText("");
    const isLink = t.startsWith("http://") || t.startsWith("https://");
    await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
      type: isLink ? "link" : "text",
      content: t,
      createdAt: serverTimestamp(),
    });
    await updateTopicMeta(isLink ? "🔗 " + t.slice(0, 40) : t.slice(0, 50));
  };

  const handleFile = async (file) => {
    if (!file) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const isImage = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf";
      const resourceType = isImage ? "image" : "raw";
      const uploadUrl = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${resourceType}/upload`;

      const formData = new FormData();
      formData.append("file", file);
      formData.append("upload_preset", UPLOAD_PRESET);

      setUploadProgress(30);
      const response = await fetch(uploadUrl, { method: "POST", body: formData });
      setUploadProgress(80);

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error?.message || "Upload failed");
      }

      const data = await response.json();
      const url = data.secure_url;
      setUploadProgress(100);

      await addDoc(collection(db, "users", uid, "topics", topicId, "resources"), {
        type: isImage ? "image" : isPdf ? "pdf" : "file",
        fileUrl: url,
        fileName: file.name,
        fileSize: file.size,
        createdAt: serverTimestamp(),
      });
      await updateTopicMeta(isImage ? "📷 Image" : "📄 " + file.name);
    } catch (err) {
      console.error("Upload failed:", err);
      alert("Upload failed: " + err.message);
    }
    setUploading(false);
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        handleFile(item.getAsFile());
        return;
      }
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  return (
    <div
      className="topic-page"
      onDrop={handleDrop}
      onDragOver={e => e.preventDefault()}
    >
      <div className="topic-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <div className="topic-avatar-sm" style={{ background: decodeURIComponent(topicBg || "#E1F5EE") }}>
          {decodeURIComponent(topicEmoji || "📚")}
        </div>
        <div className="topic-header-info">
          <p>{decodeURIComponent(topicName || "Topic")}</p>
          <span>{resources.length} resources</span>
        </div>
        <button className="btn-icon">
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <circle cx="12" cy="12" r="1"/>
            <circle cx="19" cy="12" r="1"/>
            <circle cx="5" cy="12" r="1"/>
          </svg>
        </button>
      </div>

      <div className="msg-feed">
        {resources.length === 0 && (
          <div className="empty-chat">
            <span>📂</span>
            <p>Save anything here</p>
            <small>Text, links, images, PDFs — paste or attach</small>
          </div>
        )}
        {resources.map(r => <ResourceBubble key={r.id} res={r} />)}
        {uploading && (
          <div className="bubble bubble-text" style={{ opacity: 0.7 }}>
            <p>Uploading... {uploadProgress}%</p>
            <div style={{height:3,background:"#e0e0e0",borderRadius:2,marginTop:6}}>
              <div style={{height:"100%",width:`${uploadProgress}%`,background:"#25D366",borderRadius:2,transition:"width 0.3s"}}/>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="chat-input-bar">
        <button className="btn-icon" onClick={() => fileInputRef.current?.click()}>
          <svg viewBox="0 0 24 24" style={{width:22,height:22,stroke:"currentColor",fill:"none",strokeWidth:1.8,strokeLinecap:"round"}}>
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
          </svg>
        </button>
        <input
          className="chat-input"
          placeholder="Note, link, or paste image..."
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendText()}
          onPaste={handlePaste}
        />
        <button className="send-btn" onClick={sendText} disabled={!text.trim() || uploading}>
          <svg viewBox="0 0 24 24" style={{width:18,height:18,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <line x1="22" y1="2" x2="11" y2="13"/>
            <polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          style={{ display: "none" }}
          accept="image/*,.pdf,.doc,.docx,.txt,.zip"
          onChange={e => handleFile(e.target.files[0])}
        />
      </div>
    </div>
  );
}