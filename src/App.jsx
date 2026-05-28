import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { auth } from "./firebase";
import Auth from "./pages/Auth";
import Home from "./pages/Home";
import Topic from "./pages/Topic";
import Search from "./pages/Search";
import Starred from "./pages/Starred";
import Profile from "./pages/Profile";
import TopicInfo from "./pages/TopicInfo";
import useTheme from "./hooks/useTheme";
import Share from "./pages/Share";  // এই line যোগ করো top-এ

import "./App.css";

export default function App() {
  const [user, setUser] = useState(null);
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
    </div>
  );

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={user ? <Home user={user} /> : <Auth />} />
        <Route path="/topic/:topicId/:topicName/:topicEmoji/:topicBg" element={user ? <Topic /> : <Navigate to="/" />} />
        <Route path="/search" element={user ? <Search /> : <Navigate to="/" />} />
        <Route path="/starred" element={user ? <Starred /> : <Navigate to="/" />} />
        <Route path="/profile" element={user ? <Profile /> : <Navigate to="/" />} />
        <Route path="/topic-info/:topicId/:topicName/:topicEmoji/:topicBg" element={user ? <TopicInfo /> : <Navigate to="/" />} />
        <Route path="*" element={<Navigate to="/" />} />
        <Route path="/share" element={user ? <Share /> : <Navigate to="/" />} />
      </Routes>
    </BrowserRouter>
  );
}