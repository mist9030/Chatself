// toast.js — Premium toast with undo support + auto-dismiss
let _timer = null;

export function showToast(msg, duration = 2800, action = null) {
  // Remove existing toast
  const old = document.querySelector(".toast");
  if (old) { old.remove(); clearTimeout(_timer); }

  const el = document.createElement("div");
  el.className = "toast";

  // Icon detection for auto-prefix styling
  const isError   = msg.startsWith("❌");
  const isSuccess = msg.startsWith("✅");
  const isUndo    = action?.label === "Undo";

  if (isError)   el.style.borderLeft = "3px solid var(--red)";
  if (isSuccess) el.style.borderLeft = "3px solid var(--green)";

  const txt = document.createElement("span");
  txt.textContent = msg;
  txt.style.flex = "1";
  el.appendChild(txt);

  if (action) {
    const btn = document.createElement("button");
    btn.textContent = action.label;
    btn.style.cssText = [
      "padding:5px 12px",
      "border:1.5px solid rgba(255,255,255,0.35)",
      "border-radius:8px",
      "background:transparent",
      "color:#fff",
      "font-size:12px",
      "font-weight:700",
      "cursor:pointer",
      "flex-shrink:0",
      "white-space:nowrap",
      "transition:background 0.15s",
      isUndo ? "border-color:rgba(16,185,129,0.7);color:#6ee7b7" : "",
    ].join(";");
    btn.onmouseenter = () => btn.style.background = "rgba(255,255,255,0.12)";
    btn.onmouseleave = () => btn.style.background = "transparent";
    btn.onclick = () => { el.remove(); clearTimeout(_timer); action.onClick?.(); };
    el.appendChild(btn);
  }

  document.body.appendChild(el);
  _timer = setTimeout(() => el?.remove(), duration + 300);
}
