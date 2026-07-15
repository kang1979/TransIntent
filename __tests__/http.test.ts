// http.test.ts — readErrorMessage: 서버 plain text 본문의 안전한 표시용 변환.
import { describe, it, expect } from "vitest";
import { readErrorMessage } from "@/lib/http";

const FALLBACK = "요청에 실패했어요.";

describe("readErrorMessage", () => {
  it("서버 한국어 본문을 그대로 반환", async () => {
    const res = new Response("질문 생성에 실패했습니다.", { status: 502 });
    expect(await readErrorMessage(res, FALLBACK)).toBe("질문 생성에 실패했습니다.");
  });

  it("빈 본문이면 fallback", async () => {
    const res = new Response("", { status: 500 });
    expect(await readErrorMessage(res, FALLBACK)).toBe(FALLBACK);
  });

  it("HTML 본문(프록시 에러 페이지)이면 fallback", async () => {
    const res = new Response("<html><body>502 Bad Gateway</body></html>", { status: 502 });
    expect(await readErrorMessage(res, FALLBACK)).toBe(FALLBACK);
  });

  it("160자 초과는 절단 + 말줄임", async () => {
    const long = "가".repeat(200);
    const res = new Response(long, { status: 400 });
    const msg = await readErrorMessage(res, FALLBACK);
    expect(msg).toBe("가".repeat(160) + "…");
  });

  it("본문 읽기 실패 시 fallback", async () => {
    const res = { text: () => Promise.reject(new Error("boom")) } as unknown as Response;
    expect(await readErrorMessage(res, FALLBACK)).toBe(FALLBACK);
  });
});
