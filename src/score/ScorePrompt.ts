import { articleText } from "../article/Article";
import { sliceCodePoints } from "../shared/TextUtils";
import {
  SCORE_WEIGHTS,
  caveatForInput,
  verdictForScore,
  type ArticleScore,
  type ScoreCaveat,
  type ScoreInput,
} from "./ScoreTypes";

export const SCORE_SYSTEM_PROMPT = `Evaluate the article's substance versus clickbait framing using ONLY the provided text (not external fact-checking).
Return strict JSON matching the schema in reason-first order: signals, isSatire, isVendorOrProductPromo, evidenceTier, headlineTier, summary, dimensions, overall.
Protect serious journalism, science reporting, and magazine essays from false penalties for vivid headlines or absent benchmarks.
Never rate obvious satire or parody as clickbait; mark isSatire: true instead.
Bands: 75-100 High signal, 50-74 Mixed / Opinion, 25-49 Weak / Fluff, 0-24 Likely clickbait.`;

export const SCORE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "signals",
    "isSatire",
    "isVendorOrProductPromo",
    "evidenceTier",
    "headlineTier",
    "summary",
    "dimensions",
    "overall",
  ],
  properties: {
    signals: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
    isSatire: { type: "boolean" },
    isVendorOrProductPromo: { type: "boolean" },
    evidenceTier: {
      type: "string",
      enum: [
        "strong-primary",
        "moderate-or-secondary",
        "weak-or-unverified",
        "deceptive-or-filler",
      ],
    },
    headlineTier: {
      type: "string",
      enum: ["accurate", "slightly-punchy", "overstated-unproven", "deceptive-clickbait"],
    },
    summary: { type: "string" },
    dimensions: {
      type: "object",
      additionalProperties: false,
      required: ["headlineAlignment", "evidenceSpecificity", "reasoningBalance"],
      properties: {
        headlineAlignment: { type: "integer", minimum: 0, maximum: 100 },
        evidenceSpecificity: { type: "integer", minimum: 0, maximum: 100 },
        reasoningBalance: { type: "integer", minimum: 0, maximum: 100 },
      },
    },
    overall: { type: "integer", minimum: 0, maximum: 100 },
  },
} as const;

export function buildScorePrompt(input: ScoreInput, maxBodyChars?: number): string {
  const rawBody = input.summary.condensed ? input.summary.sourceText : articleText(input.article);
  let body = rawBody;
  if (maxBodyChars !== undefined && body.length > maxBodyChars) {
    body = `${sliceCodePoints(body, 0, maxBodyChars)}\n\n[Truncated for context window]`;
  }

  const notes: string[] = [];
  if (input.article.isPreview) {
    notes.push("Note: Only a members-only preview of this article was available.");
  } else if (input.summary.condensed) {
    notes.push("Note: This text is a section-by-section condensed version of a long article.");
  }

  const lines = [
    `Title: ${input.article.title}`,
    `Author: ${input.article.author?.trim() || "Unknown"}`,
    ...(notes.length ? ["", ...notes] : []),
    "",
    "<article>",
    body,
    "</article>",
    "",
    "Return ONLY valid JSON matching the Article Signal Score schema.",
  ];
  return lines.join("\n");
}

function extractBalancedJsonObject(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  const start = cleaned.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return cleaned.slice(start, i + 1);
      }
    }
  }
  return null;
}

function stripTrailingCommas(jsonText: string): string {
  return jsonText.replace(/,\s*([}\]])/g, "$1");
}

function parseBoundedScore(value: unknown): number | null {
  let num: number;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string" && value.trim().length > 0) {
    num = Number(value.trim());
  } else {
    return null;
  }
  if (!Number.isFinite(num)) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round(num)));
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function parseScoreResponse(raw: string, caveat: ScoreCaveat): ArticleScore | null {
  const jsonSlice = extractBalancedJsonObject(raw);
  if (!jsonSlice) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripTrailingCommas(jsonSlice));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const rawDims = obj.dimensions;
  if (!rawDims || typeof rawDims !== "object" || Array.isArray(rawDims)) {
    return null;
  }
  const dims = rawDims as Record<string, unknown>;
  const headlineAlignment = parseBoundedScore(dims.headlineAlignment ?? dims.headline_alignment);
  const evidenceSpecificity = parseBoundedScore(
    dims.evidenceSpecificity ?? dims.evidence_specificity,
  );
  const reasoningBalance = parseBoundedScore(dims.reasoningBalance ?? dims.reasoning_balance);
  if (headlineAlignment === null || evidenceSpecificity === null || reasoningBalance === null) {
    return null;
  }

  const summary = typeof obj.summary === "string" ? collapseWhitespace(obj.summary) : "";
  if (!summary) return null;

  const rawSignals = Array.isArray(obj.signals) ? obj.signals : [];
  const signals = rawSignals
    .filter((s): s is string => typeof s === "string")
    .map(collapseWhitespace)
    .filter((s) => s.length > 0)
    .slice(0, 4);
  if (signals.length === 0) return null;

  const weightedOverall = Math.round(
    headlineAlignment * SCORE_WEIGHTS.headlineAlignment +
      evidenceSpecificity * SCORE_WEIGHTS.evidenceSpecificity +
      reasoningBalance * SCORE_WEIGHTS.reasoningBalance,
  );
  const explicitOverall = parseBoundedScore(obj.overall);
  const baseOverall =
    explicitOverall === null ? weightedOverall : Math.min(explicitOverall, weightedOverall);

  let floor = 0;
  let ceiling = 100;
  if (obj.isSatire === true) {
    floor = 50;
    ceiling = 62;
  } else if (headlineAlignment <= 24) {
    ceiling = 24;
  } else if (evidenceSpecificity < 50 || (headlineAlignment < 50 && evidenceSpecificity < 70)) {
    ceiling = 49;
  } else if (obj.isVendorOrProductPromo === true) {
    ceiling = evidenceSpecificity >= 80 ? 68 : 45;
  } else if (evidenceSpecificity < 75) {
    ceiling = 72;
  }

  const overall = Math.max(floor, Math.min(baseOverall, ceiling));
  return {
    overall,
    verdict: verdictForScore(overall),
    dimensions: {
      headlineAlignment,
      evidenceSpecificity,
      reasoningBalance,
    },
    summary,
    signals,
    caveat,
  };
}

export function parseScoreForInput(raw: string, input: ScoreInput): ArticleScore | null {
  return parseScoreResponse(raw, caveatForInput(input));
}
