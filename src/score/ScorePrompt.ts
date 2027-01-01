import { articleText } from "../article/Article";
import { sliceCodePoints } from "../shared/TextUtils";
import {
  SCORE_WEIGHTS,
  caveatForInput,
  verdictForScore,
  type ArticleScore,
  type ScoreCaveat,
  type ScoreInput,
  type TitleVerdict,
} from "./ScoreTypes";

export const KNOWN_SATIRE_DOMAINS: readonly string[] = [
  "theonion.com",
  "hard-drive.net",
  "babylonbee.com",
  "clickhole.com",
  "reductress.com",
  "mcsweeneys.net",
  "thebeaverton.com",
  "newsthump.com",
  "waterfordwhispersnews.com",
];

export function isKnownSatireUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return KNOWN_SATIRE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export const SCORE_SYSTEM_PROMPT = `Evaluate an article's substance and explicitly verify whether its headline matches what the body actually says. Use ONLY the provided text (not external fact-checking).
Return ONLY a single valid JSON object (no markdown fences, no commentary, no <think> tags) with these exact keys:
{
  "signals": ["concrete observation 1 from body", "concrete observation 2 from body"],
  "isSatire": false,
  "isVendorOrProductPromo": false,
  "titleVerdict": "accurate" | "punchy-but-fair" | "exaggerated" | "clickbait" | "satire",
  "titleCheck": "One crisp sentence explaining WHY the headline earned its headlineAlignment score — stating what the title promises vs. what the body actually proves or omits.",
  "evidenceTier": "strong-primary" | "moderate-or-secondary" | "weak-or-unverified" | "deceptive-or-filler",
  "headlineTier": "accurate" | "slightly-punchy" | "overstated-unproven" | "deceptive-clickbait",
  "summary": "1-2 sentence overall assessment of substance vs framing.",
  "dimensions": {
    "headlineAlignment": 0-100,
    "evidenceSpecificity": 0-100,
    "reasoningBalance": 0-100
  },
  "overall": 0-100
}
Strict Calibration Rules:
1. SATIRE FIRST: Check URL and body for parody/satire before anything else. Satire publications (The Onion, Hard Drive, Babylon Bee, McSweeney's) or deadpan absurd premises with mocking fake quotes MUST set isSatire: true, isVendorOrProductPromo: false, titleVerdict: "satire", and overall 50-62. Never mark satire as clickbait.
2. TITLE VERDICT CONSISTENCY: If the body delivers on a dramatic or playful headline, use titleVerdict: "punchy-but-fair" (not "clickbait"). Use "exaggerated" if the title overstates the body. Use "clickbait" ONLY when the title makes a false promise, withholds the point, or baits-and-switches.
3. VENDOR PROMOS (NO FALSE POSITIVES): Set isVendorOrProductPromo: true ONLY when the author/company is promoting its OWN commercial product, paid SaaS, affiliate links, or signup/pricing CTA. Neutral third-party news, open-source deployment guides, or tutorials that simply mention tools or models (e.g., llama.cpp, Qwen, Docker) MUST set isVendorOrProductPromo: false.
4. EVIDENCE CALIBRATION: 80-95 primary benchmarks/data/code specifics; 55-74 practical advice/personal essays/vendor launches without independent benchmarks; 25-49 generic listicles/self-promo pitches; 0-24 pure filler or bait-and-switch.
5. Bands: 75-100 High signal, 50-74 Mixed / Opinion / Satire, 25-49 Weak / Fluff, 0-24 Likely clickbait.`;

export const SCORE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "signals",
    "isSatire",
    "isVendorOrProductPromo",
    "titleVerdict",
    "titleCheck",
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
    titleVerdict: {
      type: "string",
      enum: ["accurate", "punchy-but-fair", "exaggerated", "clickbait", "satire"],
    },
    titleCheck: { type: "string" },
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
    ...(input.url ? [`URL: ${input.url}`] : []),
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

function stripThinkingBlocks(raw: string): string {
  return raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning\b[^>]*>[\s\S]*?<\/reasoning>/gi, "")
    .trim();
}

function extractTopLevelJsonObjects(text: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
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
      if (depth === 0) {
        start = i;
      }
      depth++;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          results.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return results;
}

function extractJsonCandidates(raw: string): string[] {
  const cleaned = stripThinkingBlocks(raw);
  const candidates: string[] = [];
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(cleaned)) !== null) {
    candidates.push(...extractTopLevelJsonObjects(match[1]).reverse());
  }
  candidates.push(...extractTopLevelJsonObjects(cleaned).reverse());
  return candidates;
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

