// OAuth 콜백 (AUTH_DB_DESIGN §3-C — 인증이 추가하는 유일한 신규 Route Handler).
// signInWithOAuth(PKCE) 리다이렉트 복귀: ?code= 를 세션으로 교환하고 쿠키를 심은 뒤 홈으로.
// authEnabled() 가드 뒤에서만 Supabase 접근(A0 계약). 실패는 조용히 홈 복귀 + logError 기록
// (안내 노출은 A3의 auth_error 처리 — 사용자를 콜백 URL에 남겨두지 않는다).
import { NextResponse, type NextRequest } from "next/server";
import { authEnabled } from "@/lib/auth/enabled";
import { getSupabaseServer } from "@/lib/auth/server";
import { logError } from "@/lib/log";

export const runtime = "nodejs";
export const maxDuration = 60; // 코드 교환 1회 왕복 — LLM 라우트(300)와 달리 짧게.

export async function GET(req: NextRequest): Promise<NextResponse> {
  const home = new URL("/", req.url);
  if (!authEnabled()) return NextResponse.redirect(home);

  const code = req.nextUrl.searchParams.get("code");
  if (!code) {
    // provider 에러 복귀(?error=...) 또는 직접 접근 — 교환 시도 없이 홈으로.
    return NextResponse.redirect(withAuthError(home));
  }

  try {
    const supabase = await getSupabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      logError("auth", error, { stage: "exchangeCodeForSession" });
      return NextResponse.redirect(withAuthError(home));
    }
  } catch (err) {
    logError("auth", err, { stage: "callback" });
    return NextResponse.redirect(withAuthError(home));
  }
  return NextResponse.redirect(home);
}

function withAuthError(home: URL): URL {
  const url = new URL(home);
  url.searchParams.set("auth_error", "1");
  return url;
}
