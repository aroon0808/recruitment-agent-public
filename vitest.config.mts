import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // server-only throws outside the React server bundle; tests run in plain Node.
      "server-only": path.resolve(__dirname, "node_modules/server-only/empty.js"),
    },
  },
});
