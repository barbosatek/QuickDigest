import { beforeEach, describe, expect, it } from "vitest";
import { articleText, type Article } from "../../../src/article/Article";
import { extractArticle } from "../../../src/article/ExtractArticle";

function setHtml(html: string, title = ""): void {
  document.documentElement.innerHTML = html;
  document.title = title;
}

describe("articleText", () => {
  it("ArticleText_MultipleParagraphs_JoinsWithDoubleNewline", () => {
    // Arrange
    const article: Article = {
      title: "Sample",
      author: "Ada",
      paragraphs: ["First paragraph.", "Second paragraph."],
      isPreview: false,
    };

    // Act
    const result = articleText(article);

    // Assert
    expect(result).toBe("First paragraph.\n\nSecond paragraph.");
  });

  it("ArticleText_EmptyParagraphs_ReturnsEmptyString", () => {
    // Arrange
    const article: Article = {
      title: "Empty",
      author: null,
      paragraphs: [],
      isPreview: false,
    };

    // Act & Assert
    expect(articleText(article)).toBe("");
  });
});

describe("extractArticle", () => {
  beforeEach(() => {
    setHtml("<body></body>", "");
  });

  it("ExtractArticle_EmptyDocument_ReturnsNull", () => {
    // Arrange
    setHtml("<body><div></div></body>");

    // Act & Assert
    expect(extractArticle()).toBeNull();
  });

  it("ExtractArticle_ArticleAndMainPresent_PrefersArticleOverMain", () => {
    // Arrange
    setHtml(`
      <body>
        <main>
          <p>Main sidebar text.</p>
          <article>
            <h1>Real Title</h1>
            <p>Article body paragraph.</p>
          </article>
        </main>
      </body>
    `);

    // Act
    const result = extractArticle();

    // Assert
    expect(result).toEqual({
      title: "Real Title",
      author: null,
      paragraphs: ["Article body paragraph."],
      isPreview: false,
    });
  });

  it("ExtractArticle_EmptyFirstRootBeforePopulatedMain_FallsBackToPopulatedRoot", () => {
    // Arrange (regression test for B6)
    setHtml(`
      <body>
        <article></article>
        <main>
          <h1>Recovered Story</h1>
          <p>Actual content inside main.</p>
        </main>
      </body>
    `);

    // Act
    const result = extractArticle();

    // Assert
    expect(result).toEqual({
      title: "Recovered Story",
      author: null,
      paragraphs: ["Actual content inside main."],
      isPreview: false,
    });
  });

  it("ExtractArticle_MediumSelectableParagraphs_ExcludesChromeAndNonSelectableBlocks", () => {
    // Arrange
    setHtml(`
      <body>
        <article>
          <h1 data-testid="storyTitle" data-selectable-paragraph>Medium Story</h1>
          <p data-selectable-paragraph>First Medium paragraph.</p>
          <aside><p data-selectable-paragraph>Related story widget.</p></aside>
          <p>Clap counter noise</p>
          <p data-selectable-paragraph>Second Medium paragraph.</p>
        </article>
      </body>
    `);

    // Act
    const result = extractArticle();

    // Assert
    expect(result).toEqual({
      title: "Medium Story",
      author: null,
      paragraphs: ["First Medium paragraph.", "Second Medium paragraph."],
      isPreview: false,
    });
  });

  it("ExtractArticle_SelectableParagraphOnlyOnTitle_FallsBackToGenericBodyBlocks", () => {
    // Arrange (regression test for B6d)
    setHtml(`
      <body>
        <article>
          <h1 data-testid="storyTitle" data-selectable-paragraph>Title Only Marker</h1>
          <p>Normal body paragraph.</p>
        </article>
      </body>
    `);

    // Act
    const result = extractArticle();

    // Assert
    expect(result).toEqual({
      title: "Title Only Marker",
      author: null,
      paragraphs: ["Normal body paragraph."],
      isPreview: false,
    });
  });

  it("ExtractArticle_NestedBlocksAndPreBlocks_DeduplicatesAndPreservesCodeFormatting", () => {
    // Arrange (regression test for B6b)
    setHtml(`
      <body>
        <article>
          <h1>Code Story</h1>
          <blockquote><p>Quoted sentence.</p></blockquote>
          <ul>
            <li><p>List item text.</p></li>
            <li><pre>const x = 1;\n  const y = 2;</pre></li>
          </ul>
          <pre>  line 1\n    line 2  </pre>
        </article>
      </body>
    `);

    // Act
    const result = extractArticle();

    // Assert
    expect(result?.paragraphs).toEqual([
      "Quoted sentence.",
      "List item text.",
      "const x = 1;\n  const y = 2;",
      "line 1\n    line 2",
    ]);
  });

  it("ExtractArticle_ChromeAncestorsInsideRoot_ExcludesNavAsideFooterFormAndButton", () => {
    // Arrange
    setHtml(`
      <body>
        <main>
          <nav><p>Nav link</p></nav>
          <form><p>Newsletter signup</p></form>
          <button><p>Click me</p></button>
          <div role="complementary"><p>Sidebar promo</p></div>
          <p>Kept body paragraph.</p>
          <footer><p>Copyright footer</p></footer>
        </main>
      </body>
    `);

    // Act
    const result = extractArticle();

    // Assert
    expect(result?.paragraphs).toEqual(["Kept body paragraph."]);
  });

  it("ExtractArticle_TitleFallbackChain_UsesOgTwitterThenStrippedDocumentTitle", () => {
    // Arrange & Act 1: og:title
    setHtml(
      `<head><meta property="og:title" content="OG Title"></head><body><main><p>Body.</p></main></body>`,
      "Ignored | Site",
    );
    const fromOg = extractArticle();

    // Arrange & Act 2: twitter:title
    setHtml(
      `<head><meta name="twitter:title" content="Twitter Title"></head><body><main><p>Body.</p></main></body>`,
      "Ignored — Site",
    );
    const fromTwitter = extractArticle();

    // Arrange & Act 3: document.title with separators including ASCII hyphen
    setHtml(`<body><main><p>Body.</p></main></body>`, "Plain Title - My Blog");
    const fromHyphen = extractArticle();

    setHtml(`<body><main><p>Body.</p></main></body>`, "Em Dash Title — My Blog");
    const fromEmDash = extractArticle();

    // Assert
    expect(fromOg?.title).toBe("OG Title");
    expect(fromTwitter?.title).toBe("Twitter Title");
    expect(fromHyphen?.title).toBe("Plain Title");
    expect(fromEmDash?.title).toBe("Em Dash Title");
  });

  it("ExtractArticle_AuthorFallbackChain_ScopesAddressToContentRoot", () => {
    // Arrange (regression test for B6c: footer <address> outside root must not be grabbed)
    setHtml(`
      <body>
        <article><p>Body without author.</p></article>
        <footer><address>123 Corp Way</address></footer>
      </body>
    `);
    const withoutAuthor = extractArticle();

    setHtml(`
      <body>
        <article>
          <address>Grace Hopper</address>
          <p>Body with in-root address.</p>
        </article>
      </body>
    `);
    const fromRootAddress = extractArticle();

    setHtml(
      `<head><meta name="author" content="Meta Author"></head><body><article><p>Body.</p></article></body>`,
    );
    const fromMeta = extractArticle();

    setHtml(`<body><article><a rel="author">Rel Author</a><p>Body.</p></article></body>`);
    const fromRel = extractArticle();

    // Assert
    expect(withoutAuthor?.author).toBeNull();
    expect(fromRootAddress?.author).toBe("Grace Hopper");
    expect(fromMeta?.author).toBe("Meta Author");
    expect(fromRel?.author).toBe("Rel Author");
  });

  it("ExtractArticle_MediumPaywallPhrases_DetectsPreviewWithoutFalsePositiveOnBadge", () => {
    // Arrange & Act
    setHtml(`
      <body>
        <article>
          <p>Teaser paragraph.</p>
          <div>The author made this story available to Medium members only.</div>
        </article>
      </body>
    `);
    const paywalled = extractArticle();

    setHtml(`
      <body>
        <article>
          <div>Member-only story</div>
          <p>Full unlocked member story text.</p>
        </article>
      </body>
    `);
    const unlocked = extractArticle();

    // Assert
    expect(paywalled?.isPreview).toBe(true);
    expect(unlocked?.isPreview).toBe(false);
  });

  it("ExtractArticle_SerializedViaNewFunction_ExecutesWithZeroExternalReferences", () => {
    // Arrange (ADR-0008 serialization invariant)
    setHtml(`<body><article><h1>Standalone</h1><p>Works after toString().</p></article></body>`);
    const standaloneFn = new Function(`return (${extractArticle.toString()})();`) as () =>
      | Article
      | null;

    // Act
    const result = standaloneFn();

    // Assert
    expect(result).toEqual({
      title: "Standalone",
      author: null,
      paragraphs: ["Works after toString()."],
      isPreview: false,
    });
  });
});
