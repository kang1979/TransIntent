// A2 인증 흐름 검증 — OAuth 콜백 라우트·프록시 세션 갱신·useAuth(M-1 만료 구분).
// Supabase SDK는 전부 mock — env 없이(게이트) 결정적으로 동작.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type AuthChangeCb = (event: string, session: { user: { id: string } } | null) => void;

type CookieBridge = {
  cookies: { getAll: () => unknown[]; setAll: (cs: { name: string; value: string; options?: object }[]) => void };
};

const { ssrMocks, cookiesMock } = vi.hoisted(() => {
  const exchangeCodeForSession = vi.fn(async () => ({ data: {}, error: null }));
  const getUser = vi.fn(async () => ({ data: { user: null }, error: null }));
  const signInWithOAuth = vi.fn(async () => ({ data: {}, error: null }));
  const signOut = vi.fn(async () => ({ error: null }));
  const listeners: AuthChangeCb[] = [];
  const onAuthStateChange = vi.fn((cb: AuthChangeCb) => {
    listeners.push(cb);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  const auth = { exchangeCodeForSession, getUser, signInWithOAuth, signOut, onAuthStateChange };
  const holder: { lastServerOpts: CookieBridge | null } = { lastServerOpts: null };
  return {
    ssrMocks: {
      auth,
      listeners,
      holder,
      createBrowserClient: vi.fn(() => ({ auth })),
      createServerClient: vi.fn((_url: string, _key: string, opts: CookieBridge) => {
        holder.lastServerOpts = opts;
        return { auth };
      }),
    },
    cookiesMock: vi.fn(async () => ({ getAll: () => [], set: () => {} })),
  };
});

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: ssrMocks.createBrowserClient,
  createServerClient: ssrMocks.createServerClient,
}));

vi.mock("next/headers", () => ({ cookies: cookiesMock }));

const OLD_ENV = process.env;

beforeEach(() => {
  vi.resetModules(); // 모듈 상태(started/signingOut·지연 싱글톤) 초기화
  ssrMocks.createBrowserClient.mockClear();
  ssrMocks.createServerClient.mockClear();
  ssrMocks.auth.exchangeCodeForSession.mockClear();
  ssrMocks.auth.getUser.mockClear();
  ssrMocks.auth.signInWithOAuth.mockClear();
  ssrMocks.auth.signOut.mockClear();
  ssrMocks.auth.onAuthStateChange.mockClear();
  ssrMocks.listeners.length = 0;
  ssrMocks.holder.lastServerOpts = null;
  localStorage.clear(); // 명시적 로그아웃 마커(M-1) 격리
  process.env = { ...OLD_ENV };
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
});

afterEach(() => {
  process.env = OLD_ENV;
});

function withSupabaseEnv() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_test";
}

async function flush() {
  await new Promise((r) => setTimeout(r, 0));
}

