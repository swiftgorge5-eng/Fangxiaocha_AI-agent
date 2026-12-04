import { defineConfig, type Plugin } from "vite";
import { serveSpatialCoordsArtifact } from "./tools/coords/vite-plugin.mjs";

// 界面是队友的单文件前端拆分出来的 vanilla 模块，不再需要 React 插件。
export default defineConfig({
  base: "./",
  plugins: [serveSpatialCoordsArtifact() as Plugin],
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
