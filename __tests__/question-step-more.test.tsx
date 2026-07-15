// question-step-more.test.tsx — "질문 더 받기" 무음 실패 방지.
// 수정: 비-ok 응답은 서버 본문을 토스트로, 네트워크 오류는 안내 토스트. 기존 질문·버튼 상태 보존.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import type { Question } from "@/types";
import { useSession } from "@/lib/store";
import { useToast } from "@/lib/toast-store";
import { QuestionStep } from "@/components/Workspace/QuestionStep";

const QUESTIONS: Question[] = [
  { id: "q1", text: "어떤 형식으로 만들까요?", type: "single", options: ["글", "표"], skipped: false },
];

beforeEach(() => {
  localStorage.clear();
  act(() => useSession.getState().reset());
  act(() =>
    useSession.setState({
      stage: "questions",
      originalPrompt: "테스트 프롬프트",
      questions: QUESTIONS,
      loadingQuestions: false,
    }),
  );
  useToast.setState({ toasts: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const moreBtn = () => screen.getByRole("button", { name: "질문 더 받기" }) as HTMLButtonElement;

describe("QuestionStep — 질문 더 받기 실패", () => {
  it("502 + 서버 본문 → 본문 그대로 에러 토스트, 기존 질문 불변, 버튼 재활성", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("질문 생성에 실패했습니다.", { status: 502 })),
    );
    render(<QuestionStep />);
    fireEvent.click(moreBtn());

    await waitFor(() => {
      expect(useToast.getState().toasts).toHaveLength(1);
    });
    const t = useToast.getState().toasts[0];
    expect(t.variant).toBe("error");
    expect(t.message).toBe("질문 생성에 실패했습니다.");
    expect(useSession.getState().questions).toEqual(QUESTIONS);
    await waitFor(() => expect(moreBtn().disabled).toBe(false));
  });

  it("네트워크 오류(reject) → 네트워크 안내 토스트, 버튼 재활성", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    render(<QuestionStep />);
    fireEvent.click(moreBtn());

    await waitFor(() => {
      expect(useToast.getState().toasts).toHaveLength(1);
    });
    expect(useToast.getState().toasts[0].message).toContain("네트워크 오류");
    expect(useSession.getState().questions).toEqual(QUESTIONS);
    await waitFor(() => expect(moreBtn().disabled).toBe(false));
  });

  it("성공 시 토스트 없이 질문 추가(회귀 방어)", async () => {
    const extra: Question[] = [{ id: "q2", text: "누가 읽나요?", type: "short", skipped: false }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(extra), { status: 200, headers: { "Content-Type": "application/json" } }),
      ),
    );
    render(<QuestionStep />);
    fireEvent.click(moreBtn());

    await waitFor(() => expect(useSession.getState().questions.length).toBe(2));
    expect(useToast.getState().toasts).toHaveLength(0);
  });
});
