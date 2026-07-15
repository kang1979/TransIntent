import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { logError } from "@/lib/log";

// O5 에러 모니터링 — logError 단일출구 계약:
//   구조화 한 줄 JSON + Sentry envelope 전송(SENTRY_DSN 없으면 no-op, 실패는 fail-silent).

const OLD_ENV = process.env;
const fetchMock = vi.fn();

beforeEach(() => {
  process.env = { ...OLD_ENV };
  delete process.env.SENTRY_DSN;
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = OLD_ENV;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function lastJson(spy: unknown): Record<string, unknown> {
  const calls = (spy as ReturnType<typeof vi.spyOn>).mock.calls;
  return JSON.parse(String(calls[calls.length - 1]![0]));
}

describe("logError — 구조화 로그", () => {
  it("한 줄 JSON(kind:error, scope, message, extra)으로 console.error 출력", () => {
    logError("generate", new Error("boom"), { requestId: "r1", phase: "draft" });
    const rec = lastJson(console.error);
    expect(rec).toMatchObject({ kind: "error", level: "error", scope: "generate", message: "boom", requestId: "r1", phase: "draft" });
    expect(String(rec.stack)).toContain("boom"); // Error면 스택 요약 포함
  });

  it("Error가 아닌 값도 message로 직렬화(스택 없음)", () => {
    logError("questions", "문자열 에러");
    const rec = lastJson(console.error);
    expect(rec.message).toBe("문자열 에러");
    expect(rec.stack).toBeUndefined();
  });

  it("level:warn이면 console.warn으로 출력(level은 extra에서 분리)", () => {
    logError("ratelimit", new Error("redis down"), { level: "warn", limiter: "quota" });
    expect(console.error).not.toHaveBeenCalled();
    const rec = lastJson(console.warn);
    expect(rec).toMatchObject({ kind: "error", level: "warn", scope: "ratelimit", message: "redis down" });
  });

  it("스택은 상위 5줄로 절단(수집기 한 줄 한도 보호)", () => {
    const err = new Error("deep");
    err.stack = Array.from({ length: 20 }, (_, i) => `line${i}`).join("\n");
    logError("generate", err);
    expect(String(lastJson(console.error).stack).split("\n")).toHaveLength(5);
  });
});

describe("logError — Sentry 어댑터", () => {
  it("SENTRY_DSN 없으면 전송하지 않음(no-op)", () => {
    logError("generate", new Error("boom"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("DSN 형식이 잘못되면 전송하지 않음(no-op) + 1회 경고(조용한 유실 방지)", () => {
    process.env.SENTRY_DSN = "not-a-dsn";
    logError("generate", new Error("boom"));
    expect(fetchMock).not.toHaveBeenCalled();
    // 파싱 실패 경고(모듈 수명 1회) — scope:"sentry" 진단 라인
    const warned = (console.warn as ReturnType<typeof vi.fn>).mock.calls.some((c) => String(c[0]).includes('"scope":"sentry"'));
    expect(warned).toBe(true);
  });

  it("DSN 있으면 envelope 엔드포인트로 이벤트 POST", () => {
    process.env.SENTRY_DSN = "https://abc123@o42.ingest.sentry.io/999";
    logError("generate", new Error("boom"), { requestId: "r1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://o42.ingest.sentry.io/api/999/envelope/");
    expect(init.method).toBe("POST");
    // envelope = 헤더 + 아이템 헤더 + 이벤트 (개행 3줄)
    const lines = String(init.body).trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    const header = JSON.parse(lines[0]!);
    expect(header.dsn).toBe(process.env.SENTRY_DSN);
    expect(JSON.parse(lines[1]!)).toEqual({ type: "event" });
    const event = JSON.parse(lines[2]!);
    expect(header.event_id).toBe(event.event_id); // envelope 헤더에도 event_id(스펙 권고)
    expect(event.level).toBe("error");
    expect(event.tags).toEqual({ scope: "generate" });
    expect(event.exception.values[0]).toMatchObject({ type: "Error", value: "boom" });
    expect(event.extra).toEqual({ requestId: "r1" }); // level은 extra에 포함되지 않음
  });

  it("level:warn은 Sentry warning으로 매핑(level은 extra에 미포함)", () => {
    process.env.SENTRY_DSN = "https://abc123@o42.ingest.sentry.io/999";
    logError("ratelimit", new Error("redis down"), { level: "warn", limiter: "rl" });
    const event = JSON.parse(String(fetchMock.mock.calls[0]![1].body).trimEnd().split("\n")[2]!);
    expect(event.level).toBe("warning");
    expect(event.extra).toEqual({ limiter: "rl" });
  });

  it("직렬화 불가 extra(순환참조)여도 throw 없이 기록·전송(fail-silent 계약)", () => {
    process.env.SENTRY_DSN = "https://abc123@o42.ingest.sentry.io/999";
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => logError("generate", new Error("boom"), { circular })).not.toThrow();
    // 콘솔: extra만 버리고 기록은 남긴다
    const rec = lastJson(console.error);
    expect(rec).toMatchObject({ kind: "error", scope: "generate", message: "boom", extraDropped: true });
    // Sentry: 이벤트는 살리고 extra만 강등
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const event = JSON.parse(String(fetchMock.mock.calls[0]![1].body).trimEnd().split("\n")[2]!);
    expect(event.extra).toEqual({ serialization: "failed" });
  });

  it("전송 실패(fetch reject)여도 throw 하지 않음(fail-silent)", async () => {
    process.env.SENTRY_DSN = "https://abc123@o42.ingest.sentry.io/999";
    fetchMock.mockRejectedValue(new Error("network"));
    expect(() => logError("generate", new Error("boom"))).not.toThrow();
    await new Promise((r) => setTimeout(r, 0)); // rejection 소화 대기 — unhandled rejection 없어야 함
  });

  it("fetch가 동기 throw 하는 환경에서도 삼킨다", () => {
    process.env.SENTRY_DSN = "https://abc123@o42.ingest.sentry.io/999";
    fetchMock.mockImplementation(() => {
      throw new Error("sync boom");
    });
    expect(() => logError("generate", new Error("boom"))).not.toThrow();
  });
});
