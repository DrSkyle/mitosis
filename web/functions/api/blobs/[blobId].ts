interface Env {
  WALRUS_AGGREGATOR_URL?: string;
}

export const onRequestGet = async (context: {
  params: { blobId?: string };
  env: Env;
}) => {
  const blobId = context.params.blobId;
  if (!blobId) {
    return Response.json({ error: "Missing blobId" }, { status: 400 });
  }

  const aggregator = (
    context.env.WALRUS_AGGREGATOR_URL ||
    "https://aggregator.walrus-testnet.walrus.space"
  ).replace(/\/$/, "");

  try {
    const res = await fetch(`${aggregator}/v1/blobs/${encodeURIComponent(blobId)}`);
    if (!res.ok) {
      return Response.json(
        { error: `Walrus aggregator returned HTTP ${res.status}` },
        { status: 404 }
      );
    }
    const content = await res.text();
    const contentType = res.headers.get("content-type") || "text/plain";
    return Response.json({
      content,
      contentType,
      source: "walrus-testnet-aggregator",
    });
  } catch {
    return Response.json(
      { error: "Unable to reach Walrus Testnet aggregator." },
      { status: 502 }
    );
  }
};
