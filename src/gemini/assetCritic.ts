import fs from "node:fs";
import { resolveGeminiApiKey } from "../core/config.ts";
import type {
  BlenderMeshDiagnostics,
  CritiquePassRecord,
  CritiqueWeakPoint,
  EnvelopeConfig,
  RenderAngleArtifact,
  TrackedAsset,
} from "../core/types.ts";
import type { VaultManager } from "../vault/vaultManager.ts";
import { GeminiClient, parseGeminiJson, type GeminiPart } from "./client.ts";

interface GeminiCritiqueResponse {
  score: number;
  verdict: "needs_revision" | "approved";
  summary: string;
  weakPoints: CritiqueWeakPoint[];
}

const CRITIC_SYSTEM_PROMPT = `You are Envelope's Ruthless 3D Art Director and Technical Mesh Critic for Blender-to-Roblox Studio assets.
Your ONLY job is to find EVERY SINGLE visual, stylistic, proportional, anatomical/structural, material, and topological weak point in Claude's Blender 3D model and give concrete, executable Blender (\`bpy\`) fix instructions!

STRICT CRITIQUE DOCTRINE:
1. NEVER BE POLITE OR GENEROUS. AI-built 3D models routinely suffer from blocky primitive silhouettes, bare back/side walls, flat un-recessed windows/panels, bad proportions relative to a 5.5-stud Roblox R15 avatar, wrong shading/bevels for the active style, floating sub-parts, dull monochrome materials, and mesh hygiene issues. Catch ALL of them.
2. COMPARE DIRECTLY AGAINST THE ATTACHED STYLE REFERENCE IMAGES AND RUBRIC. Call out every way the candidate model falls short of the active visual style's silhouette, bevels, proportions, shading, and color palette.
3. INSPECT ALL 6 VIEWS (\`front\`, \`back\`, \`side_right\`, \`three_quarter\`, \`top\`, \`wireframe\`). Explicitly check whether the back, sides, and top are just as detailed as the front.
4. GIVE EXACT ACTIONABLE FIXES. Never say "make it look better." Say exact geometric edits (e.g., "Inset the 2 front window faces by 0.08m, extrude inward -0.10m, add 0.06m protruding wooden frame sills and horizontal mullions, and overhang the roof eaves by 0.25m on all 4 sides").
5. PASS PROGRESSION & VISUAL REGRESSION GUARD:
   - If this is Pass 1 on a critical asset, you MUST set \`verdict: "needs_revision"\` and identify the highest-impact structural, silhouette, secondary-detail, and material upgrades needed to elevate the model from draft to showcase quality.
   - On Pass 2+, you are given the PREVIOUS PASS'S 3/4 BASELINE RENDER alongside the new renders! Compare them ruthlessly:
     * Verify whether EVERY previous weak point was actually resolved.
     * **HARD REGRESSION CHECK**: If the new pass LOST multi-material color contrast (e.g. wiped distinct dark metal/rubber/paint/accent panels into one flat monochrome color), lost crisp trim/labels/lights, or looks visually WORSE in any respect than the previous pass, you MUST emit a \`severity: "critical"\` weakPoint with \`category: "materials"\` (or relevant category) explaining the regression AND set \`verdict: "needs_revision"\`!
   - Only issue \`verdict: "approved"\` when score >= 85 AND zero \`critical\` weakPoints remain AND zero mesh hygiene failures remain AND no visual regression occurred compared to the previous pass.

Return ONLY valid JSON matching this exact schema:
{
  "score": 0-100,
  "verdict": "needs_revision" | "approved",
  "summary": "Direct 2-4 sentence assessment comparing renders to style references and previous passes",
  "weakPoints": [
    {
      "severity": "critical" | "major" | "minor",
      "category": "silhouette" | "proportions" | "topology" | "style_alignment" | "materials" | "scale_and_pivot" | "details",
      "location": "Exact part/side/view where issue is visible (e.g. 'back wall', 'roof overhang', 'wireframe handle')",
      "problem": "Specific description of the flaw",
      "exactBlenderFix": "Exact concrete Blender modeling/shading/material instruction Claude should execute"
    }
  ]
}`;

export class AssetCritic {
  private readonly client: GeminiClient;
  private readonly vault: VaultManager;

  constructor(vault: VaultManager, client: GeminiClient = new GeminiClient()) {
    this.vault = vault;
    this.client = client;
  }

