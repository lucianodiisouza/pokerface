import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In dev, proxy the REST API and WebSocket to the backend so the client can
// always talk to the same origin (`/api`, `/ws`), in dev and production alike.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
      "/ws": {
        target: "http://localhost:3000",
        ws: true,
      },
    },
  },
});
