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
import Reminder     from "./pages/Reminder";
import AiAssistant from "./pages/AiAssistant";
import ErrorBoundary from "./components/ErrorBoundary";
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
          <Route path="/" element={
            <div className="pc-empty-panel">
              <div className="pc-empty-panel-icon">💬</div>
              <p>Select a topic to get started</p>
              <small>Your knowledge vault is waiting</small>
            </div>
          }/>
          {PROTECTED_ROUTES}
          <Route path="*" element={<Navigate to="/" replace/>}/>
        </Routes>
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
        {user ? <AppShell user={user}/> : (
          <Routes><Route path="*" element={<Auth/>}/></Routes>
        )}
      </ErrorBoundary>
    </BrowserRouter>
  );
}
