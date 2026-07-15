// home-input-error.test.tsx — 최초 질문 생성 실패 안내(비-429 포함).
// 수정: 500/502는 서버 본문을, 네트워크 오류는 안내 문구를 warn 배너(role=alert)로 표시.
// 공통: 실패 시 입력 단계 복귀 + 입력 원본 보존(재시도 가능).
// 주의: 반드시 Workspace로 렌더 — start()가 stage를 바꾸면 HomeInput이 언마운트되므로
// 로컬 state 기반 안내는 유실된다(store inputNotice로 살아남는지가 이 테스트의 핵심).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { useSession } from "@/lib/store";
import { Workspace } from "@/components/Workspace/Workspace";

beforeEach(() => {
  localStorage.clear();
  act(() => useSession.getState().reset());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function submitPrompt(value = "제주도 가족여행 일정 짜줘") {
  render(<Workspace />);
  fireEvent.change(screen.getByLabelText("요청 입력"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "메타 프롬프트 생성" }));
}

describe("HomeInput — 질문 생성 실패 안내 (Workspace 경유·재마운트 포함)", () => {
  it("502 + 서버 본문 → warn 배너에 본문 표시 + 입력 단계 복귀 + 원본 보존", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("질문 생성에 실패했습니다.", { status: 502 })),
    );
    submitPrompt();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("질문 생성에 실패했습니다.");
    expect(useSession.getState().stage).toBe("input");
    // 재마운트된 HomeInput이 원본을 복원(재시도 가능)
    expect((screen.getByLabelText("요청 입력") as HTMLTextAreaElement).value).toBe("제주도 가족여행 일정 짜줘");
  });

  it("네트워크 오류(reject) → 네트워크 안내 + 입력 단계 복귀", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    submitPrompt();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("네트워크 오류");
    expect(useSession.getState().stage).toBe("input");
  });

  it("429 → 기존 레이트리밋 문구(회귀 방어)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 429 })));
    submitPrompt();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("요청이 많습니다");
    expect(useSession.getState().stage).toBe("input");
  });

  it("실패 후 재제출하면 안내가 사라지고 정상 진행(inputNotice clear)", async () => {
    const questions = [{ id: "q1", text: "형식?", type: "single", options: ["글"], skipped: false }];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("질문 생성에 실패했습니다.", { status: 502 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify(questions), { status: 200, headers: { "Content-Type": "application/json" } }),
        ),
    );
    submitPrompt();
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "메타 프롬프트 생성" }));
    await waitFor(() => expect(useSession.getState().questions.length).toBe(1));
    expect(useSession.getState().stage).toBe("questions");
    expect(useSession.getState().inputNotice).toBeNull();
  });

  it("성공 시 warn 없이 질문 세팅(회귀 방어)", async () => {
    const questions = [{ id: "q1", text: "형식?", type: "single", options: ["글"], skipped: false }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(questions), { status: 200, headers: { "Content-Type": "application/json" } }),
      ),
    );
    submitPrompt();

    await waitFor(() => expect(useSession.getState().questions.length).toBe(1));
    expect(useSession.getState().stage).toBe("questions");
    expect(useSession.getState().inputNotice).toBeNull();
  });
});
