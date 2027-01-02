import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error Pure JS ESM server module shared with production server
import { createLibraryMiddleware } from "./server/libraryBackend.mjs";
// @ts-expect-error Pure JS ESM Node-only ONNX middleware (never bundled into client)
import { createHdOnnxMiddleware } from "./server/hdOnnxBackend.mjs";

const host = process.env.TAURI_DEV_HOST;

function fnoteLibraryDevPlugin(): Plugin {
  const middleware = createLibraryMiddleware({
    rootDir: __dirname,
    enableLocalLibraryApi: true,
  });
  const hdOnnxMiddleware = createHdOnnxMiddleware();
  return {
    name: "fnote-library-dev-api",
    configureServer(server) {
      server.middlewares.use(middleware);
      server.middlewares.use(hdOnnxMiddleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), fnoteLibraryDevPlugin()],
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("/react/") || id.includes("/react-dom/")) return "vendor-react";
          if (id.includes("jspdf") || id.includes("html2canvas") || id.includes("dompurify")) {
            return "vendor-pdf";
          }
          if (id.includes("@spotify/basic-pitch") || id.includes("@tensorflow")) {
            return "vendor-audio";
          }
          if (id.includes("lucide-react")) return "vendor-icons";
          return undefined;
        },
      },
    },
  },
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
