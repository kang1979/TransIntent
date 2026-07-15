// context-panel.test.tsx — "적용된 맥락" 직접 추가 → "변경사항으로 다시 생성" 활성/작동 회귀 방어.
// 버그: 결과 화면(S3)에서 하단 입력에 값만 치고 "+"를 안 눌러도 버튼이 안 켜지고,
//       설령 값을 쳐도 disabled 버튼은 클릭이 안 먹어 교착.
// 수정: (a) canRegen에 대기 draft 포함 → 입력 즉시 버튼 활성,
//       (b) handleRegen이 클릭 시 대기 draft를 먼저 확정한 뒤 재생성.
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

beforeEach(() => {
  localStorage.clear();
});

async function renderPanelAtResult() {
  const { useSession } = await import("@/lib/store");
  const { ContextPanel } = await import("@/components/ContextPanel/ContextPanel");
  // 생성 직후 상태: 결과 있음 + dirty=false(markGenerated 후) → 버튼 초기 비활성.
  act(() => useSession.getState().reset());
  act(() =>
    useSession.setState({ stage: "result", metaPrompt: "메타 프롬프트 본문", contextsDirty: false }),
  );
  render(<ContextPanel />);
  return useSession;
}

const regenBtn = () =>
  screen.getByRole("button", { name: /변경사항으로 다시 생성/ }) as HTMLButtonElement;
const addInput = () => screen.getByLabelText("맥락 직접 추가") as HTMLInputElement;
const plusBtn = () => screen.getByRole("button", { name: "맥락 추가" });

describe("ContextPanel — 직접 추가 → 다시 생성 버튼", () => {
  it("결과 화면 초기엔 버튼 비활성(변경·입력 없음)", async () => {
    await renderPanelAtResult();
    expect(regenBtn().disabled).toBe(true);
  });

  it("값 입력만으로 버튼 활성('+' 확정 전에도)", async () => {
    await renderPanelAtResult();
    fireEvent.change(addInput(), { target: { value: "밥 먹기" } });
    expect(regenBtn().disabled).toBe(false);
  });

  it("값 입력 후 '+' 없이 '다시 생성' 직행 → draft 자동 확정 + 재생성 신호", async () => {
    const useSession = await renderPanelAtResult();
    fireEvent.change(addInput(), { target: { value: "밥 먹기" } });
    const before = useSession.getState().regenSignal;
    fireEvent.click(regenBtn()); // "+" 안 누르고 바로 재생성

    expect(useSession.getState().contexts.some((c) => c.value === "밥 먹기")).toBe(true);
    expect(addInput().value).toBe(""); // 확정되며 입력 비워짐
    expect(useSession.getState().regenSignal).toBe(before + 1);
  });

  it("'+' 클릭 경로: 맥락 확정 + 버튼 활성, 이후 클릭 시 재생성", async () => {
    const useSession = await renderPanelAtResult();
    fireEvent.change(addInput(), { target: { value: "예산: 3만원" } });
    fireEvent.click(plusBtn());

    // "레이블: 값" 분리 규칙 적용
    expect(useSession.getState().contexts.some((c) => c.label === "예산" && c.value === "3만원")).toBe(true);
    expect(regenBtn().disabled).toBe(false); // dirty → 활성 유지

    const before = useSession.getState().regenSignal;
    fireEvent.click(regenBtn());
    expect(useSession.getState().regenSignal).toBe(before + 1);
  });

  it("빈/공백 입력은 버튼 비활성 유지(맥락 미추가)", async () => {
    const useSession = await renderPanelAtResult();
    fireEvent.change(addInput(), { target: { value: "   " } });
    expect(regenBtn().disabled).toBe(true);
    fireEvent.click(regenBtn()); // 눌러도 무해
    expect(useSession.getState().contexts).toHaveLength(0);
    expect(useSession.getState().regenSignal).toBe(0);
  });

  it("결과 단계가 아니면(질문 단계) 입력이 있어도 버튼 비활성", async () => {
    const { useSession } = await import("@/lib/store");
    const { ContextPanel } = await import("@/components/ContextPanel/ContextPanel");
    act(() => useSession.getState().reset());
    act(() => useSession.setState({ stage: "questions" }));
    render(<ContextPanel />);
    fireEvent.change(addInput(), { target: { value: "밥 먹기" } });
    expect(regenBtn().disabled).toBe(true);
  });
});
