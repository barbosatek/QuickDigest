import { execFileSync } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Article } from "../../src/article/Article";
import { CustomEndpointChatEngine } from "../../src/custom-endpoint/CustomEndpointChatEngine";
import { CustomEndpointSummaryEngine } from "../../src/custom-endpoint/CustomEndpointSummaryEngine";
import { DEFAULT_CHAT_TEMPLATE, DEFAULT_SUMMARY_TEMPLATE } from "../../src/prompts/PromptBuilder";
import { CustomEndpointScoreEngine } from "../../src/score/CustomEndpointScoreEngine";
import { BackgroundController, type BackgroundHost } from "../../src/shell/BackgroundController";
import { base64ToBytes, encodePcmToWav, parseWavHeader } from "../../src/speech/Wav";

describe("OpenAI-compatible & Speech Loopback Integration", () => {
  let server: http.Server;
  let baseUrl = "";
  let chatAttempts = 0;

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const bodyText = Buffer.concat(chunks).toString("utf8");

      if (req.url === "/v1/chat/completions") {
        const parsed = JSON.parse(bodyText) as {
          messages: Array<{ role: string; content: string }>;
          temperature?: number;
        };
        const isScore = parsed.messages.some((m) =>
          m.content.includes("Article Signal Score schema"),
        );
        if (isScore) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      signals: ["Primary benchmark", "Lists trade-offs"],
                      isSatire: false,
                      isVendorOrProductPromo: false,
                      evidenceTier: "strong-primary",
                      headlineTier: "accurate",
                      summary: "Well-evidenced engineering guide.",
                      dimensions: {
                        headlineAlignment: 88,
                        evidenceSpecificity: 90,
                        reasoningBalance: 82,
                      },
                      overall: 96,
                    }),
                  },
                },
              ],
            }),
          );
          return;
        }

        chatAttempts++;
        if (chatAttempts === 1) {
          // Exercise real HTTP 429 retry over TCP
          res.writeHead(429, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Try again" } }));
          return;
        }

        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write('data: {"choices":[{"delta":{"content":"- Real TCP "}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"streamed digest."}}]}\n\n');
        res.end("data: [DONE]\n\n");
        return;
      }

      if (req.url === "/v1/audio/speech") {
        const wav = encodePcmToWav(new Uint8Array([0, 1, 2, 3]), 24_000, 1, 16, 1);
        res.writeHead(200, { "Content-Type": "audio/wav" });
        res.end(Buffer.from(wav));
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind ephemeral loopback port");
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("Given a real loopback OpenAI server, When summarizing, scoring, and chatting, Then SSE streaming, retry, deterministic caps, and multi-turn chat all succeed", async () => {
    // Arrange
    const endpoint = { url: `${baseUrl}/v1`, model: "test-model", apiKey: "test-key" };
    const article: Article = {
      title: "Real Loopback Benchmarks",
      author: "Ada",
      paragraphs: ["Detailed benchmark paragraph with concrete numbers and caveats. ".repeat(25)],
      isPreview: false,
    };
    const summaryEngine = new CustomEndpointSummaryEngine(endpoint, DEFAULT_SUMMARY_TEMPLATE);
    const scoreEngine = new CustomEndpointScoreEngine(endpoint);
    const chatEngine = new CustomEndpointChatEngine(endpoint, DEFAULT_CHAT_TEMPLATE);
    const statuses: string[] = [];

    // Act
    const summary = await summaryEngine.summarize(
      article,
      { type: "key-points", length: "short" },
      { onStatus: (m) => statuses.push(m), onText: () => undefined },
      new AbortController().signal,
    );
    const score = await scoreEngine.score({ article, summary }, new AbortController().signal);
    const session = await chatEngine.start(
      { article, summary, score },
      { onStatus: () => undefined, onText: () => undefined },
      new AbortController().signal,
    );
    const reply = await session.ask(
      "Why did this score high?",
      { onStatus: () => undefined, onText: () => undefined },
      new AbortController().signal,
    );

    // Assert
    expect(summary.markdown).toBe("- Real TCP streamed digest.");
    expect(statuses.some((s) => s.includes("429"))).toBe(true);
    // Weighted cap: round(88*0.35 + 90*0.45 + 82*0.20) = round(30.8 + 40.5 + 16.4) = 88 < 96
    expect(score.overall).toBe(88);
    expect(score.verdict).toBe("high-signal");
    expect(reply).toBe("- Real TCP streamed digest.");
  });

  it("Given a real loopback TTS server, When BackgroundController proxies a speech fetch, Then valid WAV bytes round-trip as base64", async () => {
    // Arrange
    const host: BackgroundHost = {
      setPanelBehavior: async () => undefined,
      setSidePanelOptions: async () => undefined,
      openSidePanel: async () => undefined,
      removeAllContextMenus: async () => undefined,
      createContextMenu: () => undefined,
      setBadgeText: async () => undefined,
      setBadgeColor: async () => undefined,
      setSessionItem: async () => undefined,
      removeSessionItem: async () => undefined,
      fetchImpl: fetch,
    };
    const controller = new BackgroundController(host);

    // Act
    const response = await controller.handleSpeechFetch({
      url: `${baseUrl}/v1/audio/speech`,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "tts", input: "Hello", response_format: "wav" }),
    });

    // Assert
    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    const decoded = base64ToBytes(response.bodyBase64);
    const wav = parseWavHeader(decoded);
    expect(wav?.sampleRate).toBe(24_000);
    expect(wav?.dataLength).toBe(4);
  });

  it("Given the prompt doc generator script, When run with --check in Node, Then it exits zero confirming docs/prompt-templates.md is fresh", () => {
    // Arrange
    const scriptPath = path.resolve(import.meta.dirname, "../../scripts/generate-prompt-docs.mjs");

    // Act
    const output = execFileSync("node", [scriptPath, "--check"], { encoding: "utf8" });

    // Assert
    expect(output).toContain("up to date");
  });
});
