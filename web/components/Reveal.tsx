"use client";
// Sections rise into view as they scroll in (.rv gets .in). Watches the page for new sections too, so a client
// navigation reveals the next page the same way. Without the "js" class (no IntersectionObserver, a hidden tab, or
// reduced motion) everything is shown at once.
import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function Reveal() {
  const path = usePathname();
  useEffect(() => {
    const root = document.documentElement;
    if (!root.classList.contains("js")) return;
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    const watch = () => document.querySelectorAll(".rv:not(.in)").forEach((el) => io.observe(el));
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(document.body, { childList: true, subtree: true });
    // anything already on screen at load shows within a moment even if the observer is slow to report
    const t = setTimeout(() => {
      document.querySelectorAll(".rv:not(.in)").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) el.classList.add("in");
      });
    }, 700);
    return () => {
      io.disconnect();
      mo.disconnect();
      clearTimeout(t);
    };
  }, [path]);
  return null;
}
