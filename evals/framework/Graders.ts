import { streamChatCompletion } from "../../src/custom-endpoint/OpenAiClient";
import { countWords } from "../../src/score/ScoreTypes";
import type { EndpointSettings } from "../../src/settings/Settings";
import type { EvalGrader, SyncEvalGrader } from "./EvalTypes";

const DEFAULT_KNOWN_PLACEHOLDERS = [
  "style",
  "length",
  "title",
  "author",
  "article",
  "summary",
  "video",
  "instructions",
  "language",
  "rating",
  "score",
] as const;

const STE_CONTRACTIONS = /\b\w+(?:'t|'re|'ve|'ll|'d|'m|n't)\b/i;
const STE_IDIOMS = [
  /\bboil the ocean\b/i,
  /\blow-hanging fruit\b/i,
  /\bmove the needle\b/i,
  /\bsilver bullet\b/i,
  /\bdeep dive\b/i,
  /\bgame[- ]changer\b/i,
  /\bdouble down\b/i,
  /\bcut corners\b/i,
  /\bunder the hood\b/i,
  /\bat the end of the day\b/i,
  /\bthink outside the box\b/i,
  /\bparadigm shift\b/i,
  /\bbite the bullet\b/i,
  /\bhit the ground running\b/i,
  /\bon the same page\b/i,
  /\brule of thumb\b/i,
];
const STE_ING_ALLOWLIST = new Set([
  "nothing",
  "something",
  "everything",
  "anything",
  "thing",
  "things",
  "string",
  "strings",
  "morning",
  "evening",
  "building",
  "engineering",
  "warning",
  "setting",
  "settings",
  "during",
  "bring",
  "using",
]);

export function noUnexpandedPlaceholdersGrader(
  knownPlaceholders: readonly string[] = DEFAULT_KNOWN_PLACEHOLDERS,
): SyncEvalGrader {
  const tokenSet = new Set(knownPlaceholders);
  return {
    name: "no-unexpanded-placeholders",
    grade(output) {
      const leaked: string[] = [];
      for (const match of output.matchAll(/\{(\w+)\}/g)) {
        if (tokenSet.has(match[1])) {
          leaked.push(match[0]);
        }
      }
      return {
        name: "no-unexpanded-placeholders",
        pass: leaked.length === 0,
        score: leaked.length === 0 ? 100 : 0,
        reason: leaked.length ? `Leaked placeholders: ${leaked.join(", ")}` : undefined,
      };
    },
  };
}

export function nonEmptyGrader(): SyncEvalGrader {
  return {
    name: "non-empty",
    grade(output) {
      const pass = output.trim().length > 0;
      return {
        name: "non-empty",
        pass,
        score: pass ? 100 : 0,
        reason: pass ? undefined : "Output is empty.",
      };
    },
  };
}

export function wordCountGrader(bounds: { min?: number; max?: number }): SyncEvalGrader {
  return {
    name: "word-count",
    grade(output) {
      const words = countWords(output);
      const tooFew = bounds.min !== undefined && words < bounds.min;
      const tooMany = bounds.max !== undefined && words > bounds.max;
      const pass = !tooFew && !tooMany;
      return {
        name: "word-count",
        pass,
        score: pass ? 100 : 0,
        reason: pass
          ? undefined
          : `Word count ${words} outside [${bounds.min ?? 0}, ${bounds.max ?? "∞"}].`,
      };
    },
  };
}

export function markdownStyleGrader(
  mode: "bullets" | "prose",
  exactBullets?: number,
): SyncEvalGrader {
  return {
    name: `markdown-style:${mode}`,
    grade(output) {
      const lines = output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const bulletLines = lines.filter((line) => /^[-*+]\s+/.test(line));
      if (mode === "bullets") {
        const pass =
          bulletLines.length > 0 &&
          (exactBullets === undefined || bulletLines.length === exactBullets);
        return {
          name: `markdown-style:${mode}`,
          pass,
          score: pass ? 100 : 0,
          reason: pass
            ? undefined
            : `Expected ${exactBullets ?? "at least 1"} bullets, found ${bulletLines.length}.`,
        };
      }
      const pass = bulletLines.length === 0 && lines.length > 0;
      return {
        name: `markdown-style:${mode}`,
        pass,
        score: pass ? 100 : 0,
        reason: pass ? undefined : "Found bullet points in prose output.",
      };
    },
  };
}

function tokenizeWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 0),
  );
}

export function notCopyingTitleGrader(): SyncEvalGrader {
  return {
    name: "not-copying-title",
    grade(output, evalCase) {
      const title = typeof evalCase.input.title === "string" ? evalCase.input.title : "";
      if (!title.trim()) {
        return { name: "not-copying-title", pass: true, score: 100 };
      }
      const normOut = output.trim().toLowerCase();
      const normTitle = title.trim().toLowerCase();
      if (normOut === normTitle) {
        return { name: "not-copying-title", pass: false, score: 0, reason: "Exact title copy." };
      }
      const a = tokenizeWords(normOut);
      const b = tokenizeWords(normTitle);
      let intersection = 0;
      for (const word of a) {
        if (b.has(word)) intersection++;
      }
      const union = new Set([...a, ...b]).size;
      const jaccard = union === 0 ? 0 : intersection / union;
      const pass = jaccard < 0.75;
      return {
        name: "not-copying-title",
        pass,
        score: pass ? 100 : 0,
        reason: pass ? undefined : `Jaccard similarity ${jaccard.toFixed(2)} >= 0.75.`,
      };
    },
  };
}

