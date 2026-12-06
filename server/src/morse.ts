import crypto from "node:crypto";
import {
  HttpPublisherWriteAdapter,
  Network,
  morseConfig,
  toSuiAddress,
} from "@arcadiasystems/morse-sdk";

export interface MorseStoredBlob {
  blobId: string;
  blobObjectId?: string;
  aggregatorUrl: string;
  mode: "walrus-testnet-morse" | "local-fallback";
  contentType: string;
  bytes: number;
  storedAt: string;
}

const DEFAULT_PUBLISHER =
  process.env.MORSE_PUBLISHER_URL?.trim() ||
  "https://publisher.walrus-testnet.walrus.space";

const testnetConfig = morseConfig({
  network: Network.Testnet,
  walrusEndpoints: {
    aggregator:
      process.env.MORSE_AGGREGATOR_URL?.trim() ||
      "https://aggregator.walrus-testnet.walrus.space",
    publisher: DEFAULT_PUBLISHER,
  },
});

const DEFAULT_SUI_OWNER =
  process.env.MORSE_OWNER_SUI_ADDRESS?.trim() ||
  "0x0000000000000000000000000000000000000000000000000000000000000001";

const DEFAULT_EPOCHS = Number(process.env.MORSE_EPOCHS || 5);

const localBlobCache = new Map<string, { content: string; contentType: string }>();

export function getMorseNetworkInfo() {
  return {
    network: testnetConfig.network,
    packageId: testnetConfig.packageId,
    registryId: testnetConfig.registryId,
    publisherUrl: DEFAULT_PUBLISHER,
    aggregatorUrl: testnetConfig.walrusEndpoints.aggregator,
  };
}

/**
 * Publishes UTF-8 content (Agent DNA JSON or Markdown deliverable) to Walrus Testnet
 * through @arcadiasystems/morse-sdk's HttpPublisherWriteAdapter.
 */
export async function publishToWalrusViaMorse(
  content: string,
  contentType = "application/json"
): Promise<MorseStoredBlob> {
  const bytes = new TextEncoder().encode(content);
  const storedAt = new Date().toISOString();

  try {
    const writer = HttpPublisherWriteAdapter.fromConfig({
      publisherUrl: DEFAULT_PUBLISHER,
      ownerAddress: toSuiAddress(DEFAULT_SUI_OWNER),
    });

    const result = await writer.uploadBlob(bytes, {
      epochs: DEFAULT_EPOCHS,
      deletable: false,
      signal: AbortSignal.timeout(4000),
    });

    const blobId = String(result.blobId);
    const aggregatorUrl = `${testnetConfig.walrusEndpoints.aggregator}/v1/blobs/${blobId}`;
    localBlobCache.set(blobId, { content, contentType });

    return {
      blobId,
      blobObjectId: result.blobObjectId ? String(result.blobObjectId) : undefined,
      aggregatorUrl,
      mode: "walrus-testnet-morse",
      contentType,
      bytes: bytes.byteLength,
      storedAt,
    };
  } catch {
    // Content-addressed deterministic fallback if testnet publisher is rate-limited/offline
    const hash = crypto
      .createHash("sha256")
      .update(bytes)
      .digest("base64url")
      .slice(0, 43);
    const fallbackId = `walrus_sim_${hash}`;
    localBlobCache.set(fallbackId, { content, contentType });

    return {
      blobId: fallbackId,
      aggregatorUrl: `/api/blobs/${fallbackId}`,
      mode: "local-fallback",
      contentType,
      bytes: bytes.byteLength,
      storedAt,
    };
  }
}

export async function readBlobFromWalrus(
  blobId: string
): Promise<{ content: string; contentType: string; source: string } | null> {
  const cached = localBlobCache.get(blobId);
  if (cached) {
    return {
      ...cached,
      source: blobId.startsWith("walrus_sim_") ? "local-fallback" : "walrus-testnet-cache",
    };
  }

  try {
    const url = `${testnetConfig.walrusEndpoints.aggregator}/v1/blobs/${encodeURIComponent(blobId)}`;
    const response = await fetch(url);
    if (!response.ok) return null;
    const content = await response.text();
    const contentType = response.headers.get("content-type") || "text/plain";
    return { content, contentType, source: "walrus-testnet-aggregator" };
  } catch {
    return null;
  }
}
