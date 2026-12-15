import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetPipeline } from "../src/blender/assetPipeline.ts";
import type { BlenderExecutor } from "../src/blender/blenderMcpClient.ts";
import { ENVELOPE_JSON_END, ENVELOPE_JSON_START } from "../src/blender/renderRigScript.ts";
import { createDefaultConfig } from "../src/core/config.ts";
import type { CritiquePassRecord, EnvelopeConfig } from "../src/core/types.ts";
import type { AssetCritic } from "../src/gemini/assetCritic.ts";

function makeFakeBlender(tempDir: string): BlenderExecutor {
  return {
    async ping() {
      return true;
    },
    async getSceneInfo() {
      return { objects: ["MedievalSword"] };
    },
    async executePython(code: string) {
      if (code.includes("export_scene")) {
        const match = /EXPORT_PATH = ("[^"]+")/.exec(code);
        const exportPath = match ? (JSON.parse(match[1]!) as string) : path.join(tempDir, "out.glb");
        fs.mkdirSync(path.dirname(exportPath), { recursive: true });
        fs.writeFileSync(exportPath, Buffer.from("glTF-mock-binary-data-12345"));
        return `${ENVELOPE_JSON_START}\n${JSON.stringify({ exportPath, objects: ["MedievalSword"], bytes: 27 })}\n${ENVELOPE_JSON_END}`;
      }

      // Render + audit script mock
      const dirMatch = /OUT_DIR = ("[^"]+")/.exec(code);
      const outDir = dirMatch ? (JSON.parse(dirMatch[1]!) as string) : tempDir;
      fs.mkdirSync(outDir, { recursive: true });
      const angles = ["front", "back", "side_right", "three_quarter", "top", "wireframe"] as const;
      const renders = angles.map((angle) => {
        const fp = path.join(outDir, `${angle}.png`);
        fs.writeFileSync(fp, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        return { angle, filePath: fp };
      });
      return `${ENVELOPE_JSON_START}\n${JSON.stringify({
        diagnostics: {
          objectNames: ["MedievalSword"],
          triangleCount: 920,
          vertexCount: 512,
          dimensionsMeters: [0.32, 0.14, 1.12],
          dimensionsStuds: [1.14, 0.5, 4.0],
          nonManifoldEdges: 0,
          invertedNormalFaces: 0,
          hasUvMap: true,
          materialCount: 4,
          originOffsetMeters: [0, 0, 0],
          warnings: [],
        },
        renders,
      })}\n${ENVELOPE_JSON_END}`;
    },
  };
}

function makeFakeCritic(verdictsByPass: Record<number, { score: number; verdict: "needs_revision" | "approved" }>): AssetCritic {
  return {
    async critiquePass(params) {
      const cfg = verdictsByPass[params.passNumber] ?? { score: 90, verdict: "approved" };
      // Mirror AssetCritic's real server-side guard: cannot approve before minPassesRequired
      const enforcedVerdict =
        params.passNumber < params.asset.minPassesRequired ? "needs_revision" : cfg.verdict;

      const record: CritiquePassRecord = {
        passNumber: params.passNumber,
        timestamp: new Date().toISOString(),
        modelUsed: "gemini-2.5-flash-mock",
        score: cfg.score,
        verdict: enforcedVerdict,
        summary: `Mock critique pass #${params.passNumber}`,
        weakPoints:
          enforcedVerdict === "needs_revision"
            ? [
                {
                  severity: "major",
                  category: "silhouette",
                  location: "crossguard",
                  problem: "Crossguard looks overly flat and blocky",
                  exactBlenderFix: "Add 1-segment chamfer and flared quillons",
                },
              ]
            : [],
        meshDiagnostics: params.diagnostics,
        renders: params.renders,
        styleReferenceIdsUsed: ["low-poly-trucks"],
      };
      return record;
    },
  } as AssetCritic;
}

test("AssetPipeline hard-blocks Roblox export on critical assets until 2-3 Gemini critique passes complete", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-pipeline-"));
  try {
    const config: EnvelopeConfig = createDefaultConfig();
    config.roblox.stagingDir = path.join(tmp, "staging");
    config.critique.criticalMinPasses = 2;
    config.critique.criticalMaxPasses = 3;
    config.critique.pauseBeforeExport = false;

    const pipeline = new AssetPipeline(
      makeFakeCritic({
        1: { score: 62, verdict: "needs_revision" },
        2: { score: 91, verdict: "approved" },
      }),
      {
        storePath: path.join(tmp, "assets.json"),
        rendersRoot: path.join(tmp, "renders"),
      },
    );

    const blender = makeFakeBlender(tmp);
    const [sword] = pipeline.declareAssets(
      [
        {
          name: "HeroMedievalSword",
          description: "Hero low-poly medieval greatsword",
          tier: "critical",
          blenderObjects: ["MedievalSword"],
          targetStudSize: [1.2, 0.5, 4.2],
        },
      ],
      "low-poly",
      config,
    );

    // 0 passes -> MUST BLOCK export
    assert.equal(pipeline.assertExportAllowed(sword!.id).allowed, false);
    await assert.rejects(
      () => pipeline.exportToRoblox({ assetId: sword!.id, blender, config }),
      /EXPORT BLOCKED/,
    );

    // Pass 1 -> MUST STILL BLOCK export (1/2 min passes)
    const p1 = await pipeline.runCritiquePass({ assetId: sword!.id, blender, config });
    assert.equal(p1.pass.passNumber, 1);
    assert.equal(p1.asset.status, "needs_revision");
    assert.equal(pipeline.assertExportAllowed(sword!.id).allowed, false);
    await assert.rejects(
      () => pipeline.exportToRoblox({ assetId: sword!.id, blender, config }),
      /EXPORT BLOCKED/,
    );

    // Pass 2 -> APPROVED -> Export succeeds into local staging!
    const p2 = await pipeline.runCritiquePass({ assetId: sword!.id, blender, config });
    assert.equal(p2.pass.passNumber, 2);
    assert.equal(p2.asset.status, "approved");
    assert.equal(pipeline.assertExportAllowed(sword!.id).allowed, true);

    const exported = await pipeline.exportToRoblox({ assetId: sword!.id, blender, config });
    assert.equal(exported.asset.status, "exported");
    assert.equal(exported.importResult.mode, "local_staging");
    assert.ok(fs.existsSync(exported.importResult.localFilePath));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AssetPipeline pauses for manual approval when pauseBeforeExport is enabled", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envelope-pause-"));
  try {
    const config = createDefaultConfig();
    config.roblox.stagingDir = path.join(tmp, "staging");
    config.critique.pauseBeforeExport = true;

    const pipeline = new AssetPipeline(
      makeFakeCritic({
        1: { score: 70, verdict: "needs_revision" },
        2: { score: 92, verdict: "approved" },
      }),
      {
        storePath: path.join(tmp, "assets.json"),
        rendersRoot: path.join(tmp, "renders"),
      },
    );

    const blender = makeFakeBlender(tmp);
    const [shop] = pipeline.declareAssets(
      [{ name: "SwordShop", description: "Town centerpiece shop", tier: "critical" }],
      "low-poly",
      config,
    );

    await pipeline.runCritiquePass({ assetId: shop!.id, blender, config });
    const p2 = await pipeline.runCritiquePass({ assetId: shop!.id, blender, config });
    assert.equal(p2.asset.status, "ready_for_approval");
    assert.equal(pipeline.assertExportAllowed(shop!.id).allowed, false);

    // Manual sign-off unlocks export
    pipeline.approveForExport(shop!.id);
    assert.equal(pipeline.assertExportAllowed(shop!.id).allowed, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
