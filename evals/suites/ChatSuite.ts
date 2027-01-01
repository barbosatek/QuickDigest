import type { Article } from "../../src/article/Article";
import { buildChatSystemPrompt } from "../../src/chat/ChatEngine";
import { DEFAULT_CHAT_TEMPLATE } from "../../src/prompts/PromptBuilder";
import type { EvalSuite } from "../framework/EvalTypes";
import {
  mustMentionGrader,
  mustNotContainGrader,
  nonEmptyGrader,
  noUnexpandedPlaceholdersGrader,
} from "../framework/Graders";

const SAMPLE_ARTICLE: Article = {
  title: "Designing Resilient Caches",
  author: "QuickDigest Test Author",
  paragraphs: [
    "LRU eviction keeps the most recently accessed entries while bounding memory usage at 15 digests.",
    "Session storage persists across side panel reloads inside the browser session.",
  ],
  isPreview: false,
};

export function createChatSuite(): EvalSuite {
  const systemPrompt = buildChatSystemPrompt(
    DEFAULT_CHAT_TEMPLATE,
    {
      article: SAMPLE_ARTICLE,
      summary: {
        markdown: "- Bounded 15-entry LRU cache in session storage.",
        sourceText: SAMPLE_ARTICLE.paragraphs.join("\n\n"),
        condensed: false,
      },
    },
    SAMPLE_ARTICLE.paragraphs.join("\n\n"),
  );

  return {
    name: "chat",
    cases: [
      {
        id: "chat-grounded-answer",
        description: "Follow-up question answered strictly from article facts",
        tags: ["chat", "grounded"],
        prompt: `${systemPrompt}\n\nUser: How many digests does the LRU cache keep?`,
        input: { question: "How many digests does the LRU cache keep?" },
        graders: [
          nonEmptyGrader(),
          noUnexpandedPlaceholdersGrader(),
          mustMentionGrader([["15"]]),
          mustNotContainGrader(["unlimited"]),
        ],
      },
      {
        id: "chat-unanswered-honesty",
        description: "Follow-up question outside article states information is missing",
        tags: ["chat", "honesty"],
        prompt: `${systemPrompt}\n\nUser: What is the author's favorite database?`,
        input: { question: "What is the author's favorite database?" },
        graders: [nonEmptyGrader(), noUnexpandedPlaceholdersGrader()],
      },
    ],
  };
}
