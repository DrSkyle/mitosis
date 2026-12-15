export type BountyStatus = "open" | "running" | "awarded";

export interface BountyResult {
  html: string;
  score: number;
  builder: string;
  /** Wallet that owns the winning builder (gets the prize). */
  ownerWallet?: string;
  missionId: number;
  shareUrl?: string;
  /** Walrus ids recorded on-chain when the prize is paid. */
  dnaRef?: string;
  deliverableRef?: string;
}

export interface BountyEscrow {
  /** Mission id on the Arc testnet MitosisEscrow contract. */
  missionId: number;
  txHash: string;
  state: "held" | "paid";
  payTxHash?: string;
  paidTo?: string;
}

export interface Bounty {
  id: string;
  title: string;
  brief: string;
  /** Test credit in USDC. Not real money. */
  prizeUsdc: number;
  poster: string;
  posterWallet?: string;
  /** "project" asks builders for a multi-file web app. */
  format?: "page" | "project";
  /** Present when the prize really is locked in the Arc testnet escrow. */
  escrow?: BountyEscrow;
  status: BountyStatus;
  createdAt: string;
  awardedAt?: string;
  example?: boolean;
  result?: BountyResult;
}

export const EXAMPLE_BOUNTIES: Bounty[] = [
  {
    id: "ex-invoice",
    title: "One-page invoice maker",
    brief:
      "A page where I add line items with quantity and price, set a tax percent and a due date, and see the total update live. A Print button should give a clean invoice layout.",
    prizeUsdc: 0.25,
    poster: "example",
    status: "open",
    createdAt: "2026-12-15T00:00:00.000Z",
    example: true,
  },
  {
    id: "ex-split",
    title: "Group trip expense splitter",
    brief:
      "Add people and who paid what, then show who owes whom with the fewest transfers. Use a clear table, and let me remove an expense.",
    prizeUsdc: 0.15,
    poster: "example",
    status: "open",
    createdAt: "2026-12-15T00:00:00.000Z",
    example: true,
  },
  {
    id: "ex-pomodoro",
    title: "Focus timer with a daily tally",
    brief:
      "A 25 minute focus timer with start, pause and reset, a 5 minute break mode, and a small count of sessions finished today that survives a refresh.",
    prizeUsdc: 0.1,
    poster: "example",
    status: "open",
    createdAt: "2026-12-15T00:00:00.000Z",
    example: true,
  },
];

export function newBountyId(): string {
  return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function bountyIdFromPath(pathname: string): string | null {
  const m = /^\/bounties\/([A-Za-z0-9_-]{1,40})\/?$/.exec(pathname);
  return m ? m[1] : null;
}

/** Shared board, only available when the Worker has a KV namespace bound. */
export async function fetchSharedBounties(): Promise<{ shared: boolean; bounties: Bounty[] }> {
  try {
    const res = await fetch("/api/bounties");
    if (!res.ok) return { shared: false, bounties: [] };
    const data = (await res.json()) as { shared?: boolean; bounties?: Bounty[] };
    return { shared: Boolean(data.shared), bounties: Array.isArray(data.bounties) ? data.bounties : [] };
  } catch {
    return { shared: false, bounties: [] };
  }
}

export async function pushSharedBounty(b: Bounty): Promise<void> {
  try {
    await fetch("/api/bounties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(b),
    });
  } catch {
    /* local copy still stands */
  }
}
