import { useNavigate } from "react-router-dom";
import { useRef } from "react";

function timeAgo(ts) {
  if (!ts) return "";
  const sec = Math.floor((Date.now() - ts.toMillis()) / 1000);
  if (sec < 60)     return "now";
  if (sec < 3600)   return `${Math.floor(sec/60)}m`;
  if (sec < 86400)  return `${Math.floor(sec/3600)}h`;
  if (sec < 604800) return `${Math.floor(sec/86400)}d`;
  return ts.toDate().toLocaleDateString("en", { month:"short", day:"numeric" });
}

export default function TopicItem({ topic, onLongPress, isActive }) {
  const navigate = useNavigate();
  const timer    = useRef(null);
  const didLong  = useRef(false);
  const startPos = useRef(null);

  const go = () => {
    if (didLong.current) return;
    navigate(`/topic/${topic.id}/${encodeURIComponent(topic.name)}/${encodeURIComponent(topic.emoji||"📚")}/${encodeURIComponent(topic.bg||"#E1F5EE")}`,);
  };

  // Fix #4/#6: Proper long press that doesn't trigger Google Search
  const startTouch = (e) => {
    didLong.current = false;
    startPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer.current = setTimeout(() => {
      didLong.current = true;
      // Vibrate on long press for haptic feedback
      if (navigator.vibrate) navigator.vibrate(50);
      onLongPress?.();
    }, 500);
  };

  const moveTouch = (e) => {
    if (!startPos.current) return;
    const dx = Math.abs(e.touches[0].clientX - startPos.current.x);
    const dy = Math.abs(e.touches[0].clientY - startPos.current.y);
    // Cancel long press if user scrolled
    if (dx > 8 || dy > 8) clearTimeout(timer.current);
  };

  const endTouch = () => {
    clearTimeout(timer.current);
    startPos.current = null;
  };

  return (
    <div
      className="topic-item"
      onClick={go}
      // Fix #4: Use touch events for mobile, mouse events for PC
      onTouchStart={startTouch}
      onTouchMove={moveTouch}
      onTouchEnd={endTouch}
      onMouseDown={() => { didLong.current = false; timer.current = setTimeout(() => { didLong.current = true; onLongPress?.(); }, 600); }}
      onMouseUp={() => clearTimeout(timer.current)}
      onMouseLeave={() => clearTimeout(timer.current)}
      // Fix #4: Prevent context menu from triggering Google search on long press
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); onLongPress?.(); }}
      style={isActive ? { background:"var(--green-bg)", boxShadow:"inset 3px 0 0 var(--green)" } : {}}
    >
      <div className="topic-avatar" style={{ background:topic.bg||"#E1F5EE" }}>
        {topic.emoji||"📚"}
      </div>
      <div className="topic-info">
        <div className="topic-name">
          {topic.isPinned && <span style={{fontSize:10,marginRight:3,opacity:0.55}}>📌</span>}
          {topic.name}
        </div>
        <div className="topic-preview">{topic.lastPreview||"No resources yet"}</div>
      </div>
      <div className="topic-meta">
        <span className="topic-time">{timeAgo(topic.updatedAt)}</span>
        {topic.resourceCount > 0 && (
          <span style={{
            fontSize:10, fontWeight:700,
            padding:"2px 7px", borderRadius:10,
            background:"var(--bg3)", color:"var(--text3)",
            marginTop:2,
          }}>{topic.resourceCount}</span>
        )}
      </div>
    </div>
  );
}
