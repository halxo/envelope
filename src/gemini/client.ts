import { logger } from "../core/logger.ts";

export interface GeminiTextPart {
  text: string;
}

export interface GeminiInlineImagePart {
  inlineData: {
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    data: string;
  };
}

export type GeminiPart = GeminiTextPart | GeminiInlineImagePart;

export interface GeminiGenerateOptions {
  apiKey: string;
  model: string;
  systemInstruction?: string;
  parts: GeminiPart[];
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "text/plain" | "application/json";
  maxRetries?: number;
}

export interface GeminiGenerateResult {
  text: string;
  model: string;
  usageMetadata?: Record<string, number>;
}

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GeminiClient {
  async generateContent(options: GeminiGenerateOptions): Promise<GeminiGenerateResult> {
    if (!options.apiKey) {
      throw new Error(
        "Gemini API key is not configured. Set GEMINI_API_KEY or configure gemini.apiKey in envelope.config.json (or the Roblox Studio Settings tab).",
      );
    }

    const maxRetries = Math.max(0, options.maxRetries ?? 3);
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(options.model)}:generateContent?key=${encodeURIComponent(options.apiKey)}`;

    const body: Record<string, unknown> = {
      contents: [
        {
          role: "user",
          parts: options.parts,
        },
      ],
      generationConfig: {
        temperature: options.temperature ?? 0.35,
        maxOutputTokens: options.maxOutputTokens ?? 8192,
        ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
      },
    };

    if (options.systemInstruction) {
      body.systemInstruction = {
        parts: [{ text: options.systemInstruction }],
      };
    }

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(90_000),
        });

        if (resp.status === 429 || resp.status === 503 || resp.status === 500) {
          const errText = await resp.text();
          const backoffMs = Math.min(12_000, 1200 * 2 ** attempt);
          logger.warn("GeminiClient", `Retryable HTTP ${resp.status} for ${options.model}`, {
            attempt: attempt + 1,
            backoffMs,
          });
          if (attempt < maxRetries) {
            await sleep(backoffMs);
            continue;
          }
          throw new Error(`Gemini API HTTP ${resp.status} after retries: ${errText.slice(0, 400)}`);
        }

        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(
            `Gemini API error (${resp.status}) on model "${options.model}": ${errText.slice(0, 500)}`,
          );
        }

        const data = (await resp.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
            finishReason?: string;
          }>;
          usageMetadata?: Record<string, number>;
        };

        const parts = data.candidates?.[0]?.content?.parts ?? [];
        const text = parts
          .map((p) => p.text ?? "")
          .join("")
          .trim();

        if (!text) {
          throw new Error(
            `Gemini returned an empty response (finishReason=${data.candidates?.[0]?.finishReason ?? "unknown"}).`,
          );
        }

        return {
          text,
          model: options.model,
          usageMetadata: data.usageMetadata,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries && isNetworkTransient(lastError)) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        break;
      }
    }

    throw lastError ?? new Error("Gemini request failed.");
  }
}

function isNetworkTransient(err: Error): boolean {
  const msg = err.message.toLowerCase();
  return (
    msg.includes("fetch failed") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("timeout")
  );
}

/**
 * Extracts valid JSON even if a model wraps it in markdown fences or leaves trailing commas.
 */
export function parseGeminiJson<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;

  const tryParse = (str: string): T | undefined => {
    try {
      return JSON.parse(str) as T;
    } catch {
      try {
        // Strip common LLM JSON artifacts: trailing commas before } or ]
        const repaired = str.replace(/,\s*([}\]])/g, "$1");
        return JSON.parse(repaired) as T;
      } catch {
        return undefined;
      }
    }
  };

  const direct = tryParse(candidate);
  if (direct !== undefined) return direct;

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end > start) {
    const sliced = tryParse(candidate.slice(start, end + 1));
    if (sliced !== undefined) return sliced;
  }

  throw new Error(`Failed to parse Gemini JSON output: ${trimmed.slice(0, 300)}`);
}
