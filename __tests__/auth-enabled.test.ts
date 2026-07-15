import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Supabase SDK를 모킹한다(외부 네트워크 없이 분기 검증) — ratelimit.test.ts의 SDK mock 패턴 재사용.
const { createBrowserClientMock, createServerClientMock, cookiesMock } = vi.hoisted(() => ({
  createBrowserClientMock: vi.fn(() => ({ kind: "browser" })),
  createServerClientMock: vi.fn(() => ({
    kind: "server",
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  })),
  cookiesMock: vi.fn(async () => ({ getAll: () => [], set: () => {} })),
}));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: createBrowserClientMock,
  createServerClient: createServerClientMock,
}));

vi.mock("next/headers", () => ({ cookies: cookiesMock }));

const OLD_ENV = process.env;

beforeEach(() => {
  vi.resetModules(); // 모듈 싱글톤(_browser) 초기화
  createBrowserClientMock.mockClear();
  createServerClientMock.mockClear();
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

describe("authEnabled (env 폴백 가드)", () => {
  it("env가 둘 다 없으면 false", async () => {
    const { authEnabled } = await import("@/lib/auth/enabled");
    expect(authEnabled()).toBe(false);
  });

  it("URL만 있으면 false (부분 설정 차단)", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    const { authEnabled } = await import("@/lib/auth/enabled");
    expect(authEnabled()).toBe(false);
  });

  it("빈 문자열은 미설정으로 취급한다", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    const { authEnabled } = await import("@/lib/auth/enabled");
    expect(authEnabled()).toBe(false);
  });

  it("둘 다 있으면 true", async () => {
    withSupabaseEnv();
    const { authEnabled } = await import("@/lib/auth/enabled");
    expect(authEnabled()).toBe(true);
  });
});

describe("proxy(구 미들웨어) no-op 폴백", () => {
  it("env 없으면 즉시 통과(NextResponse.next)하고 응답을 반환한다", async () => {
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const res = await proxy(new NextRequest("http://localhost/"));
    expect(res).toBeDefined();
    // no-op 통과: 리다이렉트/차단 아님. 세션 refresh 분기는 auth-flow.test.ts.
    expect(res.status).toBe(200);
    expect(createServerClientMock).not.toHaveBeenCalled();
  });
});

describe("팩토리 가드 계약 (미가드 호출 = throw)", () => {
  it("getSupabaseBrowser: env 없이 호출하면 던진다", async () => {
    const { getSupabaseBrowser } = await import("@/lib/auth/client");
    expect(() => getSupabaseBrowser()).toThrow(/authEnabled/);
    expect(createBrowserClientMock).not.toHaveBeenCalled();
  });

  it("getSupabaseBrowser: env 있으면 지연 싱글톤(재호출 시 1회만 생성)", async () => {
    withSupabaseEnv();
    const { getSupabaseBrowser } = await import("@/lib/auth/client");
    const a = getSupabaseBrowser();
    const b = getSupabaseBrowser();
    expect(a).toBe(b);
    expect(createBrowserClientMock).toHaveBeenCalledTimes(1);
  });

  it("getSupabaseServer: env 없이 호출하면 던진다", async () => {
    const { getSupabaseServer } = await import("@/lib/auth/server");
    await expect(getSupabaseServer()).rejects.toThrow(/authEnabled/);
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("getSupabaseServer: env 있으면 요청 쿠키로 서버 클라이언트를 만든다", async () => {
    withSupabaseEnv();
    const { getSupabaseServer } = await import("@/lib/auth/server");
    await getSupabaseServer();
    expect(createServerClientMock).toHaveBeenCalledTimes(1);
  });
});
