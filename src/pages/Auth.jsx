import { signInWithPopup } from "firebase/auth";
import { auth, provider } from "../firebase";

export default function Auth() {
  const handleGoogle = async () => {
    try {
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-logo">💬</div>
      <h1 className="auth-title">Chatself</h1>
      <p className="auth-sub">
        Your personal knowledge vault.<br />
        Save anything. Find everything.
      </p>
      <button className="btn-google" onClick={handleGoogle}>
        <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="Google" />
        Continue with Google
      </button>
      <p className="auth-note">Free forever. No credit card needed.</p>
    </div>
  );
}