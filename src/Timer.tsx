import { useState, useEffect } from "react";
import { Clock3, Pause, Play } from "lucide-react";
import type { Brief } from "./shared";
export function Timer({
  brief,
  host,
  toggle,
}: {
  brief: Brief;
  host: boolean;
  toggle: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!brief.started || brief.closed) return;
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [brief.started, brief.closed]);
  const seconds = Math.floor(
    (brief.elapsed + Math.max(0, brief.started ? now - brief.started : 0)) /
      1000,
  );
  return (
    <button
      className="timer"
      title={brief.started ? "Pause timer" : "Start timer"}
      disabled={!host || brief.closed}
      onClick={toggle}
    >
      <Clock3 />
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:
      {String(seconds % 60).padStart(2, "0")}
      {host && !brief.closed && (brief.started ? <Pause /> : <Play />)}
    </button>
  );
}
