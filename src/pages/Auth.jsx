import { useEffect, useState } from "react";
import {
  signInWithPopup, signInWithRedirect, getRedirectResult,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, updateProfile
} from "firebase/auth";
import { auth, provider } from "../firebase";

const ERR = {
  "auth/email-already-in-use": "Email already in use.",
  "auth/user-not-found": "No account found with this email.",
  "auth/wrong-password": "Wrong password.",
  "auth/weak-password": "Password must be at least 6 characters.",
  "auth/invalid-email": "Invalid email address.",
  "auth/invalid-credential": "Invalid email or password.",
  "auth/too-many-requests": "Too many attempts. Try again later.",
  "auth/network-request-failed": "Network error. Check your connection.",
};

export default function Auth() {
  const [mode, setMode]       = useState("login"); // login | register | forgot
  const [email, setEmail]     = useState("");
  const [password, setPass]   = useState("");
  const [name, setName]       = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState("");
  const [resetSent, setReset] = useState(false);

  // Handle redirect result (for mobile browsers that block popups)
  useEffect(() => {
    getRedirectResult(auth).then(result => {
      // Result handled by onAuthStateChanged in App.jsx
    }).catch(e => {
      if (e.code && !["auth/null-user","auth/no-auth-event"].includes(e.code)) {
        setError(ERR[e.code] || "Sign-in redirect failed. Try again.");
      }
    });
  }, []);

  const clearError = () => setError("");

  const googleLogin = async () => {
    setLoading(true); clearError();
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (["auth/popup-blocked","auth/popup-closed-by-user","auth/cancelled-popup-request"].includes(e.code)) {
        try { await signInWithRedirect(auth, provider); return; }
        catch {}
      }
      setError(ERR[e.code] || e.message || "Login failed.");
      setLoading(false);
    }
  };

  const emailAuth = async () => {
    if (!email.trim())    { setError("Enter your email."); return; }
    if (!password.trim()) { setError("Enter your password."); return; }
    if (mode === "register" && !name.trim()) { setError("Enter your name."); return; }
    setLoading(true); clearError();
    try {
      if (mode === "register") {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: name.trim() });
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (e) {
      setError(ERR[e.code] || e.message || "Auth failed.");
      setLoading(false);
    }
  };

  const forgotPassword = async () => {
    if (!email.trim()) { setError("Enter your email first."); return; }
    setLoading(true); clearError();
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setReset(true);
    } catch (e) {
      setError(ERR[e.code] || "Failed to send reset email.");
    }
    setLoading(false);
  };

  const switchMode = (m) => { setMode(m); clearError(); setReset(false); };

  return (
    <div className="auth-page">
      <div className="auth-bg-blob"/>
      <div className="auth-bg-blob2"/>

      <div className="auth-logo">
          <img src="/icon-120.png" alt=""/>
        </div>
      <h1 className="auth-title">Chatself</h1>
      <p className="auth-sub">
        {mode === "forgot"
          ? "Enter your email and we'll send a reset link"
          : "Your personal knowledge vault"}
      </p>

      {error && (
        <div style={{ color:"var(--red)", fontSize:13, marginBottom:14, textAlign:"center", background:"var(--red-bg)", padding:"10px 16px", borderRadius:"var(--r-sm)", width:"100%", maxWidth:320, lineHeight:1.5 }}>
          {error}
        </div>
      )}

      {resetSent && (
        <div style={{ color:"var(--green)", fontSize:13, marginBottom:14, textAlign:"center", background:"var(--green-bg)", padding:"10px 16px", borderRadius:"var(--r-sm)", width:"100%", maxWidth:320, lineHeight:1.5 }}>
          ✅ Check your email for the reset link!
        </div>
      )}

      {/* Google — only on login/register */}
      {mode !== "forgot" && (
        <>
          <button className="btn-google" onClick={googleLogin} disabled={loading} style={{ marginBottom:4 }}>
            {loading
              ? <><div className="splash-spinner" style={{width:18,height:18,borderWidth:2}}/> Signing in...</>
              : <><img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="G"/> Continue with Google</>
            }
          </button>
          <div className="auth-divider">OR</div>
        </>
      )}

      {/* Email form */}
      <div className="auth-form">
        {mode === "register" && (
          <input className="auth-input" placeholder="Full name" value={name}
            onChange={e => setName(e.target.value)} disabled={loading} autoComplete="name"/>
        )}

        <input className="auth-input" type="email" placeholder="Email address"
          value={email} onChange={e => setEmail(e.target.value)} disabled={loading}
          autoComplete="email" onKeyDown={e => e.key === "Enter" && (mode === "forgot" ? forgotPassword() : emailAuth())}/>

        {mode !== "forgot" && (
          <input className="auth-input" type="password" placeholder="Password"
            value={password} onChange={e => setPass(e.target.value)} disabled={loading}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            onKeyDown={e => e.key === "Enter" && emailAuth()} style={{ marginBottom:8 }}/>
        )}

        {/* Forgot password link — only in login mode */}
        {mode === "login" && (
          <div style={{ textAlign:"right", marginBottom:12 }}>
            <button onClick={() => switchMode("forgot")} style={{ background:"none", border:"none", cursor:"pointer", color:"var(--green)", fontSize:13, fontWeight:600 }}>
              Forgot password?
            </button>
          </div>
        )}

        {mode === "forgot"
          ? <button className="btn-primary" onClick={forgotPassword} disabled={loading || resetSent}>
              {loading ? "Sending..." : resetSent ? "Email sent ✅" : "Send reset link"}
            </button>
          : <button className="btn-primary" onClick={emailAuth} disabled={loading}>
              {loading ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}
            </button>
        }
      </div>

      {/* Mode switch */}
      <p className="auth-switch">
        {mode === "forgot" ? (
          <><button onClick={() => switchMode("login")}>← Back to sign in</button></>
        ) : mode === "login" ? (
          <>Don't have an account? <button onClick={() => switchMode("register")}>Sign up</button></>
        ) : (
          <>Already have an account? <button onClick={() => switchMode("login")}>Sign in</button></>
        )}
      </p>

      {/* Feature chips — only on login/register */}
      {mode !== "forgot" && (
        <div className="auth-features">
          {[["📚","Topics"],["🔗","Links"],["📷","Images"],["📄","PDFs"],["⭐","Starred"],["🔍","Search"]].map(([icon,label]) => (
            <div key={label} className="auth-feature">
              <div className="auth-feature-icon">{icon}</div>
              <span>{label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
