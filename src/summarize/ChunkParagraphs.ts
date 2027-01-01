import { chunkWordByCodePoints } from "../shared/TextUtils";

function splitOversizedParagraph(paragraph: string, maxChars: number): string[] {
  const words = paragraph.split(/\s+/).filter((w) => w.length > 0);
  const chunks: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(...chunkWordByCodePoints(word, maxChars));
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      chunks.push(current);
      current = word;
    }
  }

  if (current) {
    chunks.push(current);
  }
  return chunks;
}

export function chunkParagraphs(paragraphs: readonly string[], maxChars: number): string[] {
  if (paragraphs.length === 0 || maxChars <= 0) {
    return [];
  }

  const chunks: string[] = [];
  let current = "";

  for (const raw of paragraphs) {
    const paragraph = raw.trim();
    if (!paragraph) continue;

    if (paragraph.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(...splitOversizedParagraph(paragraph, maxChars));
      continue;
    }

    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      chunks.push(current);
      current = paragraph;
    }
  }

  if (current) {
    chunks.push(current);
  }
  return chunks;
}
