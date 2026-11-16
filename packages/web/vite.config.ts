import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4123",
        changeOrigin: true,
      },
      "/mcp": {
        target: "http://127.0.0.1:4123",
        changeOrigin: true,
      },
      "/sse": {
        target: "http://127.0.0.1:4123",
        changeOrigin: true,
      },
      "/messages": {
        target: "http://127.0.0.1:4123",
        changeOrigin: true,
      },
      "/oauth": {
        target: "http://127.0.0.1:4123",
        changeOrigin: true,
      },
    },
  },
});
