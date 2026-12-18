import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Tauri așteaptă un port fix în dev și frontendul compilat în ./dist la build.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: "127.0.0.1" },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  test: { environment: "jsdom", setupFiles: ["./src/__tests__/setup.ts"] },
});
