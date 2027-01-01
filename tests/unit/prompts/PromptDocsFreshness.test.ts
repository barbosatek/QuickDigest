import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderPromptDocs } from "../../../src/prompts/RenderPromptDocs";

describe("PromptDocsFreshness", () => {
  it("RenderPromptDocs_CommittedPromptTemplatesDoc_MatchesLiveOutput", () => {
    // Arrange
    const docPath = path.resolve(import.meta.dirname, "../../../docs/prompt-templates.md");
    const committed = fs.readFileSync(docPath, "utf8").replace(/\r\n/g, "\n");

    // Act
    const live = renderPromptDocs().replace(/\r\n/g, "\n");

    // Assert
    expect(committed).toBe(live);
  });
});
