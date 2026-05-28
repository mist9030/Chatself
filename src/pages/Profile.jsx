import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import { collection, getDocs } from "firebase/firestore";
import { auth, db } from "../firebase";
import useTheme from "../hooks/useTheme";


export default function Profile() {
  const navigate = useNavigate();
  const user = auth.currentUser;
  const [stats, setStats] = useState({
    topics: 0, resources: 0, images: 0,
    pdfs: 0, links: 0, notes: 0, totalSize: 0
  });
  const [loading, setLoading] = useState(true);
  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const { dark, toggle } = useTheme();

  useEffect(() => {
    const fetchStats = async () => {
      const uid = user.uid;
      const topicsSnap = await getDocs(collection(db, "users", uid, "topics"));
      let resources = 0, images = 0, pdfs = 0, links = 0, notes = 0, totalSize = 0;

      for (const topicDoc of topicsSnap.docs) {
        const resSnap = await getDocs(
          collection(db, "users", uid, "topics", topicDoc.id, "resources")
        );
        for (const resDoc of resSnap.docs) {
          const r = resDoc.data();
          resources++;
          if (r.type === "image") images++;
          else if (r.type === "pdf" || r.type === "file") pdfs++;
          else if (r.type === "link") links++;
          else if (r.type === "text") notes++;
          if (r.fileSize) totalSize += r.fileSize;
        }
      }

      setStats({
        topics: topicsSnap.size,
        resources, images, pdfs, links, notes,
        totalSize
      });
      setLoading(false);
    };
    fetchStats();
  }, [user.uid]);

  const formatSize = (bytes) => {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  return (
    <div className="home-page">
      <div className="home-header">
        <button className="btn-icon" onClick={() => navigate("/")}>
          <svg viewBox="0 0 24 24" style={{width:20,height:20,stroke:"currentColor",fill:"none",strokeWidth:2,strokeLinecap:"round"}}>
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <h1 style={{ fontSize: 18 }}>Profile</h1>
        <div style={{ width: 36 }} />
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "16px" }}>

        {/* User info */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "20px 0 24px", borderBottom: "1px solid #f0f0f0", marginBottom: 16 }}>
          <img
            src={user.photoURL}
            alt=""
            style={{ width: 72, height: 72, borderRadius: "50%", marginBottom: 10 }}
          />
          <p style={{ fontSize: 18, fontWeight: 600, color: "#111" }}>{user.displayName}</p>
          <p style={{ fontSize: 13, color: "#888", marginTop: 2 }}>{user.email}</p>
        </div>

        {/* Storage analytics */}
        <p style={{ fontSize: 12, fontWeight: 600, color: "#aaa", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 }}>Storage & Stats</p>

        {loading ? (
          <p style={{ fontSize: 13, color: "#aaa", textAlign: "center", padding: 20 }}>Loading stats...</p>
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 16 }}>
              {[
                { label: "Topics", value: stats.topics, emoji: "💬" },
                { label: "Resources", value: stats.resources, emoji: "📦" },
                { label: "Images", value: stats.images, emoji: "🖼️" },
                { label: "PDFs & Files", value: stats.pdfs, emoji: "📄" },
                { label: "Links", value: stats.links, emoji: "🔗" },
                { label: "Notes", value: stats.notes, emoji: "📝" },
              ].map(item => (
                <div key={item.label} style={{ background: "#f8f8f8", borderRadius: 12, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 22 }}>{item.emoji}</span>
                  <div>
                    <p style={{ fontSize: 18, fontWeight: 600, color: "#111" }}>{item.value}</p>
                    <p style={{ fontSize: 11, color: "#888" }}>{item.label}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Storage bar */}
            <div style={{ background: "#f8f8f8", borderRadius: 12, padding: "14px 16px", marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <p style={{ fontSize: 13, fontWeight: 500, color: "#111" }}>Storage used</p>
                <p style={{ fontSize: 13, color: "#888" }}>{formatSize(stats.totalSize)}</p>
              </div>
              <div style={{ height: 6, background: "#e0e0e0", borderRadius: 3 }}>
                <div style={{
                  height: "100%",
                  width: `${Math.min((stats.totalSize / (25 * 1024 * 1024 * 1024)) * 100, 100)}%`,
                  background: "#25D366",
                  borderRadius: 3,
                  minWidth: stats.totalSize > 0 ? 8 : 0
                }} />
              </div>
              <p style={{ fontSize: 11, color: "#aaa", marginTop: 6 }}>25 GB free (Cloudinary)</p>
            </div>
          </>
        )}

        {/* App info */}
        <p style={{ fontSize: 12, fontWeight: 600, color: "#aaa", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 10 }}>App</p>
        <div style={{ background: "#f8f8f8", borderRadius: 12, overflow: "hidden", marginBottom: 16 }}>
          {[
            { icon: "🌐", label: "Live URL", value: "chatself-dfd67.web.app", action: () => window.open("https://chatself-dfd67.web.app") },
            { icon: "📱", label: "Version", value: "1.0.0 MVVP" },
            { icon: "⚡", label: "Platform", value: "React PWA + Firebase" },
          ].map((item, i) => (
            <div
              key={i}
              onClick={item.action}
              style={{
                display: "flex", alignItems: "center", gap: 12,
                padding: "12px 14px",
                borderBottom: i < 2 ? "1px solid #f0f0f0" : "none",
                cursor: item.action ? "pointer" : "default"
              }}
            >
              <span style={{ fontSize: 18 }}>{item.icon}</span>
              <div style={{ flex: 1 }}>
                <p style={{ fontSize: 13, color: "#111" }}>{item.label}</p>
              </div>
              <p style={{ fontSize: 12, color: "#888" }}>{item.value}</p>
            </div>
          ))}
        </div>

        <button
          onClick={toggle}
          style={{
            width: "100%", padding: "14px", border: "none",
            borderRadius: 12, background: "var(--bg2)",
            color: "var(--text)", fontSize: 15, fontWeight: 500,
            cursor: "pointer", display: "flex", alignItems: "center",
            justifyContent: "space-between", marginBottom: 10
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>{dark ? "☀️" : "🌙"}</span>
            {dark ? "Light mode" : "Dark mode"}
          </span>
          <span style={{
            width: 44, height: 24, borderRadius: 12,
            background: dark ? "var(--green)" : "var(--border)",
            position: "relative", transition: "background 0.2s"
          }}>
            <span style={{
              position: "absolute", top: 2,
              left: dark ? 22 : 2,
              width: 20, height: 20, borderRadius: "50%",
              background: "#fff", transition: "left 0.2s"
            }}/>
          </span>
        </button>

        {/* Sign out */}
        <button
          onClick={() => setShowSignOutModal(true)}
          style={{
            width: "100%", padding: "14px",
            border: "1px solid #ffd0d0",
            borderRadius: 12, background: "var(--bg2)",
            color: "#e53935", fontSize: 15, fontWeight: 500,
            cursor: "pointer", display: "flex", alignItems: "center",
            justifyContent: "center", gap: 8, marginBottom: 8
          }}
        >
          <span>🚪</span> Sign out
        </button>

        {/* Custom sign out confirmation modal */}
        {showSignOutModal && (
          <div className="modal-overlay" onClick={() => setShowSignOutModal(false)}>
            <div className="modal-sheet" onClick={e => e.stopPropagation()}>
              <div className="modal-handle" />
              <div style={{ textAlign: "center", padding: "8px 0 20px" }}>
                <div style={{ fontSize: 48, marginBottom: 12 }}>🚪</div>
                <p style={{ fontSize: 17, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>
                  Sign out?
                </p>
                <p style={{ fontSize: 13, color: "var(--text3)", lineHeight: 1.5 }}>
                  <br/>
                </p>
              </div>
              <div className="modal-actions">
                <button
                  className="btn-cancel"
                  onClick={() => setShowSignOutModal(false)}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSignOut}
                  style={{
                    flex: 1, padding: "12px", border: "none",
                    borderRadius: 12, fontSize: 14, fontWeight: 600,
                    color: "#fff", background: "#e53935", cursor: "pointer"
                  }}
                >
                  Sign out
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}