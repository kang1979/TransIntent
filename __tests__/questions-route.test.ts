// /api/questions 라우트 단위테스트 — 목 분기에서 진입부 순서·검증 분기를 검증.
// 키 없이 동작(MOCK_LLM 경로). generate-route.test.ts를 미러링.
// 레이트리밋·일일쿼터는 Upstash env가 없으면 no-op이므로 목 경로만 남는다.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { POST } from "@/app/api/questions/route";
import type { Question } from "@/types";

function reqWith(body: unknown): Request {
  return new Request("http://localhost/api/questions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// 잘못된 JSON 본문(파싱 실패 경로)용 — body를 유효하지 않은 JSON 문자열로.
function rawReq(raw: string): Request {
  return new Request("http://localhost/api/questions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw,
  });
}

beforeEach(() => {
  // 목 경로 보장(키가 환경에 있어도 결정적 목 사용).
  vi.stubEnv("MOCK_LLM", "1");
});

describe("POST /api/questions (목 분기)", () => {
  it("정상 요청 → 200 + Question[] JSON", async () => {
    const res = await POST(reqWith({ prompt: "제주 여행 일정 짜줘", lang: "ko" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const questions = (await res.json()) as Question[];
    expect(Array.isArray(questions)).toBe(true);
    expect(questions.length).toBeGreaterThan(0);
    expect(questions.length).toBeLessThanOrEqual(5); // 목은 최대 5개
    // 각 질문의 필수 필드 계약
    for (const q of questions) {
      expect(typeof q.id).toBe("string");
      expect(typeof q.text).toBe("string");
      expect(["single", "multi", "short"]).toContain(q.type);
    }
  });

  it("lang 기본값은 ko (미지정 시)", async () => {
    const res = await POST(reqWith({ prompt: "간단한 요청" }));
    expect(res.status).toBe(200);
    const questions = (await res.json()) as Question[];
    // 목 질문은 한국어 텍스트 — 기본 lang=ko 경로가 정상 동작함을 스모크로 확인
    expect(questions.length).toBeGreaterThan(0);
  });

  it("preset은 도메인 특화 질문을 상위에 배치", async () => {
    const base = (await (await POST(reqWith({ prompt: "글 써줘" }))).json()) as Question[];
    const coding = (await (
      await POST(reqWith({ prompt: "코드 짜줘", preset: "coding" }))
    ).json()) as Question[];
    // preset 질문 id는 `q-coding-*` 프리픽스를 가진다(mock.ts 규약)
    expect(coding.some((q) => q.id.startsWith("q-coding-"))).toBe(true);
    expect(base.every((q) => q.id.startsWith("q-base-"))).toBe(true);
  });

  it("exclude는 해당 질문을 결과에서 제외('질문 더 받기')", async () => {
    const first = (await (await POST(reqWith({ prompt: "요청" }))).json()) as Question[];
    const excludeId = first[0].id;
    const second = (await (
      await POST(reqWith({ prompt: "요청", exclude: [excludeId] }))
    ).json()) as Question[];
    expect(second.some((q) => q.id === excludeId)).toBe(false);
  });

  it("빈 prompt는 400 (진입부 ② 빈 입력 차단)", async () => {
    const res = await POST(reqWith({ prompt: "", lang: "ko" }));
    expect(res.status).toBe(400);
  });

  it("prompt 2000자 초과는 400 (과단 입력 차단)", async () => {
    const res = await POST(reqWith({ prompt: "가".repeat(2001), lang: "ko" }));
    expect(res.status).toBe(400);
  });

  it("prompt 누락은 400", async () => {
    const res = await POST(reqWith({ lang: "ko" }));
    expect(res.status).toBe(400);
  });

  it("잘못된 preset 값은 400 (enum 위반)", async () => {
    const res = await POST(reqWith({ prompt: "요청", preset: "unknown" }));
    expect(res.status).toBe(400);
  });

  it("잘못된 JSON 본문은 400 (파싱 실패)", async () => {
    const res = await POST(rawReq("{not json"));
    expect(res.status).toBe(400);
  });
});
