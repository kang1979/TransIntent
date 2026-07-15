import { z } from "zod";
import { mockQuestions } from "@/lib/llm/mock";
import { claudeQuestions } from "@/lib/llm/engine";
import { logLLM } from "@/lib/llm/log";
import { logError } from "@/lib/log";
import { checkRateLimit, checkQuestionsDailyQuota, tooManyRequests } from "@/lib/ratelimit";
import type { Question } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  prompt: z.string().min(1).max(2000),
  preset: z.enum(["writing", "coding", "image", "research", "planning"]).optional(),
  exclude: z.array(z.string()).max(40).optional(),
  lang: z.enum(["ko", "en"]).default("ko"),
});

/** 목 먼저: MOCK_LLM=1 이거나 API 키가 없으면 결정적 목 질문을 반환. */
function shouldUseMock(): boolean {
  return process.env.MOCK_LLM === "1" || !process.env.OPENAI_API_KEY;
}

export async function POST(req: Request) {
  // 진입부 ① 레이트리밋(IP) — env 없으면 no-op. 초과 시 429.
  const rl = await checkRateLimit(req);
  if (!rl.ok) return tooManyRequests(rl.retryAfter);

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return new Response("잘못된 요청입니다.", { status: 400 });
  }
  const parsed = Body.safeParse(json); // 진입부 ②
  if (!parsed.success) return new Response("잘못된 요청입니다.", { status: 400 });
  const { prompt, preset, exclude, lang } = parsed.data;

  // 비용 가드: 질문 일일 쿼터(별도 버킷 — generate 쿼터를 잠식하지 않음). env 없으면 no-op.
  const quota = await checkQuestionsDailyQuota(req);
  if (!quota.ok) return tooManyRequests(quota.retryAfter, "오늘 질문 생성 한도를 초과했습니다. 내일 다시 시도해 주세요.");

  if (shouldUseMock()) {
    const questions: Question[] = mockQuestions({ prompt, preset, exclude });
    return Response.json(questions);
  }

  // 실제 OpenAI(gpt-4.1-mini). 사용자 입력은 user 역할로만 주입(§2). function tool 구조화 출력.
  // 진입부 ③ countTokens 견적은 생략: prompt가 Zod max(2000)로 좁게 제한돼 비용 폭주 위험이 낮음.
  // req.signal 전달: 클라가 취소하면 상류 OpenAI 호출도 중단(낭비 차단 — generate와 대칭).
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  try {
    const questions = await claudeQuestions(prompt, preset, exclude, lang, req.signal);
    logLLM({ requestId, route: "questions", count: questions.length, totalMs: Date.now() - startedAt });
    return Response.json(questions);
  } catch (err) {
    // 클라 취소는 에러가 아니다 — signal 전달로 상류가 AbortError를 throw해도 502·에러로그로 오기록하지 않음(generate와 대칭).
    if (req.signal.aborted) return new Response(null, { status: 499 });
    logLLM({ requestId, route: "questions", error: String(err), totalMs: Date.now() - startedAt });
    logError("questions", err, { requestId });
    return new Response("질문 생성에 실패했습니다.", { status: 502 });
  }
}
