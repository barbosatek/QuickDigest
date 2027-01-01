import type { Article } from "./Article";

/**
 * Self-contained DOM extractor serialized via `chrome.scripting.executeScript({ func })`.
 * Must never reference outer runtime imports or closures (ADR-0008).
 */
export function extractArticle(): Article | null {
  const ROOT_SELECTORS = [
    "article",
    "main",
    '[role="main"]',
    '[itemprop="articleBody"]',
    ".post-content",
    ".entry-content",
    ".article-body",
    ".article-content",
    ".post",
    ".content",
  ];
  const MEDIUM_BLOCK_SELECTOR = "[data-selectable-paragraph]";
  const GENERIC_BLOCK_SELECTOR = "h1, h2, h3, h4, p, li, blockquote, pre";
  const CHROME_SELECTOR =
    'nav, aside, footer, form, button, [role="navigation"], [role="complementary"], [role="contentinfo"], [role="banner"], [role="search"]';
  const PREVIEW_PHRASES = [
    "the author made this story available to medium members only",
    "create an account to read the full story",
    "become a medium member to",
    "to continue reading this story",
  ];

  function normalize(value: string | null | undefined): string {
    return (value ?? "").replace(/\s+/g, " ").trim();
  }

  function metaContent(selector: string): string {
    return normalize(document.querySelector(selector)?.getAttribute("content"));
  }

  function isInsideChrome(el: Element, root: Element): boolean {
    let cur: Element | null = el.parentElement;
    while (cur && cur !== root) {
      if (cur.matches(CHROME_SELECTOR)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function hasBlockAncestor(el: Element, root: Element, selector: string): boolean {
    let cur: Element | null = el.parentElement;
    while (cur && cur !== root) {
      if (cur.matches(selector)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function candidateRoots(): Element[] {
    const roots: Element[] = [];
    const seen = new Set<Element>();
    for (const selector of ROOT_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (!seen.has(el)) {
          seen.add(el);
          roots.push(el);
        }
      }
    }
    if (document.body && !seen.has(document.body)) {
      roots.push(document.body);
    }
    return roots;
  }

  function extractFromRoot(root: Element): Article | null {
    const titleEl = root.querySelector('[data-testid="storyTitle"], h1');

    const mediumCandidates = Array.from(root.querySelectorAll(MEDIUM_BLOCK_SELECTOR)).filter(
      (el) => el !== titleEl && !isInsideChrome(el, root),
    );
    const useMedium = mediumCandidates.length > 0;
    const blockSelector = useMedium ? MEDIUM_BLOCK_SELECTOR : GENERIC_BLOCK_SELECTOR;
    const rawBlocks = useMedium
      ? mediumCandidates
      : Array.from(root.querySelectorAll(GENERIC_BLOCK_SELECTOR));

    const paragraphs: string[] = [];
    for (const el of rawBlocks) {
      if (el === titleEl || isInsideChrome(el, root)) {
        continue;
      }
      if (hasBlockAncestor(el, root, blockSelector)) {
        continue;
      }
      const isPre = el.tagName === "PRE";
      const nestedPre = !isPre ? el.querySelector("pre") : null;
      let text: string;
      if (isPre) {
        text = (el.textContent ?? "").trim();
      } else if (nestedPre && normalize(el.textContent) === normalize(nestedPre.textContent)) {
        text = (nestedPre.textContent ?? "").trim();
      } else {
        text = normalize(el.textContent);
      }
      if (text) {
        paragraphs.push(text);
      }
    }

    if (paragraphs.length === 0) {
      return null;
    }

    const title =
      normalize(titleEl?.textContent) ||
      metaContent('meta[property="og:title"]') ||
      metaContent('meta[name="twitter:title"]') ||
      normalize(document.title.split(/ \| | — | – | - /)[0]) ||
      "Untitled";

    const author =
      metaContent('meta[name="author"]') ||
      normalize(document.querySelector('[data-testid="authorName"]')?.textContent) ||
      normalize(document.querySelector('[rel~="author"]')?.textContent) ||
      normalize(root.querySelector("address")?.textContent) ||
      null;

    const bodyLower = normalize(document.body?.textContent).toLowerCase();
    const isPreview = PREVIEW_PHRASES.some((phrase) => bodyLower.includes(phrase));

    return { title, author, paragraphs, isPreview };
  }

  for (const root of candidateRoots()) {
    const extracted = extractFromRoot(root);
    if (extracted) {
      return extracted;
    }
  }
  return null;
}
