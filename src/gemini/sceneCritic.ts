import fs from "node:fs";
import { resolveGeminiApiKey } from "../core/config.ts";
import type {
  EnvelopeConfig,
  SceneCritiquePassRecord,
  SceneRenderArtifact,
  SceneWeakPoint,
  SpatialLayoutGraph,
} from "../core/types.ts";
import type { VaultManager } from "../vault/vaultManager.ts";
import { GeminiClient, parseGeminiJson, type GeminiPart } from "./client.ts";

interface GeminiSceneCritiqueResponse {
  score: number;
  verdict: "needs_revision" | "approved";
  summary: string;
  weakPoints: SceneWeakPoint[];
}

const SCENE_CRITIC_SYSTEM_PROMPT = `You are Envelope's Senior Roblox Level Designer and Environment Art Director.
Your job is to ruthlessly critique an ENTIRE ASSEMBLED GAME SCENE (not just a single prop!) rendered in Blender from 4 composition angles:
1. \`player_eye\`: Exact first-impression view from the player's SpawnLocation (R15 eye height, 70° FOV).
2. \`hero_three_quarter\`: Wide establishing interior/exterior shot showing the cyan 5.5-stud (1.54m) R15 Avatar Scale Dummy inside the level.
3. \`opposite_corner\`: Reverse angle exposing back walls, rear framing, lighting falloff, and neglected corners.
4. \`top_floorplan\`: Top-down orthographic cutaway verifying spatial flow, doorway clearances, walkways, and prop spacing.

STRICT LEVEL-DESIGN CRITIQUE CRITERIA:
1. **Enclosure & Completeness (25%)**: For indoor/hybrid scenes, are ALL walls, floors, ceilings/rafters, doorways, and windows physically built and cohesive? An empty void or bare floating baseplate is an AUTOMATIC CRITICAL FAILURE!
2. **Player First-Impression Sightline (20%)**: Looking at \`player_eye\`, does the player immediately see the focal objective, feel immersed in a believable place, and have an unobstructed walkway?
3. **Human Scale vs Cyan R15 Dummy (20%)**: Compare EVERY door, ceiling, console, railing, and prop directly against the 5.5-stud cyan R15 avatar silhouette. Call out oversized giant props, cramped low ceilings, or tiny unreadable controls.
4. **Prop Grounding & Anchor Alignment (15%)**: Are props firmly grounded on floors or mounted flush on walls/consoles per their anchors? Catch floating meshes, clipped/overlapping geometry, or misaligned wall mounts.
5. **Atmospheric Dressing & Anti-Dead-Space (10%)**: Are walls/corners/ceilings dressed with light fixtures, pipes, conduits, signage, trim baseboards, or structural ribs — NOT huge empty flat monotone slabs?
6. **Active Visual Style Cohesion (10%)**: Do the room shell, hero props, and dressing props all share the EXACT active Visual Style Vault's material language, bevels, and color harmony (compared against the attached reference images)?

Only issue \`verdict: "approved"\` when score >= 85 AND zero \`critical\` weakPoints remain.

Return ONLY valid JSON matching this exact schema:
{
  "score": 0-100,
  "verdict": "needs_revision" | "approved",
  "summary": "Direct 2-4 sentence level design & atmosphere critique",
  "weakPoints": [
    {
      "severity": "critical" | "major" | "minor",
      "category": "enclosure" | "sightline" | "scale_vs_avatar" | "grounding_and_anchors" | "dressing_density" | "lighting_and_mood" | "style_cohesion",
      "location": "Specific room/wall/view where the flaw appears",
      "problem": "Concrete description of the level-design or visual weak point",
      "exactFix": "Exact Blender modeling/placement/dressing instruction to fix it"
    }
  ]
}`;

export class SceneCritic {
  private readonly client: GeminiClient;
  private readonly vault: VaultManager;

  constructor(vault: VaultManager, client: GeminiClient = new GeminiClient()) {
    this.vault = vault;
    this.client = client;
  }

