import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "../../../src/prompts/Frontmatter";

describe("parseFrontmatter", () => {
  it("ParseFrontmatter_ValidYamlSubset_ParsesScalarsObjectsArraysAndBody", () => {
    // Arrange
    const raw = [
      "---",
      "# comment line",
      "id: key-points",
      'quoted: "hello \\"world\\"\\nnext"',
      "single: 'it''s ok'",
      "count: 50",
      "ratio: 0.35",
      "enabled: true",
      "disabled: false",
      'sizes: { short: 3, medium: 5, long: 7 }',
      'inlineList: ["a", "b"]',
      "rules:",
      '  - "First rule"',
      "  - Second rule",
      "---",
      "Body line 1",
      "Body line 2",
    ].join("\r\n");

    // Act
    const parsed = parseFrontmatter(raw, "sample.md");

    // Assert
    expect(parsed.data).toEqual({
      id: "key-points",
      quoted: 'hello "world"\nnext',
      single: "it's ok",
      count: 50,
      ratio: 0.35,
      enabled: true,
      disabled: false,
      sizes: { short: 3, medium: 5, long: 7 },
      inlineList: ["a", "b"],
      rules: ["First rule", "Second rule"],
    });
    expect(parsed.body).toBe("Body line 1\nBody line 2");
  });

  it("ParseFrontmatter_NoFrontmatter_ReturnsEmptyDataAndTrimmedBody", () => {
    // Arrange & Act
    const parsed = parseFrontmatter("  Plain text body.\r\n  ", "plain.md");

    // Assert
    expect(parsed.data).toEqual({});
    expect(parsed.body).toBe("Plain text body.");
  });

  it("ParseFrontmatter_MalformedSyntax_ThrowsDescriptiveError", () => {
    // Arrange & Act & Assert
    expect(() => parseFrontmatter("---\nid: test\nno closing fence", "bad.md")).toThrow(
      /unterminated frontmatter/i,
    );
    expect(() => parseFrontmatter("---\n- orphan\n---\nbody", "bad.md")).toThrow(
      /orphan list item/i,
    );
    expect(() => parseFrontmatter("---\nnot a key value\n---\nbody", "bad.md")).toThrow(
      /invalid frontmatter line/i,
    );
    expect(() => parseFrontmatter('---\nquoted: "unterminated\n---\n', "bad.md")).toThrow(
      /unterminated/i,
    );
    expect(() => parseFrontmatter("---\nobj: { broken }\n---\n", "bad.md")).toThrow(
      /invalid inline object/i,
    );
  });
});
