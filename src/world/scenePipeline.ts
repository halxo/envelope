import fs from "node:fs";
import path from "node:path";
import type { BlenderExecutor } from "../blender/blenderMcpClient.ts";
import { extractEnvelopeJson } from "../blender/renderRigScript.ts";
import { buildSceneRenderRigScript } from "../blender/sceneRigScript.ts";
import { STATE_DIR } from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type {
  EnvelopeConfig,
  SceneCritiquePassRecord,
  SceneRenderArtifact,
  SpatialLayoutGraph,
} from "../core/types.ts";
import type { SceneCritic } from "../gemini/sceneCritic.ts";
import { robloxStudsToBlenderMeters } from "./layoutManager.ts";

export class ScenePipeline {
  private readonly storePath: string;
  private readonly rendersRoot: string;
  private readonly critic: SceneCritic;
  private passes: SceneCritiquePassRecord[] = [];

  constructor(
    critic: SceneCritic,
    options?: {
      storePath?: string;
      rendersRoot?: string;
    },
  ) {
    this.critic = critic;
    this.storePath = options?.storePath ?? path.join(STATE_DIR, "scene-critiques.json");
    this.rendersRoot = options?.rendersRoot ?? path.join(STATE_DIR, "scene-renders");
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.storePath)) {
      this.passes = [];
      return;
    }
    try {
      this.passes = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as SceneCritiquePassRecord[];
    } catch {
      this.passes = [];
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, `${JSON.stringify(this.passes, null, 2)}\n`, "utf8");
  }

  listPasses(): SceneCritiquePassRecord[] {
    this.load();
    return [...this.passes].sort((a, b) => b.passNumber - a.passNumber);
  }

  getLatestPass(): SceneCritiquePassRecord | undefined {
    this.load();
    return this.passes[this.passes.length - 1];
  }

  clearPasses(): number {
    this.load();
    const count = this.passes.length;
    this.passes = [];
    if (fs.existsSync(this.storePath)) {
      fs.rmSync(this.storePath, { force: true });
    }
    fs.rmSync(this.rendersRoot, { recursive: true, force: true });
    return count;
  }

  async runSceneCritiquePass(params: {
    layout: SpatialLayoutGraph;
    blender: BlenderExecutor;
    config: EnvelopeConfig;
    zoneId?: string;
    ceilingHideNames?: string[];
  }): Promise<{ pass: SceneCritiquePassRecord; nextAction: string }> {
    this.load();
    const { layout, blender, config } = params;
    const sameLayoutPasses = this.passes.filter((p) => p.layoutId === layout.id);
    const passNumber = sameLayoutPasses.length + 1;

    const passDir = path.join(this.rendersRoot, layout.id, `pass-${passNumber}`);
    fs.mkdirSync(passDir, { recursive: true });

    // If critiquing a specific zone of a multi-zone map, focus cameras on that zone's eye viewpoint
    let spawnStuds = layout.spawnPoint.positionStuds;
    let lookAtStuds = layout.spawnPoint.lookAtStuds;
    if (params.zoneId && params.zoneId !== layout.spawnPoint.roomId) {
      const zone = layout.rooms.find((r) => r.id === params.zoneId);
      if (zone) {
        const [cx, cy, cz] = zone.centerStuds;
        const [, rd] = zone.sizeStuds;
        spawnStuds = [cx, cy, cz + Math.max(4, rd * 0.35)];
        lookAtStuds = [cx, cy + 4, cz - Math.max(4, rd * 0.25)];
      }
    }

    const script = buildSceneRenderRigScript({
      outputDir: passDir,
      spawnMeters: robloxStudsToBlenderMeters(spawnStuds),
      lookAtMeters: robloxStudsToBlenderMeters(lookAtStuds),
      renderEngine: config.blender.renderEngine,
      resolution: config.blender.renderResolution,
      ceilingHideNames: params.ceilingHideNames,
    });

    const stdout = await blender.executePython(script);
    const output = extractEnvelopeJson<{
      sceneStats: {
        meshObjectCount: number;
        totalTriangles: number;
        boundingBoxStuds: [number, number, number];
      };
      renders: Array<{ angle: SceneRenderArtifact["angle"]; filePath: string }>;
    }>(stdout);

    const renders: SceneRenderArtifact[] = output.renders.map((r) => ({
      angle: r.angle,
      filePath: r.filePath,
      relativeUrl: `/scene-renders/${encodeURIComponent(layout.id)}/pass-${passNumber}/${path.basename(r.filePath)}`,
    }));

    const record = await this.critic.critiqueScene({
      layout,
      passNumber,
      renders,
      sceneStats: output.sceneStats,
      previousPasses: sameLayoutPasses,
      config,
    });

    this.passes.push(record);
    this.persist();

    logger.info("ScenePipeline", `Whole-scene critique pass #${passNumber} finished`, {
      layoutId: layout.id,
      score: record.score,
      verdict: record.verdict,
    });

    const nextAction =
      record.verdict === "approved"
        ? `SCENE APPROVED (score ${record.score}/100)! Proceed to export all environment, hero, and dressing assets to Roblox Studio using their anchorIds.`
        : `SCENE NEEDS REVISION (score ${record.score}/100): Apply the critical/major environment, spacing, scale, and dressing fixes in Blender, then call critique_assembled_scene again.`;

    return { pass: record, nextAction };
  }
}
