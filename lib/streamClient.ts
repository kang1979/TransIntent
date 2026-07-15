// 클라이언트 스트림 소비 (ARCH §4-B). fetch → reader 루프 → TextDecoder 누적.
// 델타마다 onDelta(누적 전체). abort 시 부분결과 보존. 429 → RateLimitError.
import type { ContextItem, Message, QualityMode } from "@/types";

export class RateLimitError extends Error {
  retryAfter: number;
  constructor(retryAfter: number, message = "요청이 많습니다. 잠시 후 다시 시도해 주세요.") {
    super(message);
    this.name = "RateLimitError";
    this.retryAfter = retryAfter;
  }
}

export type GeneratePayload = {
  contexts: ContextItem[];
  messages: Message[];
  lang: "ko" | "en";
  mode?: QualityMode; // 생성 품질 모드(미지정 시 서버 기본 fast)
  target?: string; // 타깃 플랫폼(설정 기본 AI 챗). 서버가 검증·중립 강등.
};

export type StreamResult = {
  text: string; // 누적된 전체(부분 포함)
  aborted: boolean;
  error?: string;
};

// 유휴(청크 간) 타임아웃 — 서버가 연결만 열고 바이트를 침묵하면 reader.read()가 영원히 pending →
// "생성 중…" 무한 로딩(hang). 마지막 델타 이후 이 시간 동안 무응답이면 중단(부분결과는 보존).
// 전체 타임아웃이 아닌 청크 간격 기준 → 긴 정상 생성(Pro 300초 상한)을 오탐하지 않는다.
const IDLE_TIMEOUT_MS = 45_000;

/**
 * /api/generate 스트림을 소비한다.
 * - onDelta는 매 청크 후 "누적 전체 텍스트"를 받는다(부분 마크다운 렌더 금지 → 누적만 전달).
 * - signal.abort() 시 지금까지의 부분결과를 {aborted:true}로 보존 반환.
 * - 유휴 타임아웃 초과 시 부분결과를 {error}로 보존 반환(무한 로딩 방지, ResultView가 이어받아 재생성 제안).
 */
export async function generateStream(
  payload: GeneratePayload,
  opts: { signal?: AbortSignal; onDelta: (fullText: string) => void; idleTimeoutMs?: number },
): Promise<StreamResult> {
  const idleMs = opts.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  let acc = "";
  try {
    const res = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: opts.signal,
    });

    if (res.status === 429) {
      // 서버가 사유별 메시지를 본문에 담는다(예: 일일 쿼터 초과). 읽어서 그대로 전달.
      const msg = await res.text().catch(() => "");
      throw new RateLimitError(Number(res.headers.get("Retry-After") ?? "5"), msg || undefined);
    }
    if (!res.ok || !res.body) {
      const msg = await res.text().catch(() => "");
      throw new Error(msg || `요청 실패 (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      // 유휴 타임아웃: read()와 타이머를 race — 청크 사이 무응답이 idleMs를 넘으면 중단.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), idleMs);
      });
      let result: ReadableStreamReadResult<Uint8Array> | "timeout";
      try {
        result = await Promise.race([reader.read(), idle]);
      } finally {
        clearTimeout(timer);
      }
      if (result === "timeout") {
        await reader.cancel().catch(() => {}); // 상류 연결 정리(실패 삼킴)
        return { text: acc, aborted: false, error: "응답이 지연돼 중단했어요. 이어서 다시 생성해 주세요." };
      }
      const { done, value } = result;
      if (done) break;
      acc += decoder.decode(value, { stream: true });
      opts.onDelta(acc);
    }
    acc += decoder.decode(); // flush
    opts.onDelta(acc);
    return { text: acc, aborted: false };
  } catch (err) {
    if (opts.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
      return { text: acc, aborted: true }; // 부분결과 보존
    }
    if (err instanceof RateLimitError) throw err;
    return { text: acc, aborted: false, error: err instanceof Error ? err.message : String(err) };
  }
}
