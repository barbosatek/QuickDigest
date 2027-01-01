import http from "node:http";
import path from "node:path";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";

const distDir = path.resolve(import.meta.dirname, "../../dist");

async function launchExtensionContext(): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${distDir}`, `--load-extension=${distDir}`],
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent("serviceworker");
  }
  const extensionId = new URL(serviceWorker.url()).host;
  return { context, extensionId };
}

test.describe("QuickDigest MV3 Chrome Extension Browser E2E", () => {
  let stubServer: http.Server;
  let stubBaseUrl = "";

  test.beforeAll(async () => {
    stubServer = http.createServer(async (req, res) => {
      if (req.url === "/article") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
          <html>
            <head><title>Loopback Article | Blog</title><meta name="author" content="Ada Lovelace" /></head>
            <body>
              <article>
                <h1>Loopback Article</h1>
                <p>${"Concrete benchmark evidence and detailed architecture analysis. ".repeat(35)}</p>
              </article>
            </body>
          </html>`);
        return;
      }

      if (req.url === "/v1/chat/completions") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages: Array<{ role: string; content: string }>;
        };
        const isScore = body.messages.some((m) =>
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
                      signals: ["Concrete benchmark evidence"],
                      isSatire: false,
                      isVendorOrProductPromo: false,
                      titleVerdict: "accurate",
                      titleCheck: "The body backs up the headline with concrete benchmark analysis.",
                      summary: "High-signal engineering write-up.",
                      dimensions: {
                        headlineAlignment: 90,
                        evidenceSpecificity: 88,
                        reasoningBalance: 85,
                      },
                      overall: 88,
                    }),
                  },
                },
              ],
            }),
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(
          'data: {"choices":[{"delta":{"content":"- **Key takeaway** <script>window.__xss=1</script>verified in Chromium."}}]}\n\n',
        );
        res.end("data: [DONE]\n\n");
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });

    await new Promise<void>((resolve) => {
      stubServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = stubServer.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to start stub server");
    stubBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  test.afterAll(async () => {
    stubServer.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      stubServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  test("Given the unpacked MV3 extension, When configuring Options panes and reloading, Then settings persist in chrome.storage.local", async () => {
    // Arrange
    const { context, extensionId } = await launchExtensionContext();
    try {
      const page = await context.newPage();

      // Act
      await page.goto(`chrome-extension://${extensionId}/options/index.html#shortcuts`);
      await expect(page.locator("#pane-shortcuts")).toBeVisible();
      await expect(page.locator("#context-menu-status")).toContainText("Summarize this page");

      await page.locator('[data-pane="ai"]').click();
      await page.locator('input[name="provider"][value="custom"]').check();
      await page.locator("#endpoint-url").fill(`${stubBaseUrl}/v1/chat/completions`);
      await page.locator("#endpoint-model").fill("local-stub");
      await page.locator("#save-changes").click();

      // Assert
      await expect(page.locator("#status")).toContainText("Settings saved.");
      await page.reload();
      await expect(page.locator("#endpoint-model")).toHaveValue("local-stub");
    } finally {
      await context.close();
    }
  });

  test("Given an active article tab and configured loopback endpoint, When summarizing in the Side Panel, Then sanitized Markdown, Article Signal Score, and Follow-Up Chat work end-to-end", async () => {
    // Arrange
    const { context, extensionId } = await launchExtensionContext();
    try {
      // Configure custom endpoint pointing to 127.0.0.1 (already in manifest host_permissions)
      const optionsPage = await context.newPage();
      await optionsPage.goto(`chrome-extension://${extensionId}/options/index.html#ai`);
      await optionsPage.locator('input[name="provider"][value="custom"]').check();
      await optionsPage.locator("#endpoint-url").fill(`${stubBaseUrl}/v1/chat/completions`);
      await optionsPage.locator("#endpoint-model").fill("local-stub");
      await optionsPage.locator("#save-changes").click();
      await expect(optionsPage.locator("#status")).toContainText("Settings saved.");

      // Open real article tab on 127.0.0.1
      const articlePage = await context.newPage();
      await articlePage.goto(`${stubBaseUrl}/article`);
      await expect(articlePage.locator("h1")).toHaveText("Loopback Article");

      // Resolve article tabId via service worker
      const [sw] = context.serviceWorkers();
      const articleTabId = await sw.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({});
        const match = tabs.find((t) => t.url === targetUrl);
        return match?.id ?? -1;
      }, `${stubBaseUrl}/article`);
      expect(articleTabId).toBeGreaterThan(0);

      // Act: open tab-scoped Side Panel and run Summarize -> Score -> Follow-up Chat
      const sidePanel = await context.newPage();
      await sidePanel.goto(
        `chrome-extension://${extensionId}/sidepanel/index.html?tabId=${articleTabId}`,
      );
      await expect(sidePanel.locator("#target-title")).toContainText("Loopback Article");

      await sidePanel.locator("#summarize-btn").click();

      // Assert: summary rendered & XSS stripped by real Chromium DOMPurify
      await expect(sidePanel.locator("#summary-output")).toContainText("Key takeaway");
      const xssTriggered = await sidePanel.evaluate(
        () => (window as unknown as { __xss?: number }).__xss,
      );
      expect(xssTriggered).toBeUndefined();

      // Assert: Article Signal Score computed and rendered with Title Reality Check + overall bar + all 3 dimensions
      await expect(sidePanel.locator("#score-card")).toHaveAttribute("data-verdict", "high-signal");
      await expect(sidePanel.locator("#score-overall")).toContainText("88/100");
      await expect(sidePanel.locator("#score-overall-bar")).toBeVisible();
      await expect(sidePanel.locator("#score-overall-fill")).toHaveAttribute("style", /width:\s*88%/);
      await expect(sidePanel.locator("#score-verdict")).toContainText("High signal");
      await expect(sidePanel.locator("#score-title-check-box")).toBeVisible();
      await expect(sidePanel.locator("#score-title-verdict")).toContainText("Title confirmed");
      await expect(sidePanel.locator("#score-title-alignment-pill")).toContainText(
        "Headline: 90/100",
      );
      await expect(sidePanel.locator("#score-title-check")).toContainText(
        "concrete benchmark analysis",
      );
      await expect(sidePanel.locator("#score-cap-reason")).toBeHidden();
      await expect(sidePanel.locator("#score-dimensions")).toContainText(
        "Headline alignment · 35% weight",
      );
      await expect(sidePanel.locator(".dim-fill").first()).toHaveAttribute(
        "data-band",
        "high-signal",
      );
      await expect(sidePanel.locator("#score-dimensions")).toContainText("90/100");
      await expect(sidePanel.locator("#score-dimensions")).toContainText("Evidence specificity");
      await expect(sidePanel.locator("#score-dimensions")).toContainText("Reasoning balance");

      // Act & Assert: follow-up chat turn streams and appends cleanly
      await sidePanel.locator("#chat-input").fill("What is the main takeaway?");
      await sidePanel.locator("#chat-send-btn").click();
      await expect(sidePanel.locator(".chat-msg.user")).toContainText("What is the main takeaway?");
      await expect(sidePanel.locator(".chat-msg.model")).toContainText("Key takeaway");

      // Act & Assert: Quick Settings modal opens, toggles Developer Mode, and shows in-extension logs
      await expect(sidePanel.locator("#quick-settings-modal")).toBeHidden();
      await expect(sidePanel.locator("#dev-logs-panel")).toBeHidden();
      await sidePanel.locator("#open-quick-settings").click();
      await expect(sidePanel.locator("#quick-settings-modal")).toBeVisible();
      await sidePanel.locator("#qs-debug-mode").check();
      await sidePanel.locator("#qs-save").click();
      await expect(sidePanel.locator("#quick-settings-modal")).toBeHidden();
      await expect(sidePanel.locator("#dev-logs-panel")).toBeVisible();
      await expect(sidePanel.locator("#dev-logs-output")).toContainText("developer-mode-enabled");
      await sidePanel.locator("#dev-logs-clear").click();
      await expect(sidePanel.locator("#dev-logs-count")).toHaveText("0");

      // Act & Assert: Quick Settings closes on Escape
      await sidePanel.locator("#open-quick-settings").click();
      await expect(sidePanel.locator("#quick-settings-modal")).toBeVisible();
      await sidePanel.keyboard.press("Escape");
      await expect(sidePanel.locator("#quick-settings-modal")).toBeHidden();
    } finally {
      await context.close();
    }
  });
});
