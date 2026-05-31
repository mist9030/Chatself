import { signInWithPopup, signInWithRedirect, getRedirectResult } from "firebase/auth";
import { auth, provider } from "../firebase";
import { useEffect, useState } from "react";

export default function Auth() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    // Check if we're returning from a redirect login
    getRedirectResult(auth)
      .then((result) => {
        // result !== null means redirect login succeeded
        // onAuthStateChanged in App.jsx will handle navigation
        if (!result) setLoading(false);
      })
      .catch((err) => {
        console.error("Redirect result error:", err);
        setError("Login failed. Please try again.");
        setLoading(false);
      });
  }, []);

  const handleLogin = async () => {
    setLoading(true);
    setError("");
    try {
      // Try popup first (works better on desktop, keeps user on same page)
      await signInWithPopup(auth, provider);
      // onAuthStateChanged handles navigation — no need to do anything here
    } catch (err) {
      console.error("Popup error:", err);
      if (
        err.code === "auth/popup-blocked" ||
        err.code === "auth/popup-closed-by-user" ||
        err.code === "auth/cancelled-popup-request"
      ) {
        // Popup blocked (common on mobile) — fall back to redirect
        try {
          await signInWithRedirect(auth, provider);
          // Page will reload, getRedirectResult above handles it
        } catch (redirectErr) {
          console.error("Redirect error:", redirectErr);
          setError("Login failed. Please try again.");
          setLoading(false);
        }
      } else {
        setError("Login failed: " + (err.message || "Unknown error"));
        setLoading(false);
      }
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-logo">💬</div>
      <h1 className="auth-title">Chatself</h1>
      <p className="auth-sub">Your personal knowledge vault — save links, notes, PDFs and images organized by topic</p>

      {error && (
        <div style={{ color:"var(--red)", fontSize:13, marginBottom:12, textAlign:"center", background:"var(--red-bg)", padding:"10px 16px", borderRadius:"var(--radius-sm)" }}>
          {error}
        </div>
      )}

      <button className="btn-google" onClick={handleLogin} disabled={loading}>
        {loading ? (
          <>
            <div className="splash-spinner" style={{ width:20, height:20, borderWidth:2 }} />
            Signing in...
          </>
        ) : (
          <>
            <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="Google" />
            Continue with Google
          </>
        )}
      </button>

      <div className="auth-features">
        {[
          { icon:"📚", label:"Topics" },
          { icon:"🔗", label:"Links" },
          { icon:"📷", label:"Images" },
          { icon:"📄", label:"PDFs" },
          { icon:"⭐", label:"Starred" },
          { icon:"🔍", label:"Search" },
        ].map(f => (
          <div key={f.label} className="auth-feature">
            <span>{f.icon}</span>
            <span>{f.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
