"use client";
// 클라 세션 훅 (AUTH_DB_DESIGN §3-D). authEnabled()가 false면 게스트 고정(user null·구독 없음).
// M-1(§13-E): SIGNED_OUT이 명시적 signOut 없이 발생하면(만료·토큰 폐기) 비파괴 안내만 —
//   화면 상태를 건드리지 않는다(백엔드 스위치·store reset은 A5b 범위).
// settings-store와 같은 zustand 미니 store — React 밖(이벤트 콜백)에서도 getState() 접근 가능.
import { create } from "zustand";
import type { User } from "@supabase/supabase-js";
import { authEnabled } from "@/lib/auth/enabled";
import { getSupabaseBrowser } from "@/lib/auth/client";
import { toast } from "@/lib/toast-store";

export const SESSION_EXPIRED_NOTICE = "세션이 만료됐어요. 다시 로그인하면 이어서 볼 수 있어요.";

type AuthState = {
  user: User | null;
  /** 초기 세션 조회 완료 전 true — 로그인/게스트 UI 깜빡임 방지용(A3). */
  loading: boolean;
};

export const useAuth = create<AuthState>(() => ({
  user: null,
  loading: authEnabled(), // 인증 꺼짐이면 조회할 것이 없다 → 즉시 안정 상태
}));

let started = false;

// 명시적 로그아웃 마커 — 모듈 플래그가 아니라 localStorage(탭 간 공유)인 이유:
// supabase-js는 로그아웃을 다른 탭에도 SIGNED_OUT으로 전파하는데, 탭 로컬 플래그면
// 다른 탭이 이를 "만료"로 오인해 M-1 안내를 오발화한다. TTL로 stuck 마커도 자기치유.
const SIGNOUT_MARKER_KEY = "transintent:auth:signout";
const SIGNOUT_MARKER_TTL_MS = 10_000;

function markIntentionalSignOut(): void {
  try {
    localStorage.setItem(SIGNOUT_MARKER_KEY, String(Date.now()));
  } catch {
    // storage 불가(프라이빗 모드 등) — 최악은 만료 안내 1회 오발화(비파괴).
  }
}

function clearIntentionalSignOut(): void {
  try {
    localStorage.removeItem(SIGNOUT_MARKER_KEY);
  } catch {
    /* fail-silent */
  }
}

/** SIGNED_OUT이 명시적 로그아웃에서 온 것인지 확인하고 마커를 소비한다(1회성). */
function consumeIntentionalSignOut(): boolean {
  try {
    const raw = localStorage.getItem(SIGNOUT_MARKER_KEY);
    if (raw === null) return false;
    localStorage.removeItem(SIGNOUT_MARKER_KEY);
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < SIGNOUT_MARKER_TTL_MS;
  } catch {
    return false;
  }
}

// 초기 getUser 재시도(지수 백오프). 시작 시점 네트워크 블립을 "게스트 확정"으로 오판하면
// localPersistAllowed()가 false로 굳어 로그인 사용자가 세션 내내 무저장 강등된다(§13-F 유실).
const INITIAL_USER_RETRIES = 2;
const INITIAL_USER_BACKOFF_MS = 300; // 300ms → 900ms

/**
 * 초기 세션 조회 — getUser()로 Auth 서버 검증(쿠키 값만 신뢰하지 않음 §3-B).
 * 실패는 "게스트 확정"과 구분해 재시도하고, 성공 시에만 loading을 종료한다.
 * 재시도 동안 loading=true 유지 → 무저장 게이트가 프라이버시 기본을 지키되 블립을 게스트로 오확정하지 않음.
 * onAuthStateChange가 먼저 세션을 확정(loading 종료)하면 재시도·강등을 즉시 중단(경합 시 최신값 우선).
 */
