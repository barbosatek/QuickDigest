# ADR-0008: Zero-Dependency Prompt Pieces and Self-Contained DOM Extractor

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

QuickDigest is a lightweight browser extension where prompt rules must stay synchronized between runtime code, Options previews, and Markdown documentation, and where article extraction must run inside arbitrary active web tabs on demand via `chrome.scripting.executeScript`.

## Decision

We will:
1. Author built-in Prompt Pieces as static Markdown files with a flat YAML-subset frontmatter, bundled via Vite `?raw` imports and parsed by a zero-dependency in-repo parser (`parseFrontmatter`), using single-pass `{placeholder}` expansion (`renderTemplate`) to prevent template injection from article bodies.
2. Keep `extractArticle()` as a single self-contained, zero-import function (nesting all DOM helpers inside its body) so `chrome.scripting.executeScript({ func: extractArticle })` can serialize and inject it directly into any active tab without a separate content-script build entry or third-party DOM library.

## Consequences

### Positive
- Zero runtime dependencies for prompt parsing and DOM extraction; synchronous, deterministic execution in both browser and Node/Vitest.
- Prompt documentation (`docs/prompt-templates.md`) and Options UI previews stay guaranteed in sync with runtime prompts.
- Avoids shipping a separate content-script bundle or cloning entire web pages for Readability parsing.

### Negative / Trade-offs
- Frontmatter is intentionally restricted to flat scalars, inline objects, and simple arrays (no nested YAML).
- `extractArticle` cannot call any external runtime helper or library (`@mozilla/readability`), requiring discipline (and ideally an automated serialization test) to prevent bundler-injected helper references from breaking live injection.

## Alternatives Considered

- **Adding `gray-matter` / `js-yaml` and `@mozilla/readability`:** Rejected to minimize extension bundle size, dependency surface, and DOM-cloning overhead.
- **Bundled `files: ["content.js"]` content script:** Rejected to keep the build limited to three entry points (`background`, `sidepanel`, `options`) and keep extraction pure and directly testable in `happy-dom`.
