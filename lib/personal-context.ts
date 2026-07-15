// 나의 기본 맥락 주입 헬퍼 — 세션 맥락 앞에 전역 개인 맥락을 병합.
// 순수 함수(SSR-safe, 단위 테스트 용이). ResultView가 /api/generate payload 조립 직전에 호출.
import type { ContextItem, Settings } from "@/types";

// 서버 Zod(app/api/generate/route.ts)의 contexts.max(40)와 정합 — 초과분은 방어적으로 절단.
const MAX_CONTEXTS = 40;

/**
 * 세션 맥락에 "나의 기본 맥락"을 병합한다.
 * - personalContextEnabled 미설정/false → 세션 맥락 그대로(무병합).
 * - 활성(enabled) 개인 맥락만 세션 맥락 **앞에** 붙인다(assembleGenerateMessages는 순서 보존 → 우선 반영).
 * - 40개 상한 초과 시엔 **세션 맥락(사용자의 즉시 의도)을 보존**하고 넘치는 개인 맥락만 잘라낸다.
 */
export function applyPersonalContexts(
  session: ContextItem[],
  s: Pick<Settings, "personalContexts" | "personalContextEnabled">,
): ContextItem[] {
  if (!s.personalContextEnabled) return session;
  const personal = (s.personalContexts ?? []).filter((c) => c.enabled);
  if (personal.length === 0) return session;
  // 세션 맥락 우선: 개인 맥락은 남는 자리만큼만(세션이 이미 40개면 개인 맥락은 전부 제외).
  const room = Math.max(0, MAX_CONTEXTS - session.length);
  return [...personal.slice(0, room), ...session];
}
