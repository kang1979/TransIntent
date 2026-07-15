// Playwright e2e 설정 (O8). MOCK_LLM=1 dev 서버를 자동 기동 — 키 없이 결정적 흐름.
// 단위 게이트(scripts/gates.sh)와 분리: e2e는 `npm run test:e2e` / CI의 별도 job에서 실행.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:3210",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- --port 3210",
    url: "http://localhost:3210",
    env: { MOCK_LLM: "1" },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
