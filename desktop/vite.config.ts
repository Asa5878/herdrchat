import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  server: { fs: { allow: [".", "../src"] } },
  build: { target: ["es2022", "safari16"] },
});
