interface Env {
  WALRUS_PUBLISHER_URL?: string;
  WALRUS_AGGREGATOR_URL?: string;
  MITOSIS_ESCROW_ADDRESS?: string;
}

export const onRequestGet = async (context: { env: Env }) => {
  return Response.json({
    ok: true,
    service: "mitosis-cloudflare-pages",
    arc: {
      chainId: 5042002,
      escrowAddress:
        context.env.MITOSIS_ESCROW_ADDRESS ||
        "0xff24Ea302Fb9122d7A41AcCE00CfAcBAcd31B85B",
    },
    morse: {
      network: "testnet",
      publisherUrl:
        context.env.WALRUS_PUBLISHER_URL ||
        "https://publisher.walrus-testnet.walrus.space",
      aggregatorUrl:
        context.env.WALRUS_AGGREGATOR_URL ||
        "https://aggregator.walrus-testnet.walrus.space",
    },
  });
};
