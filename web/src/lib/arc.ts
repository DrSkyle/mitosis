import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatEther,
  http,
  isAddress,
  parseEther,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hash,
} from "viem";

export const arcTestnet = defineChain({
  id: 5042002,
  name: "Arc Testnet",
  nativeCurrency: {
    name: "USDC",
    symbol: "USDC",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [
        (import.meta.env.VITE_ARC_RPC_URL ?? "").trim() ||
          "https://rpc.testnet.arc.io",
      ],
    },
  },
  blockExplorers: {
    default: {
      name: "Arc Explorer",
      url: "https://explorer.testnet.arc.io",
    },
  },
});

export const API_URL = (import.meta.env.VITE_API_URL ?? "").trim();

const DEFAULT_ESCROW_ADDRESS: Address =
  "0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B";

const rawEscrow = (
  import.meta.env.VITE_MITOSIS_ESCROW_ADDRESS ?? DEFAULT_ESCROW_ADDRESS
).trim();
export const escrowAddress: Address = isAddress(rawEscrow)
  ? rawEscrow
  : DEFAULT_ESCROW_ADDRESS;
export const hasConfiguredEscrow = escrowAddress !== zeroAddress;

export const MITOSIS_ESCROW_ABI = [
  {
    type: "function",
    name: "createMission",
    stateMutability: "payable",
    inputs: [
      { name: "parentAgentId", type: "uint256" },
      { name: "missionBlobId", type: "string" },
    ],
    outputs: [{ name: "missionId", type: "uint256" }],
  },
  {
    type: "function",
    name: "spawnChildAgent",
    stateMutability: "nonpayable",
    inputs: [
      { name: "missionId", type: "uint256" },
      { name: "parentAgentId", type: "uint256" },
      { name: "creator", type: "address" },
      { name: "role", type: "string" },
      { name: "dnaBlobId", type: "string" },
    ],
    outputs: [{ name: "childId", type: "uint256" }],
  },
  {
    type: "function",
    name: "settleMission",
    stateMutability: "nonpayable",
    inputs: [
      { name: "missionId", type: "uint256" },
      { name: "winningAgentId", type: "uint256" },
      { name: "prunedAgentIds", type: "uint256[]" },
      { name: "deliverableBlobId", type: "string" },
    ],
    outputs: [],
  },
  {
    type: "event",
    name: "MissionCreated",
    inputs: [
      { name: "missionId", type: "uint256", indexed: true },
      { name: "sponsor", type: "address", indexed: true },
      { name: "parentAgentId", type: "uint256", indexed: true },
      { name: "budget", type: "uint256", indexed: false },
      { name: "missionBlobId", type: "string", indexed: false },
    ],
  },
  {
    type: "event",
    name: "ChildSpawned",
    inputs: [
      { name: "agentId", type: "uint256", indexed: true },
      { name: "missionId", type: "uint256", indexed: true },
      { name: "parentId", type: "uint256", indexed: true },
      { name: "generation", type: "uint256", indexed: false },
      { name: "creator", type: "address", indexed: false },
      { name: "role", type: "string", indexed: false },
      { name: "dnaBlobId", type: "string", indexed: false },
    ],
  },
  {
    type: "function",
    name: "getAgentCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "getMissionCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const arcPublicClient = createPublicClient({
  chain: arcTestnet,
  transport: http(arcTestnet.rpcUrls.default.http[0]),
});

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

function getProvider(): Eip1193Provider {
  const eth = (window as Window & { ethereum?: Eip1193Provider }).ethereum;
  if (!eth) {
    throw new Error(
      "No EVM wallet detected. Install MetaMask or Rabby to move native USDC on Arc Testnet."
    );
  }
  return eth;
}

export async function switchOrAddArcTestnet(): Promise<void> {
  const provider = getProvider();
  const chainIdHex = `0x${arcTestnet.id.toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  } catch {
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chainIdHex,
          chainName: arcTestnet.name,
          nativeCurrency: arcTestnet.nativeCurrency,
          rpcUrls: [arcTestnet.rpcUrls.default.http[0]],
          blockExplorerUrls: [arcTestnet.blockExplorers.default.url],
        },
      ],
    });
  }
}

export async function connectArcWallet(): Promise<{
  address: Address;
  balanceUsdc: string;
}> {
  const provider = getProvider();
  await switchOrAddArcTestnet();

  const walletClient = createWalletClient({
    chain: arcTestnet,
    transport: custom(provider),
  });

  const [address] = await walletClient.requestAddresses();
  if (!address) {
    throw new Error("Wallet returned no account.");
  }

  let balanceUsdc = "0.00";
  try {
    const raw = await arcPublicClient.getBalance({ address });
    balanceUsdc = Number(formatEther(raw)).toFixed(3);
  } catch {
    // Ignore transient RPC balance lookup errors
  }

  return { address, balanceUsdc };
}

export async function fundMissionOnArc(
  account: Address,
  parentAgentId: number,
  budgetUsdc: number,
  missionRef: string
): Promise<Hash> {
  if (!hasConfiguredEscrow) {
    throw new Error("MitosisEscrow address not configured yet.");
  }

  const provider = getProvider();
  await switchOrAddArcTestnet();

  const walletClient = createWalletClient({
    account,
    chain: arcTestnet,
    transport: custom(provider),
  });

  const hash = await walletClient.writeContract({
    address: escrowAddress,
    abi: MITOSIS_ESCROW_ABI,
    functionName: "createMission",
    args: [BigInt(parentAgentId), missionRef],
    value: parseEther(String(budgetUsdc)),
  });

  await arcPublicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export function truncateAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function truncateBlobId(blobId: string): string {
  if (blobId.length <= 18) return blobId;
  return `${blobId.slice(0, 10)}…${blobId.slice(-6)}`;
}

/** Lock a bounty prize in the Arc testnet escrow. Returns the on-chain mission id. */
export async function escrowBountyPrize(
  account: Address,
  prizeUsdc: number,
  ref: string
): Promise<{ missionId: number; txHash: Hash }> {
  const txHash = await fundMissionOnArc(account, 1, prizeUsdc, ref);
  const receipt = await arcPublicClient.getTransactionReceipt({ hash: txHash });
  const logs = parseEventLogs({ abi: MITOSIS_ESCROW_ABI, logs: receipt.logs, eventName: "MissionCreated" });
  const id = logs[0]?.args.missionId;
  if (id === undefined) throw new Error("Escrow transaction confirmed but no mission id was found in its logs.");
  return { missionId: Number(id), txHash };
}

/** Register the winning builder on-chain and settle the escrowed prize to its owner. Poster's wallet signs both. */
export async function payBountyWinner(
  account: Address,
  missionId: number,
  winnerOwner: Address,
  role: string,
  dnaRef: string,
  deliverableRef: string
): Promise<Hash> {
  const provider = getProvider();
  await switchOrAddArcTestnet();
  const walletClient = createWalletClient({ account, chain: arcTestnet, transport: custom(provider) });

  const spawnHash = await walletClient.writeContract({
    address: escrowAddress,
    abi: MITOSIS_ESCROW_ABI,
    functionName: "spawnChildAgent",
    args: [BigInt(missionId), 1n, winnerOwner, role.slice(0, 60), dnaRef],
  });
  const spawnReceipt = await arcPublicClient.waitForTransactionReceipt({ hash: spawnHash });
  const spawned = parseEventLogs({ abi: MITOSIS_ESCROW_ABI, logs: spawnReceipt.logs, eventName: "ChildSpawned" });
  const childId = spawned[0]?.args.agentId;
  if (childId === undefined) throw new Error("Builder registered but its on-chain id was not found.");

  const settleHash = await walletClient.writeContract({
    address: escrowAddress,
    abi: MITOSIS_ESCROW_ABI,
    functionName: "settleMission",
    args: [BigInt(missionId), childId, [], deliverableRef],
  });
  await arcPublicClient.waitForTransactionReceipt({ hash: settleHash });
  return settleHash;
}