const VALID_TITLE_VERDICTS = new Set<TitleVerdict>([
  "accurate",
  "punchy-but-fair",
  "exaggerated",
  "clickbait",
  "satire",
]);

function normalizeTitleVerdict(
  raw: unknown,
  isSatire: boolean,
  isClickbaitHeadline: boolean,
  headlineTier: unknown,
  headlineAlignment: number,
): TitleVerdict {
  if (isSatire) return "satire";
  if (isClickbaitHeadline) return "clickbait";
  if (typeof raw === "string" && VALID_TITLE_VERDICTS.has(raw as TitleVerdict)) {
    return raw as TitleVerdict;
  }
  if (headlineTier === "overstated-unproven" || headlineAlignment < 50) {
    return "exaggerated";
  }
  if (headlineTier === "slightly-punchy" || headlineAlignment < 75) {
    return "punchy-but-fair";
  }
  return "accurate";
}

function parseScoreObject(
  parsed: unknown,
  caveat: ScoreCaveat,
  url?: string,
): ArticleScore | null {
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

  const isSatire = obj.isSatire === true || obj.titleVerdict === "satire" || isKnownSatireUrl(url);
  const isClickbaitHeadline =
    !isSatire &&
    (headlineAlignment <= 24 ||
      obj.titleVerdict === "clickbait" ||
      obj.headlineTier === "deceptive-clickbait");

  let floor = 0;
  let ceiling = 100;
  let appliedCapLabel: string | null = null;
  if (isSatire) {
    floor = 50;
    ceiling = 62;
    appliedCapLabel = "Satire/parody protection (50–62 band)";
  } else if (isClickbaitHeadline) {
    ceiling = 24;
    appliedCapLabel = "Clickbait or deceptive headline (max 24)";
  } else if (evidenceSpecificity < 50 || (headlineAlignment < 50 && evidenceSpecificity < 70)) {
    ceiling = 49;
    appliedCapLabel =
      evidenceSpecificity < 50
        ? "Weak or unverified evidence (<50/100, max 49)"
        : "Weak headline alignment and moderate evidence (max 49)";
  } else if (obj.isVendorOrProductPromo === true) {
    ceiling = evidenceSpecificity >= 80 ? 68 : 45;
    appliedCapLabel =
      evidenceSpecificity >= 80
        ? "Vendor or product promotion with technical detail (max 68)"
        : "Vendor or product promotion without strong primary evidence (max 45)";
  } else if (evidenceSpecificity < 75) {
    ceiling = 72;
    appliedCapLabel = "Evidence specificity below 75/100 (max 72)";
  }

  const overall = Math.max(floor, Math.min(baseOverall, ceiling));
  let capReason: string | null = null;
  if (appliedCapLabel && (overall < baseOverall || overall > baseOverall)) {
    capReason = `Adjusted from ${weightedOverall}/100 to ${overall}/100: ${appliedCapLabel}.`;
  } else if (explicitOverall !== null && explicitOverall < weightedOverall) {
    capReason = `Overall ${overall}/100 reflects model judgment below the ${weightedOverall}/100 weighted bar average.`;
  }
  const titleVerdict = normalizeTitleVerdict(
    obj.titleVerdict,
    isSatire,
    isClickbaitHeadline,
    obj.headlineTier,
    headlineAlignment,
  );
  const rawTitleCheck =
    typeof obj.titleCheck === "string" ? collapseWhitespace(obj.titleCheck) : "";
  const titleCheck = rawTitleCheck
    ? isSatire && !/satir|parod|joke|humor/i.test(rawTitleCheck)
      ? `Satire/parody article: ${rawTitleCheck}`
      : rawTitleCheck
    : summary;

  return {
    overall,
    weightedOverall,
    verdict: verdictForScore(overall),
    titleVerdict,
    titleCheck,
    capReason,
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

export function parseScoreResponse(
  raw: string,
  caveat: ScoreCaveat,
  url?: string,
): ArticleScore | null {
  for (const jsonSlice of extractJsonCandidates(raw)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripTrailingCommas(jsonSlice));
    } catch {
      continue;
    }
    const score = parseScoreObject(parsed, caveat, url);
    if (score) {
      return score;
    }
  }
  return null;
}

export function parseScoreForInput(raw: string, input: ScoreInput): ArticleScore | null {
  return parseScoreResponse(raw, caveatForInput(input), input.url);
}
