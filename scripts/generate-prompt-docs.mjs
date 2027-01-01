import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outPath = path.join(rootDir, "docs", "prompt-templates.md");
const checkOnly = process.argv.includes("--check");

const server = await createServer({
  configFile: false,
  root: rootDir,
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "error",
});

try {
  const mod = await server.ssrLoadModule("/src/prompts/RenderPromptDocs.ts");
  const rendered = mod.renderPromptDocs();

  if (checkOnly) {
    const existing = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
    if (existing.replace(/\r\n/g, "\n") !== rendered.replace(/\r\n/g, "\n")) {
      console.error("docs/prompt-templates.md is out of date. Run pnpm docs:prompts.");
      process.exitCode = 1;
    } else {
      console.log("docs/prompt-templates.md is up to date.");
    }
  } else {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, rendered, "utf8");
    console.log("Wrote docs/prompt-templates.md");
  }
} finally {
  await server.close();
}
