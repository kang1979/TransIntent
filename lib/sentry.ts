// Sentry 경량 어댑터 — SDK 의존성 없이 envelope 엔드포인트로 직접 전송.
// 불변식:
//   - SENTRY_DSN 미설정 시 완전 no-op(로컬·CI·MOCK_LLM에서 게이트 green — lib/ratelimit.ts enabled() 패턴).
//   - fail-silent: 전송·직렬화 실패가 본 기능(생성/질문)을 막지 않는다(전 구간 try/catch + catch 삼킴).
//   - 지연 파싱: import 시점에 아무것도 인스턴스화하지 않는다(lib/llm/client.ts:getClient() 패턴).
// SDK(@sentry/nextjs) 미도입 이유: 빌드 훅·config 무게 대비 현재 필요(서버 에러 캡처)엔 이걸로 충분.
// 추후 SDK 전환 시 이 파일 내부만 교체하면 된다(호출부는 lib/log.ts 단일출구).
import { after } from "next/server";

type SentryLevel = "error" | "warning";

/** DSN(`https://<publicKey>@<host>/<projectId>`) → envelope 엔드포인트. 형식 불일치면 null(no-op). */
function parseDsn(dsn: string): { endpoint: string } | null {
  const m = /^(https?):\/\/[^@]+@([^/]+)\/(\w+)$/.exec(dsn.trim());
  if (!m) return null;
  return { endpoint: `${m[1]}://${m[2]}/api/${m[3]}/envelope/` };
}

// DSN이 설정돼 있는데 파싱에 실패하면 조용한 no-op이 이벤트 유실로 이어진다 — 1회만 경고(진단성).
let warnedBadDsn = false;

/**
 * 에러 이벤트 1건 전송. DSN 없으면 no-op. 호출부는 lib/log.ts:logError 단일출구뿐.
 * 응답을 지연시키지 않는다 — Vercel에서는 next `after`로 응답 이후 전송 완료를 보장하고
 * (fire-and-forget만으로는 함수 동결 시 이벤트 유실), 요청 컨텍스트 밖(테스트 등)에선 직접 발사.
 */
export function captureError(scope: string, err: unknown, level: SentryLevel, extra?: Record<string, unknown>): void {
  try {
    const dsn = process.env.SENTRY_DSN;
    if (!dsn) return;
    const parsed = parseDsn(dsn);
    if (!parsed) {
      if (!warnedBadDsn) {
        warnedBadDsn = true;
        console.warn(JSON.stringify({ kind: "error", level: "warn", scope: "sentry", message: "SENTRY_DSN 파싱 실패 — 전송 no-op" }));
      }
      return;
    }

    const eventId = crypto.randomUUID().replace(/-/g, "");
    const timestamp = new Date().toISOString();
    const event = {
      event_id: eventId,
      timestamp,
      platform: "node" as const,
      level,
      tags: { scope },
      exception: {
        values: [
          {
            type: err instanceof Error ? err.name : "Error",
            value: err instanceof Error ? err.message : String(err),
          },
        ],
      },
      ...(extra && Object.keys(extra).length > 0 ? { extra } : {}),
    };
    // extra에 직렬화 불가 값(순환참조 등)이 와도 이벤트 자체는 살린다(extra만 강등).
    let payload: string;
    try {
      payload = JSON.stringify(event);
    } catch {
      payload = JSON.stringify({ ...event, extra: { serialization: "failed" } });
    }
    // envelope = 헤더 줄 + 아이템 헤더 줄 + 페이로드 줄 (개행 구분). 인증은 헤더의 dsn으로.
    const envelope = `${JSON.stringify({ event_id: eventId, dsn, sent_at: timestamp })}\n${JSON.stringify({ type: "event" })}\n${payload}\n`;
    const send = () =>
      fetch(parsed.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-sentry-envelope" },
        body: envelope,
      }).catch(() => {
        // fail-silent — 수집기 장애는 삼킨다.
      });
    try {
      after(send); // 응답 이후 수명 연장(waitUntil) — 응답 지연 없이 전송 완료 보장
    } catch {
      void send(); // 요청 컨텍스트 밖(단위테스트·스크립트) — 직접 발사
    }
  } catch {
    // fail-silent — 로깅 어댑터는 어떤 경우에도 throw 하지 않는다.
  }
}
