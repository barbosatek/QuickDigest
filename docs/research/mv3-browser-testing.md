# Chrome MV3 Extension Browser Testing Research

- **Issue:** [barbosatek/QuickDigest#3](https://github.com/barbosatek/QuickDigest/issues/3)
- **Date:** 2026-04-16
- **Scope:** Select the most reliable, CI-friendly runner and architecture for `pnpm test:browser` on Windows and Linux CI to test QuickDigest's unpacked Manifest V3 extension (Side Panel, Options Page, service worker, and mocked AI/HTTP boundaries).

---

## Recommendation (TL;DR)

Use **Playwright Test (`@playwright/test`)** with `chromium.launchPersistentContext('', { channel: 'chromium', args: [...] })` for `pnpm test:browser`.

- **Headless CI on Windows and Linux:** Set `channel: 'chromium'` with `headless: true` (default). This launches Playwright's full bundled Chromium in new headless mode, supports `--load-extension` after Chrome 137+, and runs on Linux CI without `xvfb-run`.
- **AI boundary mocking:** Inject fake `globalThis.LanguageModel` and `globalThis.Summarizer` globals via `context.addInitScript()` before extension page scripts run.
- **HTTP & Service Worker boundary mocking:** Run an in-process Node loopback HTTP stub server (`http://127.0.0.1:<port>`) for article fixtures, Custom OpenAI-compatible SSE/JSON endpoints, and Custom speech WAV endpoints. This intercepts both page and service worker `fetch()` traffic without relying on experimental Playwright service worker routing flags.
- **Do not use Vitest Browser Mode for unpacked extension E2E:** `@vitest/browser-playwright` uses `browserType.launch()` instead of `launchPersistentContext()` and executes tests in Vite-served iframes, so it cannot load unpacked MV3 extensions. Keep Vitest for `pnpm test:unit`, `pnpm test:integration`, and `pnpm test:evals`.

---

## Framework Comparison

| Capability | Playwright (`@playwright/test` + persistent context) | Puppeteer (`enableExtensions` + external runner) | Vitest Browser Mode (`@vitest/browser-playwright`) |
| --- | --- | --- | --- |
| **Loads unpacked MV3 extension** | Yes (`launchPersistentContext` + `--load-extension`) | Yes (`enableExtensions: [path]` or `--load-extension`) | **No** (calls `browserType.launch()`, not `launchPersistentContext`) |
| **Headless extension support (Windows & Linux CI)** | Yes (`channel: 'chromium'`, `headless: true` uses new headless; no `xvfb-run` needed) | Yes (`headless: true` uses Chrome for Testing new headless; `headless: 'shell'` unsupported) | N/A |
| **Chrome 137+ `--load-extension` compatibility** | Yes (bundled Chromium retains `--load-extension`) | Yes (Chrome for Testing retains `--load-extension`) | N/A |
| **MV3 service worker inspection** | First-class (`context.serviceWorkers()`, `waitForEvent('serviceworker')`, auto-resumes across 30s idle suspension) | Supported (`browser.waitForTarget(t => t.type() === 'service_worker')`, `target.worker()`) | Not supported |
| **Pre-script global mocking (`LanguageModel` / `Summarizer`)** | Built-in (`context.addInitScript()` applies to all pages including `chrome-extension://`) | Per-page only (`page.evaluateOnNewDocument()`) | N/A |
| **Toolbar action trigger** | Not supported (open `chrome-extension://<id>/...` directly) | Supported via CDP (`page.triggerExtensionAction()`) | N/A |
| **Test runner, fixtures, auto-waiting, CI traces** | Built-in (`@playwright/test`, fails on zero tests by default) | Requires wiring Jest/Vitest manually; manual waits/artifacts | Built-in |

### Why Playwright Beats Puppeteer Here

1. **Complete test harness out of the box:** `@playwright/test` provides isolated worker fixtures, web-first auto-waiting assertions, retries control, HTML/trace reports on CI failure, and automatic non-zero exit when zero tests match (matching `TESTING_STANDARDS.md`).
2. **Transparent MV3 service worker suspension handling:** Playwright keeps the `Worker` handle valid when Chrome suspends an idle MV3 service worker after ~30 seconds and resumes `worker.evaluate()` once the browser wakes it.
3. **Context-wide `addInitScript()`:** One call injects `LanguageModel` and `Summarizer` fakes into every `chrome-extension://` page before module scripts execute.
4. **Puppeteer's narrow edge is not decisive:** Puppeteer's `enableExtensions` and `page.triggerExtensionAction()` are convenient, but Chrome's native Side Panel container still sits outside standard DOM page automation. QuickDigest still needs direct `chrome-extension://<id>/sidepanel.html` navigation for deterministic UI assertions.

### Why Vitest Browser Mode Is Disqualified

Vitest's Playwright provider (`@vitest/browser-playwright`) passes `launchOptions` to `playwright[browser].launch()` rather than `launchPersistentContext()`. Passing `--user-data-dir` in `launchOptions.args` causes Playwright to throw an error requiring `launchPersistentContext`. In addition, Vitest runs tests inside an iframe served by Vite rather than native `chrome-extension://` contexts.

---

## Chrome 137+ and Cross-Platform CI Constraints

1. **Do not use branded Google Chrome (`channel: 'chrome'`):** Starting in Chrome 137, Google removed `--load-extension` from branded Google Chrome builds. Open-source **Chromium** (Playwright's `channel: 'chromium'`) and **Chrome for Testing** retain `--load-extension` and `--disable-extensions-except`.
2. **Do not use `chromium-headless-shell`:** Playwright's default headless binary (`chromium-headless-shell`) does not support extensions. Specifying `channel: 'chromium'` forces Playwright to launch full Chromium in Chromium's new headless mode when `headless: true`.
3. **No `xvfb-run` required on Linux CI (headless):** With `channel: 'chromium'` and `headless: true`, extensions load and run headlessly on both Windows and Linux CI runners. Linux CI only needs system libraries via `pnpm exec playwright install --with-deps chromium`.
4. **Fallback if a future test needs headed mode (`headless: false`):** Wrap Linux CI invocations with `xvfb-run --auto-servernum pnpm test:browser`. Windows runs headed Chromium natively without Xvfb.
5. **Profile isolation:** Pass an empty string `''` (or a fresh `fs.mkdtemp` directory) as `userDataDir` in `launchPersistentContext`. Playwright creates a temporary profile directory and deletes it on `context.close()`, preventing Windows file-lock collisions and cross-test `chrome.storage` leakage.

---

## Testing QuickDigest's MV3 Surfaces

### 1. Background Service Worker (`background`)

Wait for the worker on context startup to avoid race conditions, then derive the dynamic extension ID:

```ts
let [serviceWorker] = context.serviceWorkers();
if (!serviceWorker) {
  serviceWorker = await context.waitForEvent('serviceworker');
}
const extensionId = new URL(serviceWorker.url()).host;
```

Use `serviceWorker.evaluate(...)` to:
- Inspect or seed `chrome.storage.local` and `chrome.storage.session`.
- Verify `chrome.storage.sync` remains empty (ADR-0007).
- Verify context-menu registration, Panel Intent TTL state, and tab-removal cleanup.

### 2. Options Page (`options.html`)

Open `chrome-extension://${extensionId}/options.html` (and hash routes `#ai`, `#speech`, `#templates`, `#shortcuts`) via `context.newPage()`.

- Test form validation, hash routing, `chrome.storage.local` round-trips, Reference Clip WAV processing, and Quick Settings synchronization.
- **Host permission prompt caveat:** `chrome.permissions.request()` opens a native Chrome browser dialog that Playwright cannot click. In browser tests, use loopback origins (`http://127.0.0.1/*`) or manifest-declared test host permissions for end-to-end flows, and keep synchronous gesture-order and permission-denial assertions in `pnpm test:unit` / `pnpm test:integration`.

### 3. Side Panel (`sidepanel.html`)

Chrome renders the native Side Panel host outside standard web content, so Playwright cannot click the browser toolbar icon to slide it open. Test the Side Panel in two layers:

1. **Extension Page UI & Runtime Layer:** Open an article page on the local stub server in tab A, then open `chrome-extension://${extensionId}/sidepanel.html` directly in tab B (or pass `?tabId=<id>` / bind via test-mode query or storage helper if `sidepanel.ts` resolves the target tab via `chrome.tabs.query`). Exercise DOM rendering, Markdown sanitization, Quick Settings drawer (`Escape` / backdrop close), single Active Run cancellation (`Stop` -> `"Stopped."`), Session Digest Cache restore, and Read Aloud playback controls.
2. **Service Worker Contract Layer:** Use `serviceWorker.evaluate(...)` to verify `chrome.sidePanel.setOptions`, `chrome.sidePanel.setPanelBehavior`, context-menu handlers, and Panel Intent delivery.

### 4. Content Extraction & Target Pages

Serve deterministic HTML articles (short article, long multi-paragraph article, YouTube `/watch?v=...` fixture) from the local loopback server (`http://127.0.0.1:<port>/...`) so extraction and URL normalization (`Page Key`) run against real HTTP pages with zero external network flakiness.

---

## Mocking AI and HTTP Boundaries

### Chrome Built-in AI (`LanguageModel` and `Summarizer`)

CI runners and headless Chromium do not include Gemini Nano model weights. Mock the globals before extension scripts load using `context.addInitScript()`:

```ts
await context.addInitScript(() => {
  (globalThis as Record<string, unknown>).LanguageModel = {
    availability: async () => 'available',
    create: async () => ({
      promptStreaming: async function* () {
        yield '## Key Points\n- Mocked summary point.';
      },
      destroy: () => {},
    }),
  };
});
```

This runs QuickDigest's real `ChromeSummaryEngine`, Prompt API -> Summarizer fallback, download progress handling, and `AbortSignal` cleanup inside real Chromium.

### HTTP Endpoints (Custom AI & Custom Speech / Service Worker Bridges)

| Mechanism | Intercepts Extension Page `fetch()` | Intercepts MV3 Service Worker `fetch()` | CI Reliability |
| --- | --- | --- | --- |
| **Local Node loopback stub server (`127.0.0.1:<port>`)** | Yes | **Yes** | High (standard sockets, no experimental flags) |
| **`context.route()` (default)** | Yes | **No** | High for pages only |
| **`context.route()` + `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1`** | Yes | Yes (experimental, Chromium-only) | Medium (experimental flag) |

**Use a local Node HTTP stub server** (`node:http`) started in a Playwright worker fixture or `globalSetup`:
- Configure QuickDigest's Custom AI endpoint (`POST /v1/chat/completions`) and Custom speech endpoint (`POST /v1/audio/speech`) to `http://127.0.0.1:<port>`.
- Emit deterministic SSE (`text/event-stream`), JSON fallback, `429`/`503` retry sequences, and chunked WAV streams.
- Because traffic hits a real loopback socket, both Side Panel `fetch()` calls and MV3 Service Worker bridge requests (custom speech proxy and streaming WAV ports per ADR-0001) work identically without experimental Playwright flags.

---

## Recommended `pnpm test:browser` Blueprint

- **Directory:** `tests/browser/` (or `tests/integration/browser/` per `TESTING_STANDARDS.md`) with a dedicated `playwright.config.ts`.
- **Command:** `pnpm test:browser` -> `playwright test -c playwright.config.ts`.
- **Precondition:** Build the unpacked extension bundle (`dist/`) before launching Playwright (or wire a single build-bundle step that does not recurse into `pnpm build`).
- **Fixture pattern:**

```ts
// tests/browser/fixtures.ts
import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test';
import path from 'node:path';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

export const test = base.extend<{
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
}>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${DIST_DIR}`,
        `--load-extension=${DIST_DIR}`,
      ],
    });
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(sw);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
});

