import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { User } from "@supabase/supabase-js";

// 게스트 무저장 게이트(§13-F) — localPersistAllowed() 술어.
// auth-enabled.test.ts의 env 조작 + resetModules + 동적 import 패턴 재사용.
// (SDK를 실제로 부르지 않으므로 @supabase/ssr mock은 불필요 — 술어는 env + useAuth.getState()만 본다.)

const OLD_ENV = process.env;

beforeEach(() => {
  process.env = { ...OLD_ENV };
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
});

afterEach(() => {
  process.env = OLD_ENV;
});

function withSupabaseEnv() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
}

const FAKE_USER = { id: "u1", email: "a@b.com" } as unknown as User;

describe("localPersistAllowed (게스트 무저장 게이트 §13-F)", () => {
  it("인증 꺼짐(env 없음) → 항상 허용 (로컬 우선 폴백)", async () => {
    const { localPersistAllowed } = await import("@/lib/auth/local-persist");
    const { useAuth } = await import("@/lib/auth/useAuth");
    // 게스트든 아니든 auth off면 true.
    useAuth.setState({ user: null, loading: false });
    expect(localPersistAllowed()).toBe(true);
  });

  it("인증 켜짐 + 로그인 사용자 → 허용", async () => {
    withSupabaseEnv();
    const { localPersistAllowed } = await import("@/lib/auth/local-persist");
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: FAKE_USER, loading: false });
    expect(localPersistAllowed()).toBe(true);
  });

  it("인증 켜짐 + 게스트(확정, user null) → 차단 (무저장)", async () => {
    withSupabaseEnv();
    const { localPersistAllowed } = await import("@/lib/auth/local-persist");
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false });
    expect(localPersistAllowed()).toBe(false);
  });

  it("인증 켜짐 + 세션 미확정(loading, user null) → 차단 (보수적 무저장)", async () => {
    withSupabaseEnv();
    const { localPersistAllowed } = await import("@/lib/auth/local-persist");
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: true });
    expect(localPersistAllowed()).toBe(false);
  });
});
