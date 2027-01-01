import { resolve } from "node:path";
import { defineConfig } from "vite";

const srcDir = resolve(import.meta.dirname, "src");

export default defineConfig({
  root: srcDir,
  publicDir: resolve(import.meta.dirname, "public"),
  build: {
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: resolve(srcDir, "sidepanel/index.html"),
        options: resolve(srcDir, "options/index.html"),
        background: resolve(srcDir, "background.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
