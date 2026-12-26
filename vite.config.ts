import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error Pure JS ESM server module shared with production server
import { createLibraryMiddleware } from "./server/libraryBackend.mjs";

const host = process.env.TAURI_DEV_HOST;

function fnoteLibraryDevPlugin(): Plugin {
  const middleware = createLibraryMiddleware({
    rootDir: __dirname,
    enableLocalLibraryApi: true,
  });
  return {
    name: "fnote-library-dev-api",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), fnoteLibraryDevPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
