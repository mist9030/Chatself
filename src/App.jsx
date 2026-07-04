import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { auth } from "./firebase";
import Auth      from "./pages/Auth";
import Home      from "./pages/Home";
import Topic     from "./pages/Topic";
import Search    from "./pages/Search";
import Starred   from "./pages/Starred";
import Profile   from "./pages/Profile";
import TopicInfo from "./pages/TopicInfo";
import Share     from "./pages/Share";
import Activity  from "./pages/Activity";
import Export    from "./pages/Export";
import Archive   from "./pages/Archive";
import Reminder      from "./pages/Reminder";
import Schedule      from "./pages/Schedule";
import Routine       from "./pages/Routine";
import StudyProgress from "./pages/StudyProgress";
import AiAssistant  from "./pages/AiAssistant";
import ErrorBoundary from "./components/ErrorBoundary";
import ReminderEngine from "./components/ReminderEngine";
import NotFound     from "./pages/NotFound";
import useTheme  from "./hooks/useTheme";
import "./App.css";

const PROTECTED_ROUTES = (
  <>
    <Route path="/topic/:topicId/:topicName/:topicEmoji/:topicBg" element={<Topic/>}/>
    <Route path="/search"    element={<Search/>}/>
    <Route path="/starred"   element={<Starred/>}/>
    <Route path="/profile"   element={<Profile/>}/>
    <Route path="/topic-info/:topicId/:topicName/:topicEmoji/:topicBg" element={<TopicInfo/>}/>
    <Route path="/share"     element={<Share/>}/>
    <Route path="/activity"  element={<Activity/>}/>
    <Route path="/export"    element={<Export/>}/>
    <Route path="/archive"   element={<Archive/>}/>
    <Route path="/reminders"  element={<Reminder/>}/>
    <Route path="/schedule"   element={<Schedule/>}/>
    <Route path="/routine"    element={<Routine/>}/>
    <Route path="/progress"   element={<StudyProgress/>}/>
    <Route path="/ai"         element={<AiAssistant/>}/>
    <Route path="*"           element={<NotFound/>}/>
  </>
);

function PcShell({ user }) {
  const location = useLocation();
  const activeTopicId = location.pathname.startsWith("/topic/")
    ? location.pathname.split("/")[2] : null;

  return (
    <div className="pc-shell">
      <div className="pc-sidebar">
        <Home user={user} activeTopicId={activeTopicId}/>
      </div>
      <div className="pc-right">
        <Routes>
          <Route path="/" element={<PcWelcome/>}/>
          {PROTECTED_ROUTES}
          <Route path="*" element={<Navigate to="/" replace/>}/>
        </Routes>
      </div>
    </div>
  );
}

