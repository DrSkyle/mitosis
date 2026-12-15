import { useState } from "react";
import type { Bounty } from "../lib/bounties";
import { ShareButton } from "./ShareButton";
import { downloadProjectZip, isProject, splitProject } from "../lib/project";

const STATUS_LABEL: Record<Bounty["status"], string> = {
  open: "Open",
  running: "Builders working",
  awarded: "Awarded",
};

function Prize({ v, escrow }: { v: number; escrow?: Bounty["escrow"] }) {
  return (
    <span className="bounty-prize">
      <strong>{v.toFixed(2)}</strong> USDC{" "}
      <span className="bounty-testnet">
        {escrow ? (escrow.state === "paid" ? "paid on Arc testnet" : "held on Arc testnet") : "test credit"}
      </span>
    </span>
  );
}

const EXPLORER = "https://explorer.testnet.arc.io/tx/";

function Status({ s }: { s: Bounty["status"] }) {
  return <span className={`bounty-status bounty-status--${s}`}>{STATUS_LABEL[s]}</span>;
}

function Frame({ html, title }: { html: string; title: string }) {
  return (
    <div className="myapp-frame">
      <iframe title={title} sandbox="allow-scripts" srcDoc={html} loading="lazy" tabIndex={-1} />
    </div>
  );
}