describe("OAuth 콜백 라우트 (app/auth/callback)", () => {
  async function callGET(url: string) {
    const { GET } = await import("@/app/auth/callback/route");
    const { NextRequest } = await import("next/server");
    return GET(new NextRequest(url));
  }

  it("env 없으면 교환 시도 없이 홈으로 리다이렉트(게스트 폴백)", async () => {
    const res = await callGET("http://localhost:3000/auth/callback?code=abc");
    expect(res.headers.get("location")).toBe("http://localhost:3000/");
    expect(ssrMocks.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("code가 있으면 세션 교환 후 홈으로", async () => {
    withSupabaseEnv();
    const res = await callGET("http://localhost:3000/auth/callback?code=abc");
    expect(ssrMocks.auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
    expect(res.headers.get("location")).toBe("http://localhost:3000/");
  });

  it("code가 없으면(provider 에러 복귀) auth_error 쿼리로 홈 복귀", async () => {
    withSupabaseEnv();
    const res = await callGET("http://localhost:3000/auth/callback?error=access_denied");
    expect(res.headers.get("location")).toBe("http://localhost:3000/?auth_error=1");
    expect(ssrMocks.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("교환 실패 시 auth_error 쿼리로 홈 복귀(콜백 URL에 사용자를 남기지 않음)", async () => {
    withSupabaseEnv();
    ssrMocks.auth.exchangeCodeForSession.mockResolvedValueOnce({
      data: {},
      error: Object.assign(new Error("bad code"), { name: "AuthApiError" }),
    } as never);
    const res = await callGET("http://localhost:3000/auth/callback?code=bad");
    expect(res.headers.get("location")).toBe("http://localhost:3000/?auth_error=1");
  });
});

describe("proxy 세션 갱신", () => {
  it("env 없으면 Supabase 클라이언트 생성 없이 통과", async () => {
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const res = await proxy(new NextRequest("http://localhost/"));
    expect(res.status).toBe(200);
    expect(ssrMocks.createServerClient).not.toHaveBeenCalled();
  });

  it("env 있으면 요청 쿠키 브리지로 getUser(세션 refresh)를 호출한다", async () => {
    withSupabaseEnv();
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const res = await proxy(new NextRequest("http://localhost/"));
    expect(ssrMocks.createServerClient).toHaveBeenCalledTimes(1);
    expect(ssrMocks.auth.getUser).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
  });

  it("getUser가 던져도 앱을 막지 않는다(fail-open 통과)", async () => {
    withSupabaseEnv();
    ssrMocks.auth.getUser.mockRejectedValueOnce(new Error("network"));
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const res = await proxy(new NextRequest("http://localhost/"));
    expect(res.status).toBe(200);
  });

  it("refresh가 setAll로 심은 갱신 쿠키가 응답에 실린다(쿠키 브리지)", async () => {
    withSupabaseEnv();
    // getUser 시점에 토큰 refresh가 일어나 setAll이 호출되는 상황 재현.
    ssrMocks.auth.getUser.mockImplementationOnce(async () => {
      ssrMocks.holder.lastServerOpts!.cookies.setAll([
        { name: "sb-refreshed", value: "new-token", options: { path: "/" } },
      ]);
      return { data: { user: null }, error: null };
    });
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const res = await proxy(new NextRequest("http://localhost/"));
    expect(res.cookies.get("sb-refreshed")?.value).toBe("new-token");
  });
});

describe("useAuth (클라 세션 훅 + M-1 만료 구분)", () => {
  it("env 없으면 initAuth는 no-op — 구독 없음·게스트 고정", async () => {
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    expect(ssrMocks.createBrowserClient).not.toHaveBeenCalled();
    expect(mod.useAuth.getState()).toMatchObject({ user: null, loading: false });
    cleanup();
  });

  it("env 있으면 getUser 초기 조회 + onAuthStateChange 구독", async () => {
    withSupabaseEnv();
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    await flush();
    expect(ssrMocks.auth.getUser).toHaveBeenCalledTimes(1);
    expect(ssrMocks.auth.onAuthStateChange).toHaveBeenCalledTimes(1);
    expect(mod.useAuth.getState().loading).toBe(false);
    cleanup();
  });

  it("초기 getUser 블립(1회 실패) 후 성공 → user 확정, 그 사이 게스트로 강등되지 않음 (F-02)", async () => {
    withSupabaseEnv();
    vi.useFakeTimers();
    ssrMocks.auth.getUser
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ data: { user: { id: "u1" } }, error: null } as never);
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();

    // 1차 실패 직후: 백오프 대기 중 — loading 유지, 게스트(null) 확정 아님(무저장 강등 방지).
    await vi.advanceTimersByTimeAsync(0);
    expect(mod.useAuth.getState().loading).toBe(true);
    expect(mod.useAuth.getState().user).toBeNull();

    // 백오프(300ms) 경과 → 재시도 성공으로 user 확정.
    await vi.advanceTimersByTimeAsync(300);
    expect(mod.useAuth.getState().user).toMatchObject({ id: "u1" });
    expect(mod.useAuth.getState().loading).toBe(false);
    cleanup();
    vi.useRealTimers();
  });

  it("초기 getUser가 재시도까지 모두 실패하면 게스트로 확정 (F-02)", async () => {
    withSupabaseEnv();
    vi.useFakeTimers();
    ssrMocks.auth.getUser
      .mockRejectedValueOnce(new Error("down"))
      .mockRejectedValueOnce(new Error("down"))
      .mockRejectedValueOnce(new Error("down")); // 초기 + 재시도 2회 = 3콜
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    await vi.advanceTimersByTimeAsync(300 + 900 + 10); // 백오프 모두 경과
    expect(mod.useAuth.getState()).toMatchObject({ user: null, loading: false });
    expect(ssrMocks.auth.getUser).toHaveBeenCalledTimes(3);
    cleanup();
    vi.useRealTimers();
  });

  it("M-1: 명시적 signOut 없이 SIGNED_OUT → 만료 안내 toast", async () => {
    withSupabaseEnv();
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    await flush();

    // 로그인 상태 진입 → 만료로 SIGNED_OUT
    ssrMocks.listeners[0]!("SIGNED_IN", { user: { id: "u1" } });
    ssrMocks.listeners[0]!("SIGNED_OUT", null);

    const messages = useToast.getState().toasts.map((t) => t.message);
    expect(messages).toContain(mod.SESSION_EXPIRED_NOTICE);
    expect(mod.useAuth.getState().user).toBeNull();
    cleanup();
  });

  it("M-1: 명시적 signOut 뒤 SIGNED_OUT → 만료 안내 없음", async () => {
    withSupabaseEnv();
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    await flush();

    ssrMocks.listeners[0]!("SIGNED_IN", { user: { id: "u1" } });
    await mod.signOut();
    ssrMocks.listeners[0]!("SIGNED_OUT", null);

    const messages = useToast.getState().toasts.map((t) => t.message);
    expect(messages).not.toContain(mod.SESSION_EXPIRED_NOTICE);
    cleanup();
  });

  it("M-1: 다른 탭의 명시적 로그아웃(마커 공유) → 만료 안내 없음", async () => {
    withSupabaseEnv();
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    await flush();

    ssrMocks.listeners[0]!("SIGNED_IN", { user: { id: "u1" } });
    // 다른 탭이 signOut() 하며 심은 마커를 재현(localStorage는 탭 간 공유).
    localStorage.setItem("transintent:auth:signout", String(Date.now()));
    ssrMocks.listeners[0]!("SIGNED_OUT", null);

    const messages = useToast.getState().toasts.map((t) => t.message);
    expect(messages).not.toContain(mod.SESSION_EXPIRED_NOTICE);
    expect(localStorage.getItem("transintent:auth:signout")).toBeNull(); // 마커는 1회 소비
    cleanup();
  });

  it("M-1: 오래된(stale) 마커는 만료 안내를 막지 못한다(TTL 자기치유)", async () => {
    withSupabaseEnv();
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");
    const cleanup = mod.initAuth();
    await flush();

    ssrMocks.listeners[0]!("SIGNED_IN", { user: { id: "u1" } });
    localStorage.setItem("transintent:auth:signout", String(Date.now() - 60_000)); // TTL(10s) 초과
    ssrMocks.listeners[0]!("SIGNED_OUT", null);

    expect(useToast.getState().toasts.map((t) => t.message)).toContain(mod.SESSION_EXPIRED_NOTICE);
    cleanup();
  });

  it("initAuth는 멱등 — 중복 호출해도 구독은 1회", async () => {
    withSupabaseEnv();
    const mod = await import("@/lib/auth/useAuth");
    const cleanup1 = mod.initAuth();
    const cleanup2 = mod.initAuth();
    await flush();
    expect(ssrMocks.auth.onAuthStateChange).toHaveBeenCalledTimes(1);
    cleanup2();
    cleanup1();
  });

  it("signInWithGoogle: env 없으면 no-op, env 있으면 콜백 redirectTo로 시작", async () => {
    let mod = await import("@/lib/auth/useAuth");
    await mod.signInWithGoogle();
    expect(ssrMocks.auth.signInWithOAuth).not.toHaveBeenCalled();

    vi.resetModules();
    withSupabaseEnv();
    mod = await import("@/lib/auth/useAuth");
    await mod.signInWithGoogle();
    expect(ssrMocks.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
  });
});
