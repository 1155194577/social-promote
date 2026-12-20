import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.id?.includes("/node_modules/@mui/") && warning.message.includes('"use client"')) return;
        warn(warning);
      },
    },
  },
});
