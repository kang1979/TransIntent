// toast.test.tsx — 공유 Toast store + Toaster 렌더 계약.
// store: variant별 기본 duration, 동일 message 중복 억제, 최대 3개, dismiss.
// Toaster: error→role="alert" / info→role="status", 닫기 버튼, auto-dismiss, 빈 목록이면 DOM 없음.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { useToast, toast } from "@/lib/toast-store";
import { Toaster } from "@/components/common/Toast";

beforeEach(() => {
  useToast.setState({ toasts: [] });
});

describe("toast store", () => {
  it("variant별 기본 duration — info/success 3200ms, error 6000ms", () => {
    toast.info("정보");
    toast.success("성공");
    toast.error("오류");
    const [i, s, e] = useToast.getState().toasts;
    expect(i.variant).toBe("info");
    expect(i.duration).toBe(3200);
    expect(s.variant).toBe("success");
    expect(s.duration).toBe(3200);
    expect(e.variant).toBe("error");
    expect(e.duration).toBe(6000);
  });

  it("동일 message 재요청은 새로 쌓지 않고 shownAt만 갱신(스팸 방지)", () => {
    const id1 = toast.error("저장 실패");
    const before = useToast.getState().toasts[0].shownAt;
    const id2 = toast.error("저장 실패");
    expect(id2).toBe(id1);
    expect(useToast.getState().toasts).toHaveLength(1);
    expect(useToast.getState().toasts[0].shownAt).toBe(before + 1);
  });

  it("동시 최대 3개 — 초과 시 가장 오래된 항목 제거", () => {
    toast.info("1");
    toast.info("2");
    toast.info("3");
    toast.info("4");
    const msgs = useToast.getState().toasts.map((t) => t.message);
    expect(msgs).toEqual(["2", "3", "4"]);
  });

  it("dismiss로 해당 항목만 제거", () => {
    const id = toast.info("지울 것");
    toast.info("남길 것");
    useToast.getState().dismiss(id);
    expect(useToast.getState().toasts.map((t) => t.message)).toEqual(["남길 것"]);
  });
});

describe("Toaster", () => {
  it("빈 목록이면 아무것도 렌더하지 않음(SSR 안전)", () => {
    const { container } = render(<Toaster />);
    expect(container.innerHTML).toBe("");
    expect(document.body.querySelector("[role='status'], [role='alert']")).toBeNull();
  });

  it("error는 role=alert, info는 role=status로 렌더 + 메시지 텍스트 표시", () => {
    render(<Toaster />);
    act(() => {
      toast.error("에러 알림");
      toast.info("정보 알림");
    });
    expect(screen.getByRole("alert").textContent).toContain("에러 알림");
    expect(screen.getByRole("status").textContent).toContain("정보 알림");
  });

  it("닫기 버튼 클릭 시 즉시 dismiss", () => {
    render(<Toaster />);
    act(() => {
      toast.error("닫을 알림");
    });
    fireEvent.click(screen.getByRole("button", { name: "알림 닫기" }));
    expect(useToast.getState().toasts).toHaveLength(0);
  });

  describe("auto-dismiss (fake timers)", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("duration 경과 후 자동 제거", () => {
      render(<Toaster />);
      act(() => {
        toast.info("잠깐 알림");
      });
      expect(useToast.getState().toasts).toHaveLength(1);
      act(() => {
        vi.advanceTimersByTime(3200);
      });
      expect(useToast.getState().toasts).toHaveLength(0);
    });

    it("동일 message 재요청 시 타이머 리셋(연장)", () => {
      render(<Toaster />);
      act(() => {
        toast.info("연장 알림");
      });
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      act(() => {
        toast.info("연장 알림"); // shownAt 갱신 → 타이머 리셋
      });
      act(() => {
        vi.advanceTimersByTime(2000); // 최초 기준으론 4000ms 경과지만 리셋됐으므로 생존
      });
      expect(useToast.getState().toasts).toHaveLength(1);
      act(() => {
        vi.advanceTimersByTime(1200);
      });
      expect(useToast.getState().toasts).toHaveLength(0);
    });
  });
});
