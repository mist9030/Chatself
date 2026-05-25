import { useState, useEffect } from "react";

export default function useTheme() {
  const [dark, setDark] = useState(() => {
    return localStorage.getItem("chatself-theme") === "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    localStorage.setItem("chatself-theme", dark ? "dark" : "light");
  }, [dark]);

  const toggle = () => setDark(d => !d);
  return { dark, toggle };
}