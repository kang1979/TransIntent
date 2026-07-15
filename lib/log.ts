// 서버 에러 로깅 단일출구(운영 MVP — O5). 라우트·라이브러리의 서버측 에러는 전부 이 함수로:
//   구조화 한 줄 JSON(수집기 파싱 가능) + Sentry 전송(SENTRY_DSN 없으면 no-op, lib/sentry.ts).
// usage 관측(lib/llm/log.ts:logLLM — 토큰·지연·캐시)과는 수집 채널을 분리한다(kind:"error" vs kind:"llm").
import { captureError } from "@/lib/sentry";

type ErrorExtra = Record<string, unknown> & { level?: "error" | "warn" };

/**
 * 서버 에러 기록. scope는 발생 지점(예: "generate" | "questions" | "ratelimit").
 * fail-silent 계약: 이 함수는 어떤 입력에도 throw 하지 않는다 — 호출부가 라우트의 catch 블록이라
 * 로깅 실패가 에러 응답 경로를 오염시키면 안 된다.
 */
export function logError(scope: string, err: unknown, extra?: ErrorExtra): void {
  try {
    const { level = "error", ...rest } = extra ?? {};
    const message = err instanceof Error ? err.message : String(err);
    // 스택은 상위 5줄만 — 한 줄 JSON 로그가 수집기 한도를 넘지 않게.
    const stack = err instanceof Error ? err.stack?.split("\n").slice(0, 5).join("\n") : undefined;
    const base = { kind: "error", level, scope, message, ...(stack ? { stack } : {}) };
    let line: string;
    try {
      line = JSON.stringify({ ...base, ...rest });
    } catch {
      line = JSON.stringify({ ...base, extraDropped: true }); // extra 직렬화 불가(순환참조 등) — extra만 버림
    }
    if (level === "warn") console.warn(line);
    else console.error(line);
    captureError(scope, err, level === "warn" ? "warning" : "error", rest);
  } catch {
    // fail-silent — 본 기능을 막지 않는다.
  }
}
