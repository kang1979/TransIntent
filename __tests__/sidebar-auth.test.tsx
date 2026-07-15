// A3 게스트→로그인 UX — AuthFooter 분기·유도 접점(C-1·M-4)·auth_error 안내.
// AuthFooter를 직접 렌더(라우터 불필요). Supabase SDK는 mock — env 없이 결정적.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";

const { ssrMocks } = vi.hoisted(() => {
  const signInWithOAuth = vi.fn(async () => ({ data: {}, error: null }));
  const signOut = vi.fn(async () => ({ error: null }));
  const auth = { signInWithOAuth, signOut };
  return { ssrMocks: { auth, createBrowserClient: vi.fn(() => ({ auth })) } };
});

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: ssrMocks.createBrowserClient,
  createServerClient: vi.fn(),
}));

const OLD_ENV = process.env;
const HINT_KEY = "transintent:hint:syncDismissed";

beforeEach(() => {
  vi.resetModules(); // useAuth store 초기 loading이 env에 의존 — 테스트별 재생성
  ssrMocks.auth.signInWithOAuth.mockClear();
  ssrMocks.auth.signOut.mockClear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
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

async function loadModules() {
  const footer = await import("@/components/Sidebar/AuthFooter");
  const auth = await import("@/lib/auth/useAuth");
  return { ...footer, ...auth };
}

function makeUser(overrides: Record<string, unknown> = {}): User {
  return {
    id: "u1",
    email: "hong@example.com",
    user_metadata: { name: "홍길동" },
    ...overrides,
  } as unknown as User;
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("AuthFooter — 인증 상태 분기", () => {
  it("env 없으면 정적 게스트 푸터 — 로그인 버튼·힌트 없음(count 충분해도)", async () => {
    const mod = await loadModules();
    render(<mod.AuthFooter conversationCount={20} onOpenSettings={() => {}} />);

    expect(screen.getByText("게스트")).toBeTruthy();
    expect(screen.getByText("로컬 저장 · 무료")).toBeTruthy();
    expect(screen.getByRole("button", { name: "설정" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: mod.LOGIN_LABEL })).toBeNull();
    expect(screen.queryByText(mod.SYNC_HINT_NOTICE)).toBeNull();
  });

  it("세션 확정 전(loading)에는 로그인 버튼을 띄우지 않는다(깜빡임 방지)", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    expect(mod.useAuth.getState().loading).toBe(true); // env on 초기값
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    expect(screen.getByText("게스트")).toBeTruthy();
    expect(screen.queryByRole("button", { name: mod.LOGIN_LABEL })).toBeNull();
  });

  it("게스트 확정 → 로그인 버튼 노출, 클릭 시 Google OAuth 시작", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: null, loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    const btn = screen.getByRole("button", { name: mod.LOGIN_LABEL });
    fireEvent.click(btn);
    await flush();
    expect(ssrMocks.auth.signInWithOAuth).toHaveBeenCalledTimes(1);
  });

  it("게스트 확정 → 가짜 신원(아바타·게스트 라벨) 없이 로그인·설정 버튼만", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: null, loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    expect(screen.queryByText("게스트")).toBeNull();
    expect(screen.queryByText("로컬 저장 · 무료")).toBeNull();
    expect(screen.queryByText("U")).toBeNull(); // 아바타 이니셜 노드 제거
    expect(screen.getByRole("button", { name: mod.LOGIN_LABEL })).toBeTruthy();
    expect(screen.getByRole("button", { name: "설정" })).toBeTruthy();
  });

  it("로그인 상태 → 이름/이메일, 로그인 버튼 없음", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    expect(screen.getByText("홍길동")).toBeTruthy();
    expect(screen.getByText("hong@example.com")).toBeTruthy();
    expect(screen.queryByRole("button", { name: mod.LOGIN_LABEL })).toBeNull();
  });

  it("로그아웃 버튼 클릭 → 확인 모달만 열리고 signOut 즉시 호출 안 함", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(screen.getByRole("dialog", { name: "로그아웃 확인" })).toBeTruthy();
    expect(ssrMocks.auth.signOut).not.toHaveBeenCalled();
  });

  it("확인 모달: '로그아웃' 확정 → signOut 1회 + 모달 닫힘", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    const dialog = screen.getByRole("dialog", { name: "로그아웃 확인" });
    fireEvent.click(within(dialog).getByRole("button", { name: "로그아웃" }));
    await flush();
    expect(ssrMocks.auth.signOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "로그아웃 확인" })).toBeNull();
  });

  it("확인 모달: '취소' → signOut 미호출 + 모달 닫힘", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    const dialog = screen.getByRole("dialog", { name: "로그아웃 확인" });
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    await flush();
    expect(ssrMocks.auth.signOut).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "로그아웃 확인" })).toBeNull();
  });

  it("확인 모달: Escape로 닫힘(signOut 미호출)", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(screen.getByRole("dialog", { name: "로그아웃 확인" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "로그아웃 확인" })).toBeNull();
    expect(ssrMocks.auth.signOut).not.toHaveBeenCalled();
  });

  it("user_metadata가 비문자열이어도 크래시 없이 이메일/이니셜 폴백(신뢰 불가 입력)", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() =>
      mod.useAuth.setState({
        user: makeUser({ user_metadata: { name: { evil: 1 }, avatar_url: 123 } }),
        loading: false,
      })
    );
    const { container } = render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);
    expect(screen.getAllByText("hong@example.com").length).toBeGreaterThan(0); // name 폴백=email
    expect(container.querySelector("img")).toBeNull(); // avatar_url 무시 → 이니셜
  });

  it("아바타: avatar_url 없으면 이니셜, 이미지 로드 실패 시 이니셜 폴백", async () => {
    withSupabaseEnv();
    const mod = await loadModules();

    // avatar_url 없음 → 이니셜
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    const { container, unmount } = render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("홍")).toBeTruthy();
    unmount();

    // avatar_url 있음 → img, 로드 실패 → 이니셜 전환
    act(() =>
      mod.useAuth.setState({
        user: makeUser({ user_metadata: { name: "홍길동", avatar_url: "https://lh3.example.com/a.png" } }),
        loading: false,
      })
    );
    const second = render(<mod.AuthFooter conversationCount={0} onOpenSettings={() => {}} />);
    const img = second.container.querySelector("img");
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(second.container.querySelector("img")).toBeNull();
    expect(screen.getByText("홍")).toBeTruthy();
  });
});

