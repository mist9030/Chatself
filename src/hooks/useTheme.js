import { useState, useEffect } from "react";

export default function useTheme() {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("chatself-theme");
    if (saved) return saved === "dark";
    // Fix: Respect system preference by default
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    const theme = dark ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("chatself-theme", theme);
    // Fix: Update theme-color meta dynamically for status bar
    const meta = document.querySelector('meta[name="theme-color"]:not([media])') 
      || document.createElement("meta");
    meta.name = "theme-color";
    meta.content = dark ? "#0b1215" : "#ffffff";
    if (!meta.parentNode) document.head.appendChild(meta);
  }, [dark]);

  const toggle = () => setDark(d => !d);
  return { dark, toggle };
}
