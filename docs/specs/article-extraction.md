# Article Extraction

- **Status:** Implemented
- **Related ADRs:** [ADR-0008](../adr/0008-zero-dependency-prompt-pieces-and-self-contained-dom-extractor.md)

## Purpose

Extract clean, structured Article text (title, optional author, ordered paragraphs, and Medium Preview status) from the active web tab on demand without mutating the page or bundling a third-party DOM parser.

## Capabilities & Requirements

- **R-01 (Article Data Contract):** Extraction must produce an `Article` object containing `title`, `author` (`string | null`), non-empty `paragraphs` (`string[]`), and `isPreview` (`boolean`), or return `null` when no readable body paragraphs are found.
- **R-02 (Plain-Text Serialization):** `articleText(article)` must join `paragraphs` with double newlines (`\n\n`) and return an empty string when `paragraphs` is empty.
- **R-03 (Self-Contained Injection):** The extractor function must contain zero runtime external imports or outer-scope references so Chrome can serialize and inject it directly into any active HTTP(S) tab after host permission is granted.
- **R-04 (Read-Only DOM Access):** Extraction must only read DOM nodes and attributes; it must never mutate page DOM or issue network requests.
- **R-05 (Content Root Selection):** Extraction must pick the first matching Content Root from the ordered semantic selectors (`article`, `main`, `[role="main"]`, `[itemprop="articleBody"]`, `.post-content`, `.entry-content`, `.article-body`, `.article-content`, `.post`, `.content`), falling back to `document.body`.
- **R-06 (Medium Fast-Path & Generic Blocks):** When the Content Root contains any Medium Selectable Paragraph (`[data-selectable-paragraph]`), extraction must collect only those blocks; otherwise it must collect generic prose blocks (`h1`, `h2`, `h3`, `h4`, `p`, `li`, `blockquote`, `pre`).
- **R-07 (Deduplication & Chrome Exclusion):** Extraction must skip the matched title element, skip any block nested inside another matched block within the Content Root (preventing duplicate text in `<blockquote><p>` or `<li><p>`), and skip any block nested inside a Chrome Ancestor (`nav`, `aside`, `footer`, `form`, `button`, and landmark ARIA roles `navigation`, `complementary`, `contentinfo`, `banner`, `search`).
- **R-08 (Whitespace Normalization):** `<pre>` blocks must preserve internal line breaks and indentation with outer whitespace trimmed; all other blocks must collapse whitespace runs to single spaces and trim. Empty blocks must be omitted.
- **R-09 (Title Fallback Chain):** Title must resolve to the first non-empty normalized value from: (1) `[data-testid="storyTitle"], h1` inside the Content Root, (2) `meta[property="og:title"]`, (3) `meta[name="twitter:title"]`, (4) `document.title` stripped of trailing site suffixes separated by ` | `, ` — `, or ` – `.
- **R-10 (Author Fallback Chain):** Author must resolve to the first non-empty normalized value from: (1) `meta[name="author"]`, (2) `[data-testid="authorName"]`, (3) `[rel~="author"]`, (4) `address`, or `null` if none match.
- **R-11 (Medium Preview Detection):** `isPreview` must be set to `true` when normalized lowercase body text contains any of the four Medium paywall gate phrases (`the author made this story available to medium members only`, `create an account to read the full story`, `become a medium member to`, `to continue reading this story`), and `false` otherwise (including non-paywalled pages that merely display a `"Member-only story"` badge).

## Invariants & Edge Cases

- Any non-null `Article` returned by extraction must contain at least one non-empty paragraph.
- Non-HTTP(S) tabs (such as `chrome://` pages) must be rejected before attempting script injection.
- Sites outside default host permissions (`medium.com`, `*.medium.com`) must prompt for per-origin host permission on first summarize.

## Acceptance Criteria & Test Seams

- **Seams:** Pure `articleText` serializer and `extractArticle` executed against `happy-dom` document fixtures.
- **Criteria:**
  - [ ] `<article>` takes precedence over `<main>`, and `<main>` is used when `<article>` is absent (`R-05`).
  - [ ] Medium pages with `[data-selectable-paragraph]` exclude surrounding chrome and non-selectable widgets (`R-06`, `R-07`).
  - [ ] Nested `<blockquote><p>` and `<li><p>` blocks are never duplicated; `<pre>` preserves internal formatting (`R-07`, `R-08`).
  - [ ] Title, author, and Medium Preview detection match their documented fallback chains (`R-09`, `R-10`, `R-11`).
  - [ ] Pages with zero extractable body paragraphs return `null` (`R-01`).

## Verification Coverage

- **Test-verified:** `articleText` serialization (2/2) and `extractArticle` DOM fixtures in `happy-dom` (16/16), covering Medium blocks, generic containers, chrome exclusion, nested block deduplication, `<pre>` preservation, title/author fallbacks, and Medium preview detection.
- **Code-traced (blocked in headless sandbox):** Live `chrome.scripting.executeScript` serialization, runtime host permission prompts, and `meta[name="twitter:title"]` fallback.
