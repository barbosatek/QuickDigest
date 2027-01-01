export type FrontmatterScalar = string | number | boolean;
export type FrontmatterValue =
  | FrontmatterScalar
  | Record<string, FrontmatterScalar>
  | FrontmatterScalar[];

export interface ParsedFrontmatter {
  data: Record<string, FrontmatterValue>;
  body: string;
}

function unquoteDouble(raw: string, source: string): string {
  let out = "";
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch === "\\") {
      const next = raw[i + 1];
      if (next === undefined) {
        throw new Error(`Unterminated escape in ${source}`);
      }
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === '"' || next === "\\") out += next;
      else out += next;
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

function parseScalar(raw: string, source: string): FrontmatterScalar {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"')) {
    if (trimmed.length < 2 || !trimmed.endsWith('"')) {
      throw new Error(`Unterminated double-quoted string in ${source}: ${trimmed}`);
    }
    return unquoteDouble(trimmed, source);
  }
  if (trimmed.startsWith("'")) {
    if (trimmed.length < 2 || !trimmed.endsWith("'")) {
      throw new Error(`Unterminated single-quoted string in ${source}: ${trimmed}`);
    }
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function splitTopLevel(content: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (quote) {
      current += ch;
      if (quote === '"' && ch === "\\" && i + 1 < content.length) {
        current += content[++i];
      } else if (ch === quote) {
        if (quote === "'" && content[i + 1] === "'") {
          current += content[++i];
        } else {
          quote = null;
        }
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (quote) {
    throw new Error(`Unterminated quoted string in inline collection: ${content}`);
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

function parseValue(raw: string, source: string): FrontmatterValue {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const inner = trimmed.slice(1, -1).trim();
    const obj: Record<string, FrontmatterScalar> = {};
    if (!inner) return obj;
    for (const entry of splitTopLevel(inner)) {
      const colonIdx = entry.indexOf(":");
      if (colonIdx <= 0) {
        throw new Error(`Invalid inline object entry in ${source}: ${entry}`);
      }
      const key = entry.slice(0, colonIdx).trim();
      const val = entry.slice(colonIdx + 1).trim();
      obj[key] = parseScalar(val, source);
    }
    return obj;
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner).map((item) => parseScalar(item, source));
  }
  return parseScalar(trimmed, source);
}

export function parseFrontmatter(raw: string, source: string): ParsedFrontmatter {
  const normalized = raw.replace(/\r\n?/g, "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { data: {}, body: normalized.trim() };
  }

  const lines = normalized.split("\n");
  let endIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      endIndex = i;
      break;
    }
  }
  if (endIndex === -1) {
    throw new Error(`Unterminated frontmatter block in ${source}`);
  }

  const data: Record<string, FrontmatterValue> = {};
  let activeListKey: string | null = null;

  for (let i = 1; i < endIndex; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    if (trimmed.startsWith("- ")) {
      if (!activeListKey) {
        throw new Error(`Orphan list item in ${source} at line ${i + 1}`);
      }
      const existing = data[activeListKey];
      if (Array.isArray(existing)) {
        existing.push(parseScalar(trimmed.slice(2), source));
      }
      continue;
    }

    activeListKey = null;
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) {
      throw new Error(`Invalid frontmatter line in ${source} at line ${i + 1}: ${line}`);
    }
    const key = line.slice(0, colonIdx).trim();
    const rest = line.slice(colonIdx + 1).trim();
    if (!rest) {
      data[key] = [];
      activeListKey = key;
    } else {
      data[key] = parseValue(rest, source);
    }
  }

  const body = lines
    .slice(endIndex + 1)
    .join("\n")
    .trim();
  return { data, body };
}
