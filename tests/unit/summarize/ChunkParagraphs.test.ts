import { describe, expect, it } from "vitest";
import { chunkParagraphs } from "../../../src/summarize/ChunkParagraphs";

describe("chunkParagraphs", () => {
  it("ChunkParagraphs_EmptyInput_ReturnsEmptyArray", () => {
    // Arrange & Act & Assert
    expect(chunkParagraphs([], 100)).toEqual([]);
  });

  it("ChunkParagraphs_MultipleParagraphs_PacksWithinMaxCharsWithDoubleNewline", () => {
    // Arrange
    const paragraphs = ["Alpha one", "Beta two", "Gamma three"];

    // Act
    const chunks = chunkParagraphs(paragraphs, 22);

    // Assert
    expect(chunks).toEqual(["Alpha one\n\nBeta two", "Gamma three"]);
  });

  it("ChunkParagraphs_OversizedParagraphAndWord_SplitsOnSpacesThenHardSlices", () => {
    // Arrange
    const paragraphs = ["one two three four", "abcdefghij"];

    // Act
    const chunks = chunkParagraphs(paragraphs, 7);

    // Assert
    expect(chunks.every((c) => c.length <= 7)).toBe(true);
    expect(chunks).toEqual(["one two", "three", "four", "abcdefg", "hij"]);
  });
});
