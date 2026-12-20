"use client";
// Light and dark. The choice is kept on this device only; a script in the page head applies it before first paint.
export function ThemeToggle() {
  const flip = () => {
    const root = document.documentElement;
    const t = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    const apply = () => {
      root.setAttribute("data-theme", t);
      try {
        localStorage.setItem("helm-theme", t);
      } catch {}
    };
    // a slow cross-fade of the whole page, photos included; instant for people who asked for less motion
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (doc.startViewTransition && !still) {
      root.classList.add("theme-fade");
      const vt = doc.startViewTransition(apply) as { finished?: Promise<void> };
      vt.finished?.finally(() => root.classList.remove("theme-fade"));
    } else apply();
  };
  return (
    <button className="toggle" id="theme" aria-label="Switch theme" onClick={flip}>
      <svg className="sun" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M10 6.2a3.8 3.8 0 100 7.6 3.8 3.8 0 000-7.6z" fill="currentColor" stroke="none" />
        <path d="M10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6L16 16M4 16l1.4-1.4M14.6 5.4L16 4" />
      </svg>
      <svg className="moon" viewBox="0 0 20 20">
        <path d="M16.5 12.2A7 7 0 017.8 3.5a7 7 0 108.7 8.7z" fill="currentColor" />
      </svg>
    </button>
  );
}
