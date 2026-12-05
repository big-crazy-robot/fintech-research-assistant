import { defineConfig } from "astro/config";

// The page is built to static files (dist/) that the FastAPI backend serves at "/".
// `npm run dev` serves it with hot reload instead and forwards API calls to the backend.
export default defineConfig({
  vite: {
    server: {
      proxy: { "/api": "http://127.0.0.1:8000" },
    },
  },
});
