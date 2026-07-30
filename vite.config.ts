import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri 期望前端固定端口，且不要把 src-tauri 纳入 watch（Rust 侧自己重编译）
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/mockups/**"] },
  },
  build: { target: "es2023", emptyOutDir: true },
});
