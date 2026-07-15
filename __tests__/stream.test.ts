// lib/llm/stream.ts (toMetaStream) 단위테스트.
// 페이크 Stream<ChatCompletionChunk>(async iterable + controller.abort)로
// 델타만 흐르는지·usage 집계·취소 위임을 검증(§3 원시 SSE 비노출 계약).
// engine.test.ts와 동일하게 OpenAI 타입 전체를 흉내내지 않고 최소 모양만 만든 뒤
// 스트림 전체를 한 번만 캐스트한다(필드별 any 금지).
import { describe, it, expect, vi } from "vitest";
import { toMetaStream } from "@/lib/llm/stream";
import type { Stream } from "openai/streaming";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

// 테스트가 만드는 부분만 담는 최소 chunk 모양.
type FakeChunk = {
  model?: string;
  choices: { index: number; delta: { content?: string }; finish_reason?: string }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens: number };
  };
};

// OpenAI Stream 모양을 최소 구현: async iterable + controller.abort().
function fakeStream(chunks: FakeChunk[], onAbort = vi.fn()): Stream<ChatCompletionChunk> {
  const s = {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
    controller: { abort: onAbort },
  };
  return s as unknown as Stream<ChatCompletionChunk>;
}

function chunk(content: string | undefined, extra: Partial<FakeChunk> = {}): FakeChunk {
  return { choices: [{ index: 0, delta: content === undefined ? {} : { content } }], ...extra };
}

describe("toMetaStream", () => {
  it("delta.content만 yield하고 빈/undefined delta는 건너뜀", async () => {
    const ms = toMetaStream(
      fakeStream([chunk("안녕"), chunk(undefined), chunk(""), chunk("하세요")]),
    );
    const parts: string[] = [];
    for await (const t of ms.text()) parts.push(t);
    // 빈 문자열("")·undefined delta는 falsy → yield되지 않음
    expect(parts).toEqual(["안녕", "하세요"]);
  });

  it("usage-only 마지막 chunk(choices 빈 배열)를 옵셔널 체이닝으로 가드", async () => {
    const usageChunk: FakeChunk = {
      choices: [],
      usage: {
        prompt_tokens: 120,
        completion_tokens: 45,
        total_tokens: 165,
        prompt_tokens_details: { cached_tokens: 100 },
      },
    };
    const ms = toMetaStream(fakeStream([chunk("본문", { model: "gpt-4.1" }), usageChunk]));
    const parts: string[] = [];
    for await (const t of ms.text()) parts.push(t);
    expect(parts).toEqual(["본문"]); // choices 빈 배열에서 크래시 없이 통과
    const f = ms.final();
    expect(f.model).toBe("gpt-4.1");
    expect(f.inputTokens).toBe(120);
    expect(f.outputTokens).toBe(45);
    expect(f.cacheRead).toBe(100);
  });

  it("final()이 finish_reason(stopReason)을 집계", async () => {
    const ms = toMetaStream(
      fakeStream([chunk("끝", { choices: [{ index: 0, delta: { content: "끝" }, finish_reason: "stop" }] })]),
    );
    for await (const t of ms.text()) void t;
    expect(ms.final().stopReason).toBe("stop");
  });

  it("cached_tokens 없으면 cacheRead=0 폴백", async () => {
    const ms = toMetaStream(
      fakeStream([
        chunk("x"),
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
      ]),
    );
    for await (const t of ms.text()) void t;
    expect(ms.final().cacheRead).toBe(0);
  });

  it("소비 전 final()은 초기값(0/빈/null)", async () => {
    const ms = toMetaStream(fakeStream([chunk("무언가")]));
    const f = ms.final();
    expect(f).toEqual({ model: "", inputTokens: 0, outputTokens: 0, cacheRead: 0, stopReason: null });
  });

  it("abort()는 stream.controller.abort()에 위임", () => {
    const onAbort = vi.fn();
    const ms = toMetaStream(fakeStream([chunk("x")], onAbort));
    ms.abort();
    expect(onAbort).toHaveBeenCalledTimes(1);
  });
});
