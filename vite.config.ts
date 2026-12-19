import { defineConfig, loadEnv } from "vite";
import { createPhotoApiPlugin } from "./server/photo-api.mjs";
import { createAssistantApiPlugin } from "./server/assistant-api.mjs";

// 团队模型 Key 只进入 Vite 服务端中间件，不通过客户端环境变量或 define 暴露。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "DEEPSEEK_");
  return {
    base: "./",
    plugins: [
      createPhotoApiPlugin({ apiKey: env.DEEPSEEK_API_KEY }),
      createAssistantApiPlugin({ apiKey: env.DEEPSEEK_API_KEY }),
    ],
    build: {
      outDir: "dist",
      sourcemap: false,
    },
  };
});