describe("힌트 ② — 대화 축적 배너 (M-4 게스트 전용)", () => {
  it("게스트 + 대화 10건↑ → 노출 / 9건 → 미노출", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: null, loading: false }));

    const nine = render(<mod.AuthFooter conversationCount={9} onOpenSettings={() => {}} />);
    expect(screen.queryByText(mod.SYNC_HINT_NOTICE)).toBeNull();
    nine.unmount();

    render(<mod.AuthFooter conversationCount={10} onOpenSettings={() => {}} />);
    expect(screen.getByText(mod.SYNC_HINT_NOTICE)).toBeTruthy();
  });

  it("로그인 사용자에게는 노출하지 않는다(M-4)", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: makeUser(), loading: false }));
    render(<mod.AuthFooter conversationCount={20} onOpenSettings={() => {}} />);
    expect(screen.queryByText(mod.SYNC_HINT_NOTICE)).toBeNull();
  });

  it("디스미스 → 즉시 제거 + 영속(재마운트에도 미노출)", async () => {
    withSupabaseEnv();
    const mod = await loadModules();
    act(() => mod.useAuth.setState({ user: null, loading: false }));

    const first = render(<mod.AuthFooter conversationCount={12} onOpenSettings={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "안내 닫기" }));
    expect(screen.queryByText(mod.SYNC_HINT_NOTICE)).toBeNull();
    expect(localStorage.getItem(HINT_KEY)).toBe("1");
    first.unmount();

    render(<mod.AuthFooter conversationCount={12} onOpenSettings={() => {}} />);
    expect(screen.queryByText(mod.SYNC_HINT_NOTICE)).toBeNull();
  });
});

describe("notifyAuthErrorFromUrl — 콜백 실패 안내(?auth_error=1)", () => {
  it("auth_error가 있으면 error toast 1회 + 파라미터만 제거(다른 쿼리 보존)", async () => {
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");

    window.history.replaceState(null, "", "/?auth_error=1&x=1");
    mod.notifyAuthErrorFromUrl();

    const toasts = useToast.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].variant).toBe("error");
    expect(toasts[0].message).toBe(mod.AUTH_ERROR_NOTICE);
    expect(window.location.search).toBe("?x=1");

    // read-then-strip 멱등: 2회차(StrictMode 이중 effect)는 no-op
    useToast.setState({ toasts: [] });
    mod.notifyAuthErrorFromUrl();
    expect(useToast.getState().toasts).toHaveLength(0);
  });

  it("hash가 있어도 보존한다", async () => {
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");

    window.history.replaceState(null, "", "/?auth_error=1#section");
    mod.notifyAuthErrorFromUrl();

    expect(useToast.getState().toasts).toHaveLength(1);
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#section");
  });

  it("auth_error가 없으면 아무것도 하지 않는다", async () => {
    const { useToast } = await import("@/lib/toast-store");
    useToast.setState({ toasts: [] });
    const mod = await import("@/lib/auth/useAuth");

    window.history.replaceState(null, "", "/c/abc?x=1");
    mod.notifyAuthErrorFromUrl();
    expect(useToast.getState().toasts).toHaveLength(0);
    expect(window.location.pathname + window.location.search).toBe("/c/abc?x=1");
  });
});

describe("withGuestSyncHint — 힌트 ① (게스트 전용 저장 실패 유도)", () => {
  const MSG = "저장에 실패했어요.";

  it("게스트 확정 → 한 줄 덧붙임", async () => {
    withSupabaseEnv();
    const mod = await import("@/lib/auth/useAuth");
    mod.useAuth.setState({ user: null, loading: false });
    expect(mod.withGuestSyncHint(MSG)).toBe(`${MSG} ${mod.GUEST_SYNC_HINT}`);
  });

  it("로그인 사용자·세션 미확정·env 없음 → 원문 그대로(M-4)", async () => {
    // env 없음
    let mod = await import("@/lib/auth/useAuth");
    expect(mod.withGuestSyncHint(MSG)).toBe(MSG);

    // env on + 세션 미확정(loading)
    vi.resetModules();
    withSupabaseEnv();
    mod = await import("@/lib/auth/useAuth");
    expect(mod.useAuth.getState().loading).toBe(true);
    expect(mod.withGuestSyncHint(MSG)).toBe(MSG);

    // 로그인 사용자
    mod.useAuth.setState({ user: makeUser(), loading: false });
    expect(mod.withGuestSyncHint(MSG)).toBe(MSG);
  });
});
