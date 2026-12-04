import { useEffect, useState } from "react";
import { ThinkingIndicator } from "../thinkingMotion";
import "./ThinkingBlock.css";

export function ThinkingBlock({
  text,
  active,
  seconds,
  prompt,
  toolName,
}: {
  text: string;
  active: boolean;
  seconds?: number;
  prompt?: string;
  toolName?: string;
}) {
  const [open, setOpen] = useState(active);
  const [manual, setManual] = useState(false);
  const [liveElapsed, setLiveElapsed] = useState(0);

  useEffect(() => {
    if (!manual) setOpen(active);
  }, [active, manual]);

  useEffect(() => {
    if (!active) {
      setLiveElapsed(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setLiveElapsed(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  if (!text) return null;

  const headerLabel = active
    ? `Thinking${liveElapsed > 0 ? ` · ${liveElapsed}s` : "…"}`
    : seconds !== undefined
      ? `Thought for ${seconds}s`
      : "Tool reasoning trace";

  return (
    <section
      className={`pm-chat-thinking${active ? " is-active" : ""}`}
      data-testid="ai-thinking-block"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setManual(true);
          setOpen(!open);
        }}
      >
        <span className="pm-ws-thinking-head-left">
          <ThinkingIndicator
            placement="chat"
            state={active ? (toolName ? "tool-running" : "thinking") : "completed"}
            size={18}
            prompt={prompt}
            toolName={toolName}
            decorative
          />
          <span>{headerLabel}</span>
        </span>
        <span className="pm-ws-thinking-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && <div className="pm-ws-thinking-body">{text}</div>}
    </section>
  );
}
