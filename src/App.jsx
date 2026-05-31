import { useEffect, useState, useRef } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { auth } from "./firebase";
import Auth from "./pages/Auth";
import Home from "./pages/Home";
import Topic from "./pages/Topic";
import Search from "./pages/Search";
import Starred from "./pages/Starred";
import Profile from "./pages/Profile";
import TopicInfo from "./pages/TopicInfo";
import Share from "./pages/Share";
import useTheme from "./hooks/useTheme";
import "./App.css";

// ── PC: detect screen width once (JS, not CSS) ──────────────────────────────
function useIsPC() {
  const [isPC, setIsPC] = useState(() => window.innerWidth >= 900);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 900px)");
    const handler = (e) => setIsPC(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return isPC;
}

function PcEmptyPanel() {
  return (
    <div className="pc-empty-panel">
      <div className="pc-empty-panel-icon">💬</div>
      <p>Select a topic to get started</p>
    </div>
  );
}

function AppLayout({ user }) {
  const location = useLocation();
  const navigate  = useNavigate();
  const isPC      = useIsPC();

  const isTopic     = location.pathname.startsWith("/topic/") && !location.pathname.startsWith("/topic-info");
  const isTopicInfo = location.pathname.startsWith("/topic-info");
  const isSearch    = location.pathname === "/search";
  const isStarred   = location.pathname === "/starred";
  const isProfile   = location.pathname === "/profile";
  const isShare     = location.pathname === "/share";
  const isHome      = location.pathname === "/";

  // All routes — used for mobile full-screen view
  const allRoutes = (
    <Routes>
      <Route path="/"          element={user ? <Home user={user} /> : <Auth />} />
      <Route path="/topic/:topicId/:topicName/:topicEmoji/:topicBg"
             element={user ? <Topic /> : <Navigate to="/" />} />
      <Route path="/search"    element={user ? <Search />  : <Navigate to="/" />} />
      <Route path="/starred"   element={user ? <Starred /> : <Navigate to="/" />} />
      <Route path="/profile"   element={user ? <Profile /> : <Navigate to="/" />} />
      <Route path="/topic-info/:topicId/:topicName/:topicEmoji/:topicBg"
             element={user ? <TopicInfo /> : <Navigate to="/" />} />
      <Route path="/share"     element={user ? <Share />   : <Navigate to="/" />} />
      <Route path="*"          element={<Navigate to="/" />} />
    </Routes>
  );

  if (!user) return allRoutes;

  // ── Mobile: single-column ──────────────────────────────────────────────────
  if (!isPC) return allRoutes;

  // ── PC: WhatsApp Web split layout ─────────────────────────────────────────
  return (
    <div className="pc-shell">
      {/* Left sidebar — always shows Home */}
      <div className="pc-sidebar">
        <Home user={user} />
      </div>

      {/* Right panel — shows topic/info/search/etc */}
      <div className="pc-right">
        <Routes>
          <Route path="/topic/:topicId/:topicName/:topicEmoji/:topicBg"
                 element={<Topic />} />

          {/*
            PC TopicInfo: show TopicInfo as an overlay panel.
            Topic is NOT re-mounted — we navigate("/topic/...?scroll=id")
            which triggers Topic's location.search useEffect to scroll.
          */}
          <Route path="/topic-info/:topicId/:topicName/:topicEmoji/:topicBg"
                 element={<TopicInfoPC />} />

          <Route path="/search"  element={<Search />} />
          <Route path="/starred" element={<Starred />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/share"   element={<Share />} />
          <Route path="/"        element={<PcEmptyPanel />} />
          <Route path="*"        element={<PcEmptyPanel />} />
        </Routes>
      </div>
    </div>
  );
}

/*
  PC-only TopicInfo wrapper.
  Renders TopicInfo in a styled panel inside pc-right.
  When a resource is clicked → dispatches event + navigates to /topic/...?scroll=id
  Topic (already mounted in pc-right) receives the location.search change → scrolls.
*/
function TopicInfoPC() {
  return (
    <div style={{
      display: "flex", flexDirection: "column",
      width: "100%", height: "100dvh",
      background: "var(--bg)", overflow: "hidden",
    }}>
      <TopicInfo />
    </div>
  );
}

export default function App() {
  const [user, setUser]       = useState(null);
  const [loading, setLoading] = useState(true);
  useTheme();

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  if (loading) return (
    <div className="splash">
      <div className="splash-logo">💬</div>
      <p className="splash-name">Chatself</p>
      <p className="splash-sub">Your personal knowledge vault</p>
      <div className="splash-spinner" style={{ marginTop: 12 }} />
    </div>
  );

  return (
    <BrowserRouter>
      <AppLayout user={user} />
    </BrowserRouter>
  );
}
