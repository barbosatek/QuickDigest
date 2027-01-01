import DOMPurify from "dompurify";
import { marked } from "marked";
import { UserFacingError } from "../shared/UserFacingError";

const BLOCKED_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META"]);

function sanitizeElementTree(html: string): string {
  if (typeof document === "undefined") {
    return html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, "");
  }
  const container = document.createElement("div");
  container.innerHTML = html;

  const walk = (root: Element) => {
    for (const child of Array.from(root.children)) {
      if (BLOCKED_TAGS.has(child.tagName.toUpperCase())) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim().toLowerCase();
        if (
          name.startsWith("on") ||
          ((name === "href" || name === "src") && value.startsWith("javascript:"))
        ) {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };

  walk(container);
  return container.innerHTML;
}

export function renderSafeMarkdown(markdown: string): string {
  const rawHtml = marked.parse(markdown, { async: false });
  const html = typeof rawHtml === "string" ? rawHtml : "";
  const purified = DOMPurify.isSupported ? DOMPurify.sanitize(html) : html;
  return sanitizeElementTree(purified);
}

export function userFacingMessage(error: unknown): string {
  if (error instanceof UserFacingError) {
    return error.message;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return "Stopped.";
  }
  if (error instanceof Error && error.name === "NotAllowedError") {
    return "Chrome needs a fresh click to start downloading the on-device AI model. Please click again.";
  }
  return "Something went wrong. Please try again.";
}
