// 세션 갱신 프록시(구 미들웨어) — AUTH_DB_DESIGN §3-B: 세션 refresh(만료 토큰 갱신·쿠키 재기록)는
// 이 파일의 단독 책임이다(lib/auth/server.ts는 RSC 문맥에서 쿠키 쓰기 no-op).
// Next 16부터 middleware.ts가 proxy.ts로 개명(빌드 deprecation 경고 확인) — export명도 proxy.
// authEnabled()가 false면 즉시 통과(no-op) — 게스트 전용 폴백(키 없이 게이트 green).
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authEnabled } from "@/lib/auth/enabled";

export async function proxy(req: NextRequest): Promise<NextResponse> {
  if (!authEnabled()) return NextResponse.next();

  // 요청/응답 쿠키 브리지 — getUser()가 만료 토큰을 refresh하면 setAll로 새 쿠키가 응답에 실린다.
  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet) {
          // 갱신 쿠키를 요청(후속 핸들러가 읽게)과 응답(브라우저 재기록) 양쪽에 반영 — @supabase/ssr 표준 패턴.
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          cookiesToSet.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    }
  );

  try {
    await supabase.auth.getUser(); // 세션 검증+refresh. 신원 판단은 각 경계가 직접 getUser()(§3-B 불변식).
  } catch {
    // refresh 실패는 통과 — 만료 UX는 클라(useAuth M-1)가 처리, 프록시는 앱을 막지 않는다.
  }
  return res;
}

export const config = {
  // 정적 자산(빌드 산출물·public 이미지) 제외 — 페이지·API에만 적용(세션 refresh 대상).
  // Next 16 proxy는 Node 런타임에서 매 매칭 요청 실행 — 정적 요청의 불필요한 getUser() 왕복 방지.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
