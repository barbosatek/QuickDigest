import DOMPurify from "dompurify";
import { marked } from "marked";
export { userFacingMessage } from "../shared/UserFacingError";

const BLOCKED_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META"]);

function sanitizeElementTree(html: string): string {
  if (typeof DOMParser === "undefined") {
    return html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, "");
  }
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const container = parsed.body;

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
