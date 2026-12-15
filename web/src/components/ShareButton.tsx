import { useState } from "react";
import { publishApp } from "../lib/share";

const cache = new Map<string, string>();

export function ShareButton({ html, className = "preset-btn", knownUrl }: { html: string; className?: string; knownUrl?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "err">(
    cache.has(html) || knownUrl ? "done" : "idle"
  );
  const [url, setUrl] = useState(cache.get(html) ?? knownUrl ?? "");
  const [msg, setMsg] = useState("");

  const go = async () => {
    if (url) {
      try { await navigator.clipboard.writeText(url); setMsg("Link copied"); } catch { setMsg("Copy the link below"); }
      return;
    }
    setState("busy");
    try {
      const u = await publishApp(html);
      cache.set(html, u);
      setUrl(u);
      setState("done");
      try { await navigator.clipboard.writeText(u); setMsg("Link copied"); } catch { setMsg(""); }
    } catch (e) {
      setState("err");
      setMsg(e instanceof Error ? e.message : "Could not publish");
    }
  };

  return (
    <span className="share-wrap">
      <button type="button" className={className} onClick={() => void go()} disabled={state === "busy" || !html}>
        {state === "busy" ? "Publishing…" : url ? "Copy share link" : "Get share link"}
      </button>
      {url ? (
        <a className="share-link mono" href={url} target="_blank" rel="noopener noreferrer">{url.replace(/^https?:\/\//, "")}</a>
      ) : null}
      {msg ? <span className={state === "err" ? "share-msg share-msg--err" : "share-msg"} role="status">{msg}</span> : null}
    </span>
  );
}
