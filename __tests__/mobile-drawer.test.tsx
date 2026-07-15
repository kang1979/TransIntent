// mobile-drawer.test.tsx — MobileDrawer(모달 패턴) + AppShell 드로어 트리거 스모크 검증
// 버튼 노출은 CSS-only(미디어쿼리)라 jsdom에서 matchMedia mock 없이 클릭 가능.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

beforeEach(() => localStorage.clear());

describe("MobileDrawer — 모달 패턴", () => {
  it("role=dialog + aria-modal + aria-label 존재", async () => {
    const { MobileDrawer } = await import("@/components/AppShell/MobileDrawer");
    render(
      <MobileDrawer side="left" label="테스트 드로어" onClose={() => {}}>
        <p>내용</p>
      </MobileDrawer>
    );
    const dialog = screen.getByRole("dialog", { name: "테스트 드로어" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("ESC 키로 onClose 호출", async () => {
    const { MobileDrawer } = await import("@/components/AppShell/MobileDrawer");
    const onClose = vi.fn();
    render(
      <MobileDrawer side="left" label="테스트 드로어" onClose={onClose}>
        <p>내용</p>
      </MobileDrawer>
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("오버레이 클릭은 onClose 호출, 패널 내부 클릭은 미호출", async () => {
    const { MobileDrawer } = await import("@/components/AppShell/MobileDrawer");
    const onClose = vi.fn();
    render(
      <MobileDrawer side="right" label="테스트 드로어" onClose={onClose}>
        <p>내용</p>
      </MobileDrawer>
    );
    fireEvent.click(screen.getByText("내용"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("dialog", { name: "테스트 드로어" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("열리면 닫기 버튼에 초기 포커스, 언마운트 시 이전 포커스 복귀", async () => {
    const { MobileDrawer } = await import("@/components/AppShell/MobileDrawer");
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <MobileDrawer side="left" label="테스트 드로어" onClose={() => {}}>
        <p>내용</p>
      </MobileDrawer>
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "테스트 드로어 닫기" }));

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});

describe("AppShell — 드로어 트리거", () => {
  it("'메뉴 열기' 클릭 → 사이드바 드로어(dialog) 출현, 닫기 → 소멸", async () => {
    const { AppShell } = await import("@/components/AppShell/AppShell");
    render(
      <AppShell sidebar={<nav>사이드바 내용</nav>}>
        <div>본문</div>
      </AppShell>
    );
    expect(screen.queryByRole("dialog", { name: "히스토리 및 내비게이션" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "메뉴 열기" }));
    expect(screen.getByRole("dialog", { name: "히스토리 및 내비게이션" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "히스토리 및 내비게이션 닫기" }));
    expect(screen.queryByRole("dialog", { name: "히스토리 및 내비게이션" })).toBeNull();
  });

  it("contextPanel 미전달 시 '맥락 패널 열기' 버튼 부재", async () => {
    const { AppShell } = await import("@/components/AppShell/AppShell");
    render(
      <AppShell sidebar={<nav>사이드바</nav>}>
        <div>본문</div>
      </AppShell>
    );
    expect(screen.queryByRole("button", { name: "맥락 패널 열기" })).toBeNull();
  });

  it("contextPanel 전달 시 '맥락 패널 열기' → 맥락 드로어 출현", async () => {
    const { AppShell } = await import("@/components/AppShell/AppShell");
    render(
      <AppShell sidebar={<nav>사이드바</nav>} contextPanel={<div>맥락 내용</div>}>
        <div>본문</div>
      </AppShell>
    );
    fireEvent.click(screen.getByRole("button", { name: "맥락 패널 열기" }));
    expect(screen.getByRole("dialog", { name: "적용된 맥락" })).toBeTruthy();
  });

  it("stage 전환 시 드로어 자동 닫힘", async () => {
    const { AppShell } = await import("@/components/AppShell/AppShell");
    const { useSession } = await import("@/lib/store");
    act(() => useSession.setState({ stage: "input" }));

    render(
      <AppShell sidebar={<nav>사이드바</nav>}>
        <div>본문</div>
      </AppShell>
    );
    fireEvent.click(screen.getByRole("button", { name: "메뉴 열기" }));
    expect(screen.getByRole("dialog", { name: "히스토리 및 내비게이션" })).toBeTruthy();

    act(() => useSession.setState({ stage: "explore" }));
    expect(screen.queryByRole("dialog", { name: "히스토리 및 내비게이션" })).toBeNull();
  });
});