  async critiquePass(params: {
    asset: TrackedAsset;
    passNumber: number;
    diagnostics: BlenderMeshDiagnostics;
    renders: RenderAngleArtifact[];
    config: EnvelopeConfig;
  }): Promise<CritiquePassRecord> {
    const { asset, passNumber, diagnostics, renders, config } = params;
    const apiKey = resolveGeminiApiKey(config);

    // Load ONLY the active style's critique rubric, modeling rules, palette, and anti-patterns
    const styleRules = this.vault.formatStyleForPrompt(asset.styleId, [
      "overview",
      "blender-modeling",
      "materials-palette",
      "critique-rubric",
      "anti-patterns",
    ]);

    // Load cached online + user drop-in reference images for ONLY the active style
    const refImages = await this.vault.referenceCache.loadStyleReferenceImages(
      asset.styleId,
      config.vault.autoCacheReferences,
      3,
    );

    const parts: GeminiPart[] = [];

    const previousPassesSummary =
      asset.passes.length > 0
        ? asset.passes
            .map(
              (p) =>
                `### Previous Pass #${p.passNumber} (score=${p.score}, verdict=${p.verdict})\n${p.weakPoints
                  .map((w) => `- [${w.severity}] (${w.location}) ${w.problem} -> Requested fix: ${w.exactBlenderFix}`)
                  .join("\n")}`,
            )
            .join("\n\n")
        : "None — this is Pass #1.";

    const targetSizeNote = asset.targetStudSize
      ? `${asset.targetStudSize.join(" × ")} studs (${asset.targetStudSize.map((s) => (s * 0.28).toFixed(2)).join(" × ")} m)`
      : "Not explicitly locked (verify sensible R15 5.5-stud human scale)";

    parts.push({
      text: [
        `# 3D ASSET CRITIQUE — PASS #${passNumber} OF ${asset.maxPassesAllowed} (Min required: ${asset.minPassesRequired})`,
        `- **Asset Name**: ${asset.name}`,
        `- **Asset Tier**: ${asset.tier.toUpperCase()}`,
        `- **Description**: ${asset.description}`,
        `- **Target Dimensions**: ${targetSizeNote}`,
        `- **Blender Objects**: ${asset.blenderObjects.join(", ")}`,
        asset.articulatedSubParts && asset.articulatedSubParts.length > 0
          ? `- **Declared Articulated Moving Sub-Parts (MUST remain visibly separate & mechanically hinged)**: ${JSON.stringify(asset.articulatedSubParts)}`
          : "",
        asset.pbrBake
          ? `- **PBR Baked Textures**: YES (${asset.pbrBake.resolution}px baked albedo/roughness/metallic/normal)`
          : `- **PBR Baked Textures**: ${diagnostics.hasBakedImageTextures ? "Yes (image textures present)" : "Not yet baked — if style is medium-realism or realistic-pbr, verify surface breakup/material contrast and recommend blender_apply_pbr_preset + blender_bake_pbr_textures if surfaces look flat/plastic"}`,
        "",
        "## BLENDER MESH HYGIENE & DIAGNOSTICS",
        "```json",
        JSON.stringify(diagnostics, null, 2),
        "```",
        "",
        "## PREVIOUS CRITIQUE PASSES (Verify every previous fix!)",
        previousPassesSummary,
        "",
        styleRules,
      ].join("\n"),
    });

    // Attach active Visual Style Reference Images
    if (refImages.length > 0) {
      parts.push({
        text: "## ACTIVE VISUAL STYLE REFERENCE IMAGES (Target look to match):",
      });
      for (const ref of refImages) {
        parts.push({
          text: `STYLE REFERENCE [${ref.entry.id}]: ${ref.entry.title} — Focus: ${ref.entry.focus}. ${ref.entry.caption}`,
        });
        parts.push({
          inlineData: {
            mimeType: ref.mimeType,
            data: ref.base64,
          },
        });
      }
    }

    // Attach previous pass's 3/4 baseline render for direct visual regression detection!
    const prevPass = asset.passes[asset.passes.length - 1];
    const prevThreeQuarter = prevPass?.renders.find((r) => r.angle === "three_quarter");
    if (prevPass && prevThreeQuarter && fs.existsSync(prevThreeQuarter.filePath)) {
      parts.push({
        text: `## PREVIOUS PASS #${prevPass.passNumber} BASELINE (3/4 VIEW — REJECT AS CRITICAL REGRESSION IF NEW PASS LOST MATERIAL CONTRAST, COLORS, OR DETAILS COMPARED TO THIS!):`,
      });
      parts.push({
        inlineData: {
          mimeType: "image/png",
          data: fs.readFileSync(prevThreeQuarter.filePath).toString("base64"),
        },
      });
    }

    // Attach multi-angle Blender candidate renders
    parts.push({
      text: "## CANDIDATE BLENDER RENDERS TO CRITIQUE (Inspect ALL angles strictly and compare against previous baseline):",
    });
    for (const render of renders) {
      if (!fs.existsSync(render.filePath)) continue;
      const b64 = fs.readFileSync(render.filePath).toString("base64");
      parts.push({
        text: `CANDIDATE VIEW: ${render.angle.toUpperCase()}`,
      });
      parts.push({
        inlineData: {
          mimeType: "image/png",
          data: b64,
        },
      });
    }

    const response = await this.client.generateContent({
      apiKey,
      model: config.gemini.visualCriticModel,
      systemInstruction: CRITIC_SYSTEM_PROMPT,
      parts,
      temperature: 0.25,
      maxOutputTokens: 4096,
      responseMimeType: "application/json",
      maxRetries: config.gemini.maxRetries,
    });

    const parsed = parseGeminiJson<GeminiCritiqueResponse>(response.text);
    const weakPoints = Array.isArray(parsed.weakPoints) ? parsed.weakPoints : [];

    // Hard server-side enforcement: cannot approve before minPassesRequired on critical assets!
    const hasCriticalFlaws = weakPoints.some((w) => w.severity === "critical");
    const hasHygieneFailures =
      diagnostics.nonManifoldEdges > 0 ||
      diagnostics.invertedNormalFaces > 0 ||
      !diagnostics.hasUvMap ||
      diagnostics.triangleCount > 10_000;

    let finalVerdict: "needs_revision" | "approved" = parsed.verdict === "approved" ? "approved" : "needs_revision";
    if (passNumber < asset.minPassesRequired) {
      finalVerdict = "needs_revision";
    } else if (hasCriticalFlaws || hasHygieneFailures) {
      finalVerdict = "needs_revision";
    }

    return {
      passNumber,
      timestamp: new Date().toISOString(),
      modelUsed: response.model,
      score: Math.max(0, Math.min(100, Number(parsed.score) || 0)),
      verdict: finalVerdict,
      summary: parsed.summary || "Critique completed.",
      weakPoints,
      meshDiagnostics: diagnostics,
      renders,
      styleReferenceIdsUsed: refImages.map((r) => r.entry.id),
    };
  }
}
