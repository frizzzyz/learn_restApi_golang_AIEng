import { build } from "vite";
import react from "@vitejs/plugin-react";

// Build programatik tanpa memuat berkas .env apa pun (envDir/envFile dimatikan).
await build({
  configFile: false,
  root: process.cwd(),
  envDir: false,
  envFile: false,
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