export function steComplianceGrader(maxSentenceWords = 28): SyncEvalGrader {
  return {
    name: "ste-compliance",
    grade(output) {
      const stripped = output.replace(/`[^`]*`/g, "");
      const reasons: string[] = [];
      if (STE_CONTRACTIONS.test(stripped)) {
        reasons.push("Contains contraction.");
      }
      for (const pattern of STE_IDIOMS) {
        if (pattern.test(stripped)) {
          reasons.push(`Contains idiom matching ${pattern.source}.`);
          break;
        }
      }
      const sentences = stripped
        .split(/[.!?]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const sentence of sentences) {
        if (countWords(sentence) > maxSentenceWords) {
          reasons.push(`Sentence exceeds ${maxSentenceWords} words.`);
          break;
        }
      }
      const ingWords =
        stripped
          .toLowerCase()
          .match(/\b[a-z]{4,}ing\b/g)
          ?.filter((w) => !STE_ING_ALLOWLIST.has(w)) ?? [];
      if (ingWords.length > 2) {
        reasons.push(`Too many -ing forms (${ingWords.length}).`);
      }
      const pass = reasons.length === 0;
      return {
        name: "ste-compliance",
        pass,
        score: pass ? 100 : 0,
        reason: reasons.join(" ") || undefined,
      };
    },
  };
}

export function mustMentionGrader(groups: readonly (readonly string[])[]): SyncEvalGrader {
  return {
    name: "must-mention",
    grade(output) {
      const lower = output.toLowerCase();
      const missing: string[] = [];
      for (const group of groups) {
        const matched = group.some((term) => lower.includes(term.toLowerCase()));
        if (!matched) {
          missing.push(group.join(" | "));
        }
      }
      return {
        name: "must-mention",
        pass: missing.length === 0,
        score: missing.length === 0 ? 100 : 0,
        reason: missing.length ? `Missing required terms: ${missing.join("; ")}` : undefined,
      };
    },
  };
}

export function mustNotContainGrader(terms: readonly string[]): SyncEvalGrader {
  return {
    name: "must-not-contain",
    grade(output) {
      const lower = output.toLowerCase();
      const found = terms.filter((term) => lower.includes(term.toLowerCase()));
      return {
        name: "must-not-contain",
        pass: found.length === 0,
        score: found.length === 0 ? 100 : 0,
        reason: found.length ? `Forbidden terms found: ${found.join(", ")}` : undefined,
      };
    },
  };
}

export interface ParsedJudgeResult {
  findings: string[];
  scores: Record<string, number>;
  overall: number;
}

export function parseJudgeJson(raw: string): ParsedJudgeResult | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const findings = Array.isArray(obj.findings)
    ? obj.findings.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    : [];
  const rawScores = obj.scores;
  if (!rawScores || typeof rawScores !== "object" || Array.isArray(rawScores)) {
    return null;
  }
  const scores: Record<string, number> = {};
  const numericValues: number[] = [];
  for (const [k, v] of Object.entries(rawScores as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      const clamped = Math.max(0, Math.min(100, Math.round(v)));
      scores[k] = clamped;
      numericValues.push(clamped);
    }
  }
  if (numericValues.length === 0) {
    return null;
  }
  const avg = Math.round(numericValues.reduce((a, b) => a + b, 0) / numericValues.length);
  const explicit =
    typeof obj.overall === "number" && Number.isFinite(obj.overall)
      ? Math.max(0, Math.min(100, Math.round(obj.overall)))
      : avg;
  return {
    findings,
    scores,
    overall: Math.min(explicit, avg),
  };
}

export function createOpenAiJudge(
  endpoint: EndpointSettings,
  fetchImpl?: typeof fetch,
): (prompt: string) => Promise<string> {
  return async (prompt) =>
    streamChatCompletion({
      endpoint,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.1,
      stream: false,
      onText: () => {
        // Non-streaming judge response.
      },
      signal: new AbortController().signal,
      fetchImpl,
    });
}

export function llmJudgeGrader(options: {
  rubric: string;
  minScore?: number;
  minCriterionScore?: number;
  judge?: (prompt: string) => Promise<string>;
}): EvalGrader {
  const minScore = options.minScore ?? 75;
  const minCriterionScore = options.minCriterionScore ?? 65;
  return {
    name: "judge:overall",
    async grade(output) {
      if (!options.judge) {
        return {
          name: "judge:overall",
          pass: true,
          skipped: true,
          reason: "No judge endpoint configured (local/live LLM eval deferred).",
        };
      }
      const raw = await options.judge(`${options.rubric}\n\nOutput:\n${output}`);
      const parsed = parseJudgeJson(raw);
      if (!parsed) {
        return { name: "judge:overall", pass: false, score: 0, reason: "Invalid judge JSON." };
      }
      const criterionPass = Object.values(parsed.scores).every((s) => s >= minCriterionScore);
      const pass = parsed.overall >= minScore && criterionPass;
      return {
        name: "judge:overall",
        pass,
        score: parsed.overall,
        reason: parsed.findings.join("; ") || undefined,
      };
    },
  };
}
