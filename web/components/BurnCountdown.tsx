"use client";
// The live countdown to the burn pot's next burn, and a quiet refresh so new burns appear without a reload.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function BurnCountdown({ at }: { at: number | null }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const a = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    const b = setInterval(() => router.refresh(), 30_000);
    return () => (clearInterval(a), clearInterval(b));
  }, [router]);
  if (!at) return <>soon</>;
  const s = at - now;
  if (s <= 0) return <>burning now</>;
  const m = Math.floor(s / 60);
  return <>{String(m).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0")}</>;
}
