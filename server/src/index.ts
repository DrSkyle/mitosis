import "dotenv/config";
import cors from "cors";
import express from "express";
import {
  ensureGenesisAgent,
  getStateSnapshot,
  runDarwinianMission,
  type RunMissionRequest,
} from "./engine.js";
import { getMorseNetworkInfo, readBlobFromWalrus } from "./morse.js";

const app = express();
const PORT = Number(process.env.PORT || 8787);

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "mitosis-server",
    morse: getMorseNetworkInfo(),
  });
});

app.get("/api/state", async (_req, res) => {
  try {
    await ensureGenesisAgent();
    res.json({
      ...getStateSnapshot(),
      morse: getMorseNetworkInfo(),
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to load state.",
    });
  }
});

app.post("/api/missions/run", async (req, res) => {
  try {
    const body = req.body as Partial<RunMissionRequest>;
    if (!body.prompt || typeof body.prompt !== "string" || !body.prompt.trim()) {
      res.status(400).json({ error: "Mission prompt is required." });
      return;
    }

    const mission = await runDarwinianMission({
      parentAgentId: Number(body.parentAgentId || 1),
      prompt: body.prompt.trim(),
      budgetUsdc: Number(body.budgetUsdc || 1),
      sponsorWallet: body.sponsorWallet,
      arcFundingTxHash: body.arcFundingTxHash,
      onChainMissionId: body.onChainMissionId,
      byokApiKey: body.byokApiKey,
      byokBaseUrl: body.byokBaseUrl,
      byokModel: body.byokModel,
    });

    res.json({
      mission,
      state: getStateSnapshot(),
    });
  } catch (error) {
    res.status(400).json({
      error: error instanceof Error ? error.message : "Failed to execute mission.",
    });
  }
});

app.get("/api/blobs/:blobId", async (req, res) => {
  const blob = await readBlobFromWalrus(req.params.blobId);
  if (!blob) {
    res.status(404).json({ error: "Walrus blob not found." });
    return;
  }
  res.json(blob);
});

await ensureGenesisAgent();
app.listen(PORT, () => {
  console.log(`Mitosis server listening on http://127.0.0.1:${PORT}`);
});
