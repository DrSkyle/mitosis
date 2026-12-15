import { ShareButton } from "./ShareButton";
import { downloadProjectZip, isProject, splitProject } from "../lib/project";

export interface LibraryApp {
  id: number;
  title: string;
  prompt: string;
  html: string;
  score?: number;
  createdAt: string;
}

function openHtml(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  window.open(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function MyApps({
  apps,
  onRemake,
  onMake,
}: {
  apps: LibraryApp[];
  onRemake: (prompt: string, html: string) => void;
  onMake: () => void;
}) {
  return (
    <section className="container myapps">
      <h1 className="section-heading">Your apps</h1>
      <p className="section-note">Your duel winners, saved in this browser.</p>
      {apps.length === 0 ? (
        <div className="myapps-empty">
          <p>Nothing here yet. Your first app takes about two minutes.</p>
          <button type="button" className="btn btn-primary" onClick={onMake}>Make an app</button>
        </div>
      ) : (
        <div className="myapps-grid">
          {apps.map((a) => (
            <article key={a.id} className="myapp-card">
              <div className="myapp-frame">
                <iframe
                  title={a.title}
                  sandbox="allow-scripts"
                  srcDoc={a.html}
                  loading="lazy"
                  tabIndex={-1}
                />
              </div>
              <h3 className="myapp-title">{a.title}</h3>
              {isProject(a.html) ? (
                <button type="button" className="file-chip" style={{ alignSelf: "flex-start", border: 0, cursor: "pointer" }} onClick={() => downloadProjectZip(a.html, `mitosis-app-${a.id}`)}>
                  {splitProject(a.html).length} files · download .zip
                </button>
              ) : null}
              <div className="myapp-actions">
                <button type="button" className="preset-btn" onClick={() => openHtml(a.html)}>Open</button>
                <ShareButton html={a.html} />
                <button type="button" className="preset-btn" onClick={() => onRemake(a.prompt, a.html)}>Change it</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
