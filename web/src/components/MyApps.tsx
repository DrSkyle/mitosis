import { ShareButton } from "./ShareButton";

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
  onDownload,
  onRemake,
  onMake,
}: {
  apps: LibraryApp[];
  onDownload: (html: string, filename: string) => void;
  onRemake: (prompt: string, html: string) => void;
  onMake: () => void;
}) {
  return (
    <section className="container myapps">
      <h1 className="section-heading">Your apps</h1>
      <p className="section-note">Every duel winner you made, saved in this browser. Share one to get a public link.</p>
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
              <div className="myapp-actions">
                <button type="button" className="preset-btn" onClick={() => openHtml(a.html)}>Open</button>
                <button type="button" className="preset-btn" onClick={() => onDownload(a.html, `mitosis-app-${a.id}.html`)}>Download</button>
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