async function loadInitialUser(supabase: ReturnType<typeof getSupabaseBrowser>): Promise<void> {
  for (let attempt = 0; attempt <= INITIAL_USER_RETRIES; attempt++) {
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      // 이벤트(onAuthStateChange)가 이미 세션을 확정(loading 종료)했으면 양보 — 비행 중이던 stale getUser가
      // 그새 도착한 SIGNED_OUT을 덮어쓰지 않게(catch 경로와 동일 원칙 일관 적용).
      if (useAuth.getState().loading) useAuth.setState({ user: data.user ?? null, loading: false });
      return;
    } catch {
      if (!useAuth.getState().loading) return; // 이벤트가 이미 세션을 확정 → 재시도/강등 불필요
      if (attempt < INITIAL_USER_RETRIES) {
        await new Promise((r) => setTimeout(r, INITIAL_USER_BACKOFF_MS * 3 ** attempt));
        continue;
      }
      // 재시도 소진: 게스트로 확정(단, 그새 이벤트가 세션을 확정하지 않았을 때만).
      if (useAuth.getState().loading) useAuth.setState({ user: null, loading: false });
    }
  }
}

/**
 * 세션 구독 시작(앱당 1회 — AppClient 하이드레이션 시점). env 없으면 no-op.
 * 반환된 cleanup은 테스트/언마운트용.
 */
export function initAuth(): () => void {
  if (!authEnabled() || started) return () => {};
  started = true;
  const supabase = getSupabaseBrowser();

  void loadInitialUser(supabase);

  // 이벤트의 session.user는 표시용 상태 갱신 — 보안 경계는 RLS+서버측 getUser()다(§3-B).
  const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
    const prev = useAuth.getState().user;
    useAuth.setState({ user: session?.user ?? null, loading: false });
    if (event === "SIGNED_OUT") {
      // 명시적 로그아웃 마커가 없는 SIGNED_OUT = 세션 만료/토큰 폐기 → 비파괴 재로그인 유도(M-1).
      if (prev && !consumeIntentionalSignOut()) toast.info(SESSION_EXPIRED_NOTICE);
    }
  });

  return () => {
    sub.subscription.unsubscribe();
    started = false;
  };
}

export const AUTH_ERROR_NOTICE = "로그인에 실패했어요. 잠시 후 다시 시도해 주세요.";

/**
 * 콜백 실패 복귀(`/?auth_error=1` — app/auth/callback)의 안내 노출 + URL 정리.
 * 읽기→제거가 같은 동기 블록이라 StrictMode 이중 effect·재마운트에 멱등
 * (2회차는 파라미터가 이미 없어 no-op). 다른 쿼리 파라미터는 보존.
 */
export function notifyAuthErrorFromUrl(): void {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("auth_error")) return;
  params.delete("auth_error");
  const search = params.toString();
  const url = window.location.pathname + (search ? `?${search}` : "") + window.location.hash;
  window.history.replaceState(null, "", url);
  toast.error(AUTH_ERROR_NOTICE);
}

export const GUEST_SYNC_HINT = "로그인하면 서버에 안전하게 보관돼요.";

/**
 * 게스트 전용 저장 실패 힌트(§13-C ①, M-4) — 로그인 사용자·인증 꺼짐은 원문 그대로.
 * 기존 toast를 대체하지 않고 메시지에 한 줄 덧붙인다(유도 카피는 부가가치 한정 — C-1).
 * 세션 미확정(loading) 동안은 게스트로 단정하지 않는다 — 로그인 사용자 오발화 방지.
 */
export function withGuestSyncHint(msg: string): string {
  const { user, loading } = useAuth.getState();
  if (authEnabled() && !loading && user === null) return `${msg} ${GUEST_SYNC_HINT}`;
  return msg;
}

/** Google 로그인 시작(PKCE 리다이렉트 → app/auth/callback). */
export async function signInWithGoogle(): Promise<void> {
  if (!authEnabled()) return;
  const { error } = await getSupabaseBrowser().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${window.location.origin}/auth/callback` },
  });
  if (error) toast.error("로그인을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.");
}

/** 명시적 로그아웃 — M-1 만료 안내와 구분하기 위해 탭 공유 마커를 먼저 심는다. */
export async function signOut(): Promise<void> {
  if (!authEnabled()) return;
  markIntentionalSignOut();
  const { error } = await getSupabaseBrowser().auth.signOut();
  if (error) {
    clearIntentionalSignOut();
    toast.error("로그아웃하지 못했어요. 다시 시도해 주세요.");
  }
}
