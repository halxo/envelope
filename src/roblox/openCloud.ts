import fs from "node:fs";
import path from "node:path";
import { resolveOpenCloudApiKey, resolveStagingDir } from "../core/config.ts";
import { logger } from "../core/logger.ts";
import type { EnvelopeConfig } from "../core/types.ts";

export interface RobloxImportResult {
  mode: "open_cloud" | "local_staging";
  localFilePath: string;
  robloxAssetId?: string;
  operationId?: string;
  message: string;
}

const OPEN_CLOUD_ASSETS_URL = "https://apis.roblox.com/assets/v1/assets";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RobloxAssetImporter {
  async importExportedMesh(params: {
    assetName: string;
    description: string;
    exportedFilePath: string;
    config: EnvelopeConfig;
  }): Promise<RobloxImportResult> {
    const { assetName, description, exportedFilePath, config } = params;
    const stagingDir = resolveStagingDir(config);
    fs.mkdirSync(stagingDir, { recursive: true });

    const ext = path.extname(exportedFilePath).toLowerCase() || ".glb";
    const safeName = assetName.replace(/[^a-zA-Z0-9_-]/g, "_");
    const stagedPath = path.join(stagingDir, `${safeName}${ext}`);
    if (path.resolve(exportedFilePath) !== path.resolve(stagedPath)) {
      fs.copyFileSync(exportedFilePath, stagedPath);
    }

    const apiKey = resolveOpenCloudApiKey(config);
    const creatorId = config.roblox.creatorId.trim();

    if (!apiKey || !creatorId) {
      return {
        mode: "local_staging",
        localFilePath: stagedPath,
        message:
          `Exported to local staging (${stagedPath}). Configure Roblox Open Cloud API Key + Creator ID in Envelope Settings for automatic cloud upload, or import this file via Roblox Studio's 3D Importer.`,
      };
    }

    try {
      const uploaded = await this.uploadViaOpenCloud({
        apiKey,
        creatorType: config.roblox.creatorType,
        creatorId,
        displayName: assetName.slice(0, 50),
        description: description.slice(0, 250),
        filePath: stagedPath,
      });

      return {
        mode: "open_cloud",
        localFilePath: stagedPath,
        robloxAssetId: uploaded.assetId,
        operationId: uploaded.operationId,
        message: `Uploaded to Roblox Open Cloud as rbxassetid://${uploaded.assetId}`,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      logger.warn("RobloxAssetImporter", `Open Cloud upload failed, falling back to local staging: ${reason}`);
      return {
        mode: "local_staging",
        localFilePath: stagedPath,
        message: `Open Cloud upload failed (${reason}). File preserved in local staging at ${stagedPath} for Studio 3D Import.`,
      };
    }
  }

  private async uploadViaOpenCloud(params: {
    apiKey: string;
    creatorType: "user" | "group";
    creatorId: string;
    displayName: string;
    description: string;
    filePath: string;
  }): Promise<{ assetId: string; operationId: string }> {
    const fileBuf = fs.readFileSync(params.filePath);
    const ext = path.extname(params.filePath).toLowerCase();
    const contentType = ext === ".fbx" ? "model/fbx" : "model/gltf-binary";

    const creator =
      params.creatorType === "group"
        ? { groupId: params.creatorId }
        : { userId: params.creatorId };

    const metadata = {
      assetType: "Model",
      displayName: params.displayName,
      description: params.description || "Created via Envelope Blender-to-Roblox pipeline",
      creationContext: { creator },
    };

    const form = new FormData();
    form.append("request", JSON.stringify(metadata));
    form.append(
      "fileContent",
      new Blob([fileBuf], { type: contentType }),
      path.basename(params.filePath),
    );

    const createResp = await fetch(OPEN_CLOUD_ASSETS_URL, {
      method: "POST",
      headers: {
        "x-api-key": params.apiKey,
      },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });

    if (!createResp.ok) {
      const body = await createResp.text();
      throw new Error(`Open Cloud HTTP ${createResp.status}: ${body.slice(0, 300)}`);
    }

    const op = (await createResp.json()) as {
      path?: string;
      operationId?: string;
      done?: boolean;
      response?: { assetId?: string };
    };

    if (op.done && op.response?.assetId) {
      return { assetId: op.response.assetId, operationId: op.operationId ?? "" };
    }

    const opPath = op.path || (op.operationId ? `operations/${op.operationId}` : "");
    if (!opPath) {
      throw new Error("Open Cloud did not return an operation path to poll.");
    }

    const pollUrl = opPath.startsWith("http")
      ? opPath
      : `https://apis.roblox.com/assets/v1/${opPath.replace(/^\/+/, "")}`;

    // Poll up to 45 seconds for asset ingestion
    for (let i = 0; i < 15; i += 1) {
      await sleep(3000);
      const pollResp = await fetch(pollUrl, {
        headers: { "x-api-key": params.apiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (!pollResp.ok) continue;
      const status = (await pollResp.json()) as {
        done?: boolean;
        error?: { message?: string };
        response?: { assetId?: string };
      };
      if (status.done) {
        if (status.error) {
          throw new Error(status.error.message ?? "Open Cloud asset operation failed");
        }
        if (status.response?.assetId) {
          return { assetId: status.response.assetId, operationId: op.operationId ?? opPath };
        }
        throw new Error("Open Cloud completed without returning an assetId.");
      }
    }

    throw new Error("Timed out waiting for Roblox Open Cloud asset ingestion.");
  }
}
