import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// BASE_PATH: "/" on a custom (sub)domain, "/<repo>/" on <user>.github.io/<repo>/. Set by the deploy workflow.
export default defineConfig({
  base: process.env.BASE_PATH || "/",
  plugins: [react(), tailwindcss()],
});