  async critiqueScene(params: {
    layout: SpatialLayoutGraph;
    passNumber: number;
    renders: SceneRenderArtifact[];
    sceneStats: {
      meshObjectCount: number;
      totalTriangles: number;
      boundingBoxStuds: [number, number, number];
    };
    previousPasses: SceneCritiquePassRecord[];
    config: EnvelopeConfig;
  }): Promise<SceneCritiquePassRecord> {
    const { layout, passNumber, renders, sceneStats, previousPasses, config } = params;
    const apiKey = resolveGeminiApiKey(config);

    const styleRules = this.vault.formatStyleForPrompt(layout.styleId, [
      "overview",
      "materials-palette",
      "roblox-lighting",
      "anti-patterns",
    ]);

    const refImages = await this.vault.referenceCache.loadStyleReferenceImages(
      layout.styleId,
      config.vault.autoCacheReferences,
      3,
    );

    const prevText =
      previousPasses.length > 0
        ? previousPasses
            .map(
              (p) =>
                `### Previous Scene Pass #${p.passNumber} (score=${p.score}, verdict=${p.verdict})\n${p.weakPoints
                  .map((w) => `- [${w.severity}] (${w.location}) ${w.problem} -> Fix: ${w.exactFix}`)
                  .join("\n")}`,
            )
            .join("\n\n")
        : "None — this is Whole-Scene Critique Pass #1.";

    const parts: GeminiPart[] = [
      {
        text: [
          `# WHOLE-SCENE LEVEL CRITIQUE — PASS #${passNumber}`,
          `- **World Name**: ${layout.worldName}`,
          `- **Setting Type**: ${layout.settingType}`,
          `- **Active Style Vault**: ${layout.styleId}`,
          `- **Scene Mesh Stats**: ${JSON.stringify(sceneStats)}`,
          "",
          "## DECLARED SPATIAL LAYOUT GRAPH",
          "```json",
          JSON.stringify(
            {
              rooms: layout.rooms,
              spawnPoint: layout.spawnPoint,
              anchors: layout.anchors,
              validationIssues: layout.validationIssues,
            },
            null,
            2,
          ),
          "```",
          "",
          "## PREVIOUS SCENE CRITIQUE PASSES",
          prevText,
          "",
          styleRules,
        ].join("\n"),
      },
    ];

    if (refImages.length > 0) {
      parts.push({ text: "## ACTIVE VISUAL STYLE REFERENCE IMAGES:" });
      for (const ref of refImages) {
        parts.push({
          text: `STYLE REFERENCE [${ref.entry.id}]: ${ref.entry.title} — ${ref.entry.focus}`,
        });
        parts.push({ inlineData: { mimeType: ref.mimeType, data: ref.base64 } });
      }
    }

    parts.push({ text: "## ASSEMBLED SCENE RENDERS (Note: cyan silhouette = 5.5-stud R15 Roblox player):" });
    for (const render of renders) {
      if (!fs.existsSync(render.filePath)) continue;
      parts.push({ text: `SCENE VIEW: ${render.angle.toUpperCase()}` });
      parts.push({
        inlineData: {
          mimeType: "image/png",
          data: fs.readFileSync(render.filePath).toString("base64"),
        },
      });
    }

    const response = await this.client.generateContent({
      apiKey,
      model: config.gemini.visualCriticModel,
      systemInstruction: SCENE_CRITIC_SYSTEM_PROMPT,
      parts,
      temperature: 0.25,
      maxOutputTokens: 4096,
      responseMimeType: "application/json",
      maxRetries: config.gemini.maxRetries,
    });

    const parsed = parseGeminiJson<GeminiSceneCritiqueResponse>(response.text);
    const weakPoints = Array.isArray(parsed.weakPoints) ? parsed.weakPoints : [];
    const hasCritical = weakPoints.some((w) => w.severity === "critical");

    const finalVerdict: "needs_revision" | "approved" =
      parsed.verdict === "approved" && !hasCritical && Number(parsed.score) >= 85
        ? "approved"
        : "needs_revision";

    return {
      passNumber,
      layoutId: layout.id,
      worldName: layout.worldName,
      styleId: layout.styleId,
      timestamp: new Date().toISOString(),
      modelUsed: response.model,
      score: Math.max(0, Math.min(100, Number(parsed.score) || 0)),
      verdict: finalVerdict,
      summary: parsed.summary || "Whole-scene critique completed.",
      weakPoints,
      renders,
      sceneStats,
      styleReferenceIdsUsed: refImages.map((r) => r.entry.id),
    };
  }
}