function PcWelcome() {
  const features = [
    {
      icon: (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="16" y1="13" x2="8" y2="13"/>
          <line x1="16" y1="17" x2="8" y2="17"/>
        </svg>
      ),
      label: "Notes & links",
      sub: "Save anything instantly",
    },
    {
      icon: (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <rect x="3" y="3" width="7" height="7" rx="1.5"/>
          <rect x="14" y="3" width="7" height="7" rx="1.5"/>
          <rect x="3" y="14" width="7" height="7" rx="1.5"/>
          <rect x="14" y="14" width="7" height="7" rx="1.5"/>
        </svg>
      ),
      label: "Images & files",
      sub: "PDFs, audio, video",
    },
    {
      icon: (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z"/>
          <path d="M12 8v4l3 3"/>
        </svg>
      ),
      label: "AI Assistant",
      sub: "Ask about your saved content",
    },
    {
      icon: (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
      ),
      label: "Smart search",
      sub: "Find anything across topics",
    },
  ];

  const shortcuts = [
    { key: "↵", label: "Send note" },
    { key: "⌘K", label: "Search" },
    { key: "Long-press", label: "Actions menu" },
    { key: "Right-click", label: "Context menu" },
  ];

  return (
    <div className="pc-welcome">
      {/* Background decoration */}
      <div className="pc-welcome-bg">
        <div className="pc-welcome-orb pc-welcome-orb-1"/>
        <div className="pc-welcome-orb pc-welcome-orb-2"/>
        <div className="pc-welcome-orb pc-welcome-orb-3"/>
      </div>

      <div className="pc-welcome-content">
        {/* Logo + headline */}
        <div className="pc-welcome-hero">
          <div className="pc-welcome-logo">
            <img src="/icon-192.png" width="52" height="52" style={{borderRadius:14,display:"block"}} alt=""/>
          </div>
          <h1 className="pc-welcome-title">ChatSelf</h1>
          <p className="pc-welcome-sub">Your personal knowledge vault</p>
        </div>

        {/* CTA */}
        <div className="pc-welcome-cta">
          <div className="pc-welcome-arrow">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="19" y1="12" x2="5" y2="12"/>
              <polyline points="12 19 5 12 12 5"/>
            </svg>
          </div>
          <span>Select a topic from the sidebar to begin</span>
        </div>

        {/* Feature grid */}
        <div className="pc-welcome-grid">
          {features.map((f, i) => (
            <div key={i} className="pc-welcome-card">
              <div className="pc-welcome-card-icon">{f.icon}</div>
              <div>
                <p className="pc-welcome-card-label">{f.label}</p>
                <p className="pc-welcome-card-sub">{f.sub}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Keyboard shortcuts */}
        <div className="pc-welcome-shortcuts">
          <p className="pc-welcome-shortcuts-title">Quick shortcuts</p>
          <div className="pc-welcome-shortcuts-row">
            {shortcuts.map((s, i) => (
              <div key={i} className="pc-welcome-shortcut">
                <kbd className="pc-welcome-kbd">{s.key}</kbd>
                <span>{s.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function MobileShell({ user }) {
  return (
    <Routes>
      <Route path="/" element={<Home user={user}/>}/>
      {PROTECTED_ROUTES}
      <Route path="*" element={<Navigate to="/" replace/>}/>
    </Routes>
  );
}

function AppShell({ user }) {
  const [isPC, setIsPC] = useState(window.innerWidth >= 768);
  useEffect(() => {
    let timeoutId;
    const h = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => setIsPC(window.innerWidth >= 768), 250);
    };
    window.addEventListener("resize", h);
    return () => { window.removeEventListener("resize", h); clearTimeout(timeoutId); };
  }, []);
  return isPC ? <PcShell user={user}/> : <MobileShell user={user}/>;
}

export default function App() {
  const [user, setUser]       = useState(null);
  const [loading, setLoading] = useState(true);
  useTheme();

  useEffect(() => {
    return onAuthStateChanged(auth, u => { setUser(u); setLoading(false); });
  }, []);

  if (loading) return (
    <div className="splash">
      {/* Aurora orbs */}
      <div style={{position:"absolute",width:320,height:320,borderRadius:"50%",background:"radial-gradient(circle,rgba(5,150,105,0.18) 0%,transparent 70%)",top:"10%",left:"50%",transform:"translateX(-50%)",pointerEvents:"none"}}/>
      <div style={{position:"absolute",width:240,height:240,borderRadius:"50%",background:"radial-gradient(circle,rgba(99,102,241,0.12) 0%,transparent 70%)",bottom:"15%",right:"10%",pointerEvents:"none"}}/>
      <div className="splash-logo">
        <img src="/icon-192.png" style={{width:100,height:100,borderRadius:16}} alt=""/>
      </div>
      <p className="splash-name">Chatself</p>
      <p className="splash-sub">Your personal knowledge vault</p>
      <div className="splash-spinner"/>
    </div>
  );

  return (
    <BrowserRouter>
      <ErrorBoundary>
        {user ? (
          <>
            <AppShell user={user}/>
            <ReminderEngine uid={user.uid}/>
          </>
        ) : (
          <Routes><Route path="*" element={<Auth/>}/></Routes>
        )}
      </ErrorBoundary>
    </BrowserRouter>
  );
}