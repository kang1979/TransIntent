// RSC/Route Handler Supabase 팩토리 (AUTH_DB_DESIGN §3-B).
// 쿠키가 요청 스코프라 싱글톤 불가 — 요청마다 생성한다.
// gotcha(M3): RSC 문맥에서 쿠키 쓰기는 던지므로 setAll을 try/catch no-op 처리.
//   세션 refresh(토큰 갱신·쿠키 재기록)는 프록시(proxy.ts, 구 미들웨어)의 단독 책임이다.
// 호출부 계약: 항상 authEnabled() 가드 뒤에서만 호출한다(미가드 호출은 throw로 강제).
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { authEnabled } from "@/lib/auth/enabled";

/** 서버(RSC/Route Handler) Supabase 클라이언트. 신원 판단은 getUser()로 — getSession() 쿠키값 신뢰 금지(§3-B 불변식). */
export async function getSupabaseServer(): Promise<SupabaseClient> {
  if (!authEnabled()) {
    throw new Error(
      "getSupabaseServer: Supabase env 미설정 — 호출부는 authEnabled() 가드 뒤에 있어야 한다"
    );
  }
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // RSC 문맥은 쿠키 쓰기 불가 — no-op. 세션 refresh는 proxy.ts가 담당(§3-B gotcha).
          }
        },
      },
    }
  );
}
