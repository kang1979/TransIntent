// app-error.test.tsx — 전역 ErrorBoundary(app/error.tsx) 렌더 계약.
// role="alert" + 복구(reset) 버튼 + error.message 미노출(내부 정보 보호).
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ErrorPage from "@/app/error";

describe("app/error.tsx", () => {
  it("role=alert 카드 + 한국어 안내 문구 렌더", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ErrorPage error={new Error("internal detail")} reset={() => {}} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("문제가 발생했어요");
    expect(alert.textContent).toContain("다시 시도");
  });

  it("'다시 시도' 클릭 → reset 1회 호출", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reset = vi.fn();
    render(<ErrorPage error={new Error("boom")} reset={reset} />);
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("error.message는 노출하지 않고 digest만 표기", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("secret stack info"), { digest: "abc123" });
    render(<ErrorPage error={err} reset={() => {}} />);
    expect(screen.getByRole("alert").textContent).not.toContain("secret stack info");
    expect(screen.getByRole("alert").textContent).toContain("abc123");
  });
});
