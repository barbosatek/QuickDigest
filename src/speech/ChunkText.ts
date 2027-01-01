import { chunkWordByCodePoints } from "../shared/TextUtils";

function splitByWords(text: string, maxLen: number): string[] {
  const words = text.split(" ").filter((w) => w.length > 0);
  const out: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxLen) {
      if (current) {
        out.push(current);
        current = "";
      }
      out.push(...chunkWordByCodePoints(word, maxLen));
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxLen) {
      current = candidate;
    } else {
      out.push(current);
      current = word;
    }
  }

  if (current) out.push(current);
  return out;
}

export function chunkText(text: string, maxLen: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) {
    return [];
  }
  if (maxLen <= 0 || clean.length <= maxLen) {
    return [clean];
  }

  const sentences = clean.split(/(?<=[.!?])\s+/).filter((s) => s.length > 0);
  const chunks: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(...splitByWords(sentence, maxLen));
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxLen) {
      current = candidate;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }

  if (current) {
    chunks.push(current);
  }
  return chunks;
}
