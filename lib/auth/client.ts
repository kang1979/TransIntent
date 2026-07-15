// 브라우저(클라 컴포넌트) Supabase 팩토리 (AUTH_DB_DESIGN §3-B).
// 지연 싱글톤: lib/ratelimit.ts:redis() 패턴 — import 시점에 인스턴스화하지 않는다
// (env 없는 분기에서도 이 모듈이 정적 import될 수 있으므로).
// 호출부 계약: 항상 authEnabled() 가드 뒤에서만 호출한다(미가드 호출은 throw로 강제).
"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authEnabled } from "@/lib/auth/enabled";

let _browser: SupabaseClient | null = null;

/** 브라우저 Supabase 클라이언트(지연 싱글톤). authEnabled()가 false면 호출 자체가 버그다. */
export function getSupabaseBrowser(): SupabaseClient {
  if (!authEnabled()) {
    throw new Error(
      "getSupabaseBrowser: Supabase env 미설정 — 호출부는 authEnabled() 가드 뒤에 있어야 한다"
    );
  }
  if (!_browser) {
    _browser = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
  }
  return _browser;
}
