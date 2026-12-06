import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatEther,
  http,
  isAddress,
  parseEther,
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
