import { useNavigate } from "react-router-dom";
import { useRef } from "react";

function timeAgo(ts) {
  if (!ts) return "";
  const sec = Math.floor((Date.now() - ts.toMillis()) / 1000);
  if (sec < 60)     return "now";
  if (sec < 3600)   return `${Math.floor(sec/60)}m`;
  if (sec < 86400)  return `${Math.floor(sec/3600)}h`;
  if (sec < 604800) return `${Math.floor(sec/86400)}d`;
  return ts.toDate().toLocaleDateString("en", { month: "short", day: "numeric" });
}

export default function TopicItem({ topic, onLongPress }) {
  const navigate = useNavigate();
  const pressTimer = useRef(null);
  const didLong = useRef(false);

  const go = () => {
    if (didLong.current) return;
    navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}`);
  };

  const startPress = () => {
    didLong.current = false;
    pressTimer.current = setTimeout(() => {
      didLong.current = true;
      onLongPress?.();
    }, 500);
  };
  const endPress = () => clearTimeout(pressTimer.current);

  return (
    <div
      className="topic-item"
      onClick={go}
      onMouseDown={startPress} onMouseUp={endPress} onMouseLeave={endPress}
      onTouchStart={startPress} onTouchEnd={endPress}
      onContextMenu={e => { e.preventDefault(); onLongPress?.(); }}
    >
      <div className="topic-avatar" style={{ background: topic.bg || "#E1F5EE" }}>
        {topic.emoji || "📚"}
      </div>
      <div className="topic-info">
        <div className="topic-name">
          {topic.isPinned && <span style={{ fontSize: 11, marginRight: 4 }}>📌</span>}
          {topic.name}
        </div>
        {/* Fix: Only show last message preview, no count badge (WhatsApp-style clean look) */}
        <div className="topic-preview">{topic.lastPreview || "No resources yet"}</div>
      </div>
      <div className="topic-meta">
        <span className="topic-time">{timeAgo(topic.updatedAt)}</span>
        {/* Fix: Resource count badge removed — only last message highlight shown */}
      </div>
    </div>
  );
}