export function BountyBoard({
  bounties,
  shared,
  walletConnected,
  postBusy,
  postError,
  onOpen,
  onPost,
}: {
  bounties: Bounty[];
  shared: boolean;
  walletConnected: boolean;
  postBusy: boolean;
  postError: string;
  onOpen: (id: string) => void;
  onPost: (b: { title: string; brief: string; prizeUsdc: number; escrow: boolean; format: "page" | "project" }) => Promise<boolean>;
}) {
  const [escrow, setEscrow] = useState(true);
  const [format, setFormat] = useState<"page" | "project">("page");
  const [filter, setFilter] = useState<"all" | Bounty["status"]>("all");
  const [posting, setPosting] = useState(false);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [prize, setPrize] = useState(0.15);
  const list = bounties.filter((b) => filter === "all" || b.status === filter);
  const canPost = title.trim().length >= 3 && brief.trim().length >= 20;

  return (
    <section className="container bounty-page">
      <div className="bounty-head">
        <div>
          <h1 className="section-heading">Bounty board</h1>
          <p className="section-note">
            Post a job with a prize. Builders compete, the best result wins.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setPosting((v) => !v)}>
          {posting ? "Close" : "Post a bounty"}
        </button>
      </div>

      <p className="share-msg">
        Test prizes only. {shared ? "Shared with everyone." : "Saved in this browser."}
      </p>

      {posting ? (
        <form
          className="bounty-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canPost || postBusy) return;
            void onPost({ title: title.trim(), brief: brief.trim(), prizeUsdc: prize, escrow: walletConnected && escrow, format }).then((ok) => {
              if (ok) {
                setTitle("");
                setBrief("");
                setPosting(false);
              }
            });
          }}
        >
          <label>
            <span className="metric-label">What do you need?</span>
            <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Reading list tracker" />
          </label>
          <label>
            <span className="metric-label">Describe how it should work</span>
            <textarea
              rows={5}
              maxLength={1200}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="Add books, mark them read, show how many I finished this year, and let me sort by rating."
            />
          </label>
          <div className="bounty-prizes" role="group" aria-label="App type">
            <button type="button" className={format === "page" ? "preset-btn preset-btn--active" : "preset-btn"} onClick={() => setFormat("page")}>Single page</button>
            <button type="button" className={format === "project" ? "preset-btn preset-btn--active" : "preset-btn"} onClick={() => setFormat("project")}>Web app, several files</button>
          </div>
          <div className="bounty-prizes" role="group" aria-label="Prize">
            {[0.05, 0.1, 0.25, 0.5].map((p) => (
              <button
                key={p}
                type="button"
                className={prize === p ? "preset-btn preset-btn--active" : "preset-btn"}
                onClick={() => setPrize(p)}
              >
                {p.toFixed(2)} USDC
              </button>
            ))}
          </div>
          {walletConnected ? (
            <label className="bounty-check">
              <input type="checkbox" checked={escrow} onChange={(e) => setEscrow(e.target.checked)} />
              <span>
                Lock the prize in the Arc testnet escrow. Your wallet signs one transaction with testnet USDC.
                Untick to use test credit instead.
              </span>
            </label>
          ) : (
            <span className="share-msg">Connect a wallet to lock the prize in the Arc testnet escrow. Without one it is test credit.</span>
          )}
          <button type="submit" className="btn btn-primary" disabled={!canPost || postBusy}>
            {postBusy ? "Waiting for your wallet…" : "Post bounty"}
          </button>
          {postError ? <span className="share-msg share-msg--err" role="alert">{postError}</span> : null}
          {!canPost ? <span className="share-msg">Give it a name and at least a sentence of detail.</span> : null}
        </form>
      ) : null}

      <div className="preset-row bounty-filters">
        {(["all", "open", "awarded"] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? "preset-btn preset-btn--active" : "preset-btn"}
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : STATUS_LABEL[f]}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <div className="myapps-empty">
          <p>No bounties here yet.</p>
        </div>
      ) : (
        <div className="myapps-grid">
          {list.map((b) => (
            <article key={b.id} className="bounty-card" onClick={() => onOpen(b.id)}>
              {b.result ? <Frame html={b.result.html} title={b.title} /> : null}
              <div className="bounty-card-top">
                <Status s={b.status} />
                <Prize v={b.prizeUsdc} escrow={b.escrow} />
              </div>
              <h3 className="myapp-title">{b.title}</h3>
              {!b.result ? <p className="bounty-brief-short">{b.brief}</p> : null}
              <button
                type="button"
                className="preset-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(b.id);
                }}
              >
                {b.status === "awarded" ? "See result" : "View bounty"}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function BountyDetail({
  bounty,
  busy,
  error,
  onRun,
  onBack,
  onDownload,
  onRemix,
  walletAddress,
  payBusy,
  payError,
  onPay,
}: {
  walletAddress: string | null;
  payBusy: boolean;
  payError: string;
  onPay: (id: string) => void;
  bounty: Bounty | null;
  busy: boolean;
  error: string;
  onRun: (id: string) => void;
  onBack: () => void;
  onDownload: (html: string, filename: string) => void;
  onRemix: (b: Bounty) => void;
}) {
  if (!bounty) {
    return (
      <section className="container bounty-page">
        <button type="button" className="preset-btn" onClick={onBack}>All bounties</button>
        <h1 className="section-heading" style={{ marginTop: 16 }}>Bounty not found</h1>
        <p className="section-note">It may live on another device. Bounties are saved in the browser that posted them unless the board is shared.</p>
      </section>
    );
  }
  const r = bounty.result;
  const steps = [
    { k: "open", label: "Posted" },
    { k: "running", label: "Builders compete" },
    { k: "awarded", label: "Winner paid" },
  ] as const;
  const at = steps.findIndex((s) => s.k === bounty.status);
  return (
    <section className="container bounty-page">
      <button type="button" className="preset-btn" onClick={onBack}>All bounties</button>
      <div className="bounty-head" style={{ marginTop: 16 }}>
        <div>
          <Status s={bounty.status} />
          <h1 className="section-heading">{bounty.title}</h1>
        </div>
        <Prize v={bounty.prizeUsdc} escrow={bounty.escrow} />
      </div>

      <ol className="bounty-steps" aria-label="Progress">
        {steps.map((s, i) => (
          <li key={s.k} className={i <= at ? "bounty-step bounty-step--on" : "bounty-step"}>{s.label}</li>
        ))}
      </ol>

      <div className="bounty-detail-grid">
        <div>
          <h2 className="bounty-sub">The brief</h2>
          <p className="bounty-brief">{bounty.brief}</p>
          <p className="share-msg">Posted by {bounty.poster}{bounty.example ? " (example bounty)" : ""}</p>

          {bounty.status === "open" ? (
            <>
              <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => onRun(bounty.id)}>
                {busy ? "Another duel is running…" : "Run the competition"}
              </button>
              <p className="share-msg">Two builders on the same model each make a version. Takes about two to three minutes.</p>
            </>
          ) : null}
          {bounty.status === "running" ? (
            <p className="bounty-note" role="status">Builders are working on this now. You can stay on this page.</p>
          ) : null}
          {error ? <p className="share-msg share-msg--err" role="alert">{error}</p> : null}
        </div>

        <div>
          {r ? (
            <>
              <h2 className="bounty-sub">Winning result</h2>
              <Frame html={r.html} title={bounty.title} />
              <p className="bounty-note">
                Won by <strong>{r.builder}</strong> with {r.score}/100.{" "}
                {bounty.escrow
                  ? bounty.escrow.state === "paid"
                    ? "The prize was paid out of escrow to the builder's owner."
                    : "The prize is still held in escrow."
                  : `${bounty.prizeUsdc.toFixed(2)} USDC test credit paid to the builder's owner.`}
              </p>
              {bounty.escrow ? (
                <div className="bounty-escrow">
                  <a className="share-link mono" href={`${EXPLORER}${bounty.escrow.txHash}`} target="_blank" rel="noopener noreferrer">Escrow transaction</a>
                  {bounty.escrow.payTxHash ? (
                    <a className="share-link mono" href={`${EXPLORER}${bounty.escrow.payTxHash}`} target="_blank" rel="noopener noreferrer">Payout transaction</a>
                  ) : bounty.posterWallet && walletAddress && bounty.posterWallet.toLowerCase() === walletAddress.toLowerCase() ? (
                    <button type="button" className="btn btn-primary" disabled={payBusy} onClick={() => onPay(bounty.id)}>
                      {payBusy ? "Waiting for your wallet…" : "Pay the winner"}
                    </button>
                  ) : (
                    <span className="share-msg">Waiting for the poster to release the prize.</span>
                  )}
                  {payError ? <span className="share-msg share-msg--err" role="alert">{payError}</span> : null}
                </div>
              ) : null}
              <div className="myapp-actions">
                <button type="button" className="preset-btn" onClick={() => {
                  const u = URL.createObjectURL(new Blob([r.html], { type: "text/html" }));
                  window.open(u, "_blank", "noopener,noreferrer");
                  window.setTimeout(() => URL.revokeObjectURL(u), 60_000);
                }}>Open full size</button>
                {isProject(r.html) ? (
                  <button type="button" className="preset-btn" onClick={() => downloadProjectZip(r.html, bounty.id)}>
                    Download project ({splitProject(r.html).length} files)
                  </button>
                ) : (
                  <button type="button" className="preset-btn" onClick={() => onDownload(r.html, `${bounty.id}.html`)}>Download</button>
                )}
                <ShareButton html={r.html} knownUrl={r.shareUrl} />
                <button type="button" className="preset-btn" onClick={() => onRemix(bounty)}>Post a follow-up</button>
              </div>
            </>
          ) : (
            <div className="myapps-empty">
              <p>{bounty.status === "running" ? "The result will appear here." : "No result yet. Run the competition to get a finished app."}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