export const expect = test.expect;
```

---

## Primary Sources

1. **Playwright — Chrome Extensions:** <https://playwright.dev/docs/chrome-extensions> (persistent context requirement, `channel: 'chromium'` headless support, MV3 service worker lookup and suspension handling).
2. **Playwright — `BrowserContext` API (`addInitScript`, `route`):** <https://playwright.dev/docs/api/class-browsercontext> (context-wide init scripts before page scripts; `context.route()` limitation on service worker requests).
3. **Playwright — Service Worker Network Events (Experimental):** <https://playwright.dev/docs/service-workers-experimental> (`PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1` requirement for intercepting service worker fetches).
4. **Puppeteer — Chrome Extensions Guide:** <https://pptr.dev/guides/chrome-extensions> (`enableExtensions`, `browser.installExtension()`, `page.triggerExtensionAction()`, service worker target lookup).
5. **Puppeteer — Headless Modes:** <https://pptr.dev/guides/headless-modes> (`headless: true` new headless vs. `headless: 'shell'` `chrome-headless-shell` limitations).
6. **Chrome for Developers — End-to-End Testing for Chrome Extensions:** <https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing> and <https://developer.chrome.com/docs/extensions/how-to/test/puppeteer> (`--load-extension`, `--headless=new`, Chrome for Testing, MV3 service worker testing).
7. **Chromium / Chrome 137 `--load-extension` Removal:** Google Chromium announcement removing `--load-extension` from branded Google Chrome in M137 while retaining it in Chromium and Chrome for Testing (<https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY>).
8. **Vitest — Browser Mode Playwright Provider:** <https://vitest.dev/guide/browser/playwright> (`launchOptions` maps to `playwright[browser].launch()`, not `launchPersistentContext`).
