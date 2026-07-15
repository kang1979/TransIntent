// 핵심 흐름 e2e (O8, MOCK_LLM 결정적): 입력 → 질문 답변 → 메타 프롬프트 생성(스트리밍) → 복사.
// 부가: 모바일 뷰포트 드로어 스모크(반응형 회귀 방어).
import { test, expect } from "@playwright/test";

test("핵심 흐름: 입력 → 질문 → 생성 → 복사", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");

  // S1 입력 — 한 줄 요청 후 전송
  const input = page.locator("textarea").first();
  await expect(input).toBeVisible();
  await input.fill("마케팅 이메일 초안 작성해줘");
  await page.keyboard.press("Enter");

  // S2 질문 — "한 번에" 모드로 전환(자동 진행 타이밍 의존 제거).
  // 첫 옵션 하나만 답하고 생성 — 건너뛴 질문은 기본값 처리되는 사양(FR-2) 활용.
  await page.getByRole("button", { name: "한 번에" }).click();
  const firstOption = page.locator('[role="radio"], [role="checkbox"]').first();
  await firstOption.waitFor({ state: "visible", timeout: 10_000 });
  await firstOption.click();
  await page.getByRole("button", { name: "메타 프롬프트 생성" }).click();

  // S3 결과 — mock 스트리밍 완료 후 메타 프롬프트 표시
  await expect(page.getByText("생성된 메타 프롬프트")).toBeVisible({ timeout: 30_000 });

  // 복사 — 클립보드에 실제 내용이 들어갔는지 확인
  const copyBtn = page.getByRole("button", { name: "복사", exact: true }).first();
  await expect(copyBtn).toBeVisible({ timeout: 30_000 });
  await copyBtn.click();
  await expect(page.getByRole("button", { name: /복사됨/ }).first()).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard.length).toBeGreaterThan(20);

  // 맥락 직접 추가 → "변경사항으로 다시 생성" 활성 → 재생성(v2 누적)
  // 핵심: 값만 치면 버튼이 활성화되고, "+"를 안 눌러도 클릭 시 draft가 확정된다.
  const regen = page.getByRole("button", { name: "변경사항으로 다시 생성" });
  await expect(regen).toBeDisabled(); // 변경·입력 전엔 비활성
  const addInput = page.getByLabel("맥락 직접 추가");
  await addInput.fill("밥 먹기");
  await expect(regen).toBeEnabled(); // 입력만으로 활성
  await regen.click(); // "+" 없이 직행 → draft 자동 확정 후 재생성
  // 재생성 완료 시 v2 버전 칩 출현
  await expect(page.getByRole("button", { name: "v2" })).toBeVisible({ timeout: 30_000 });
});

test("모바일(375px): 햄버거 → 사이드바 드로어 열림/닫힘", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");

  await page.getByRole("button", { name: "메뉴 열기" }).click();
  const drawer = page.getByRole("dialog", { name: "히스토리 및 내비게이션" });
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  // 가로 스크롤 없음(모바일 레이아웃 회귀 방어)
  const hasHScroll = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(hasHScroll).toBe(false);
});
