// Supabase env 폴백 가드 (AUTH_DB_DESIGN §8). lib/ratelimit.ts:enabled()·MOCK_LLM 분기와 동형.
// SDK를 import하지 않는 순수 가드 — 미들웨어/클라/서버 팩토리가 공용으로 쓴다.
// false면: 인증 UI 미노출·저장 백엔드 local·미들웨어 no-op → 앱은 게스트 전용으로 현행과 100% 동일.

/** Supabase 환경변수가 모두 있을 때만 인증이 켜진다. 없으면 게스트 전용 폴백(키 없이 게이트 green). */
export function authEnabled(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}
