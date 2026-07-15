"use client";
// V8 루트 클라 컨테이너 — 하이드레이션·영속·라우팅을 한 곳에서 관리.
// V9: settings(theme/lang) 하이드레이션 + document.documentElement.dataset.theme 적용.
// SSR 하이드레이션 불일치 방지: storage 접근은 전부 effect 안에서만.
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell/AppShell";
import { Sidebar } from "@/components/Sidebar/Sidebar";
import { ContextPanel } from "@/components/ContextPanel/ContextPanel";
import { Workspace } from "@/components/Workspace/Workspace";
import { useSession } from "@/lib/store";
import { useSettings } from "@/lib/settings-store";
import { useProfiles } from "@/lib/profiles-store";
import { selectBackend } from "@/lib/store-backend/select";
import {
  schedulePersist,
  persistSession,
  flushPersist,
  resetPersistState,
  seedPersistCache,
  setPersistFailureHandler,
} from "@/lib/persist";
import { initAuth, notifyAuthErrorFromUrl, withGuestSyncHint, useAuth } from "@/lib/auth/useAuth";
import { authEnabled } from "@/lib/auth/enabled";
import { toast } from "@/lib/toast-store";
import { Toaster } from "@/components/common/Toast";

type Props = {
  initialId?: string;
};

export function AppClient({ initialId }: Props) {
  const router = useRouter();
  const hydrate = useSession((s) => s.hydrate);
  const hydrateSettings = useSettings((s) => s.hydrateSettings);
  const hydrateProfiles = useProfiles((s) => s.hydrateProfiles);
  const theme = useSettings((s) => s.theme);
  const stage = useSession((s) => s.stage);
  // 인증 상태(반응형) — 로그인/로그아웃 전이에 하이드레이션·복원을 재조정.
  const authUser = useAuth((s) => s.user);
  const authLoading = useAuth((s) => s.loading);

  // 저장 실패(용량 초과·서버에러) 1회만 고지하기 위한 ref.
  const saveFailedRef = useRef(false);
  // 인증 전이(로그인/로그아웃/계정전환) 판별용 직전 사용자 id.
  const prevUserRef = useRef<string | null>(null);

  // 설정·프로필 하이드레이션: 인증 꺼짐이면 마운트 1회 즉시 로드(local 백엔드).
  // 인증 켜짐이면 세션 미확정이라 skip → 아래 전이 effect가 세션 확정 후 서버에서 로드(§13-F).
  useEffect(() => {
    if (!authEnabled()) {
      void hydrateSettings();
      void hydrateProfiles();
    }
  // zustand action — 렌더 간 안정.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 저장 실패 고지 핸들러 등록(persist 계층 → 토스트 1회). 언마운트 시 해제.
  useEffect(() => {
    setPersistFailureHandler((didFail) => {
      if (didFail && !saveFailedRef.current) {
        saveFailedRef.current = true;
        toast.error(withGuestSyncHint("대화 저장에 실패했어요. 저장 공간이 부족하거나 네트워크 문제일 수 있어요."));
      } else if (!didFail) {
        saveFailedRef.current = false;
      }
    });
    return () => setPersistFailureHandler(null);
  }, []);

  // 인증 전이(§5-B) — (1) 프라이버시 reset → (2) persist 상태 폐기 → (3) 새 백엔드에서 재로드.
  //   로딩→로그인: 본인 세션 flush(작업 보존). 로그인→로그아웃/계정전환: 세션 reset(직전 사용자 노출 차단).
  useEffect(() => {
    if (authLoading) return; // 세션 미확정 중엔 전이 판단 보류
    const prevUser = prevUserRef.current;
    prevUserRef.current = authUser?.id ?? null;

    if (!authUser) {
      // 로그아웃(또는 게스트 확정)
      if (authEnabled()) {
        if (prevUser) {
          // 로그아웃 — 직전 사용자 잔존 차단(§5-B).
          resetPersistState();
          useSession.getState().reset();
          useSettings.getState().resetPersonalContextRuntime();
          router.push("/");
        }
        // 게스트 확정(최초 방문·로그아웃 공통) — noop 하이드레이션으로 hydrated 확정 → 고지 배너 렌더(규칙 10).
        void hydrateSettings();
      }
      return;
    }

    // 로그인 확정
    if (prevUser && prevUser !== authUser.id) {
      // 계정 전환 — 직전 사용자 대화가 워크스페이스에 남지 않게 reset 후 홈으로.
      resetPersistState();
      useSession.getState().reset();
      router.push("/");
    } else if (!prevUser) {
      // 로딩→로그인: 로딩창에서 만든 본인 세션을 서버로 flush(작업 보존).
      // ⚠️ 로딩 중엔 noop 백엔드가 성공(true)을 반환해 contentKey 캐시를 오염시켰으므로(무변경 오판),
      //    flush 전에 캐시를 비워 실제 서버 쓰기를 강제한다(§5-B 무음손실 방지).
      const st = useSession.getState();
      if (st.originalPrompt.trim() && st.conversationId) {
        resetPersistState();
        void persistSession(st);
      }
    }
    void hydrateSettings();
    void hydrateProfiles();
  // hydrate 액션은 렌더 간 안정. authUser/authLoading 전이만 트리거.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser, authLoading]);

  // 세션 구독(A2): Supabase env 없으면 no-op(게스트 폴백). UI 분기는 Sidebar/AuthFooter(A3).
  // 콜백 실패 복귀(?auth_error=1) 안내는 URL 정리와 함께 1회 발화(멱등 — read-then-strip).
  useEffect(() => {
    notifyAuthErrorFromUrl();
    return initAuth();
  }, []);

  // theme 변화 → <html data-theme> 적용. SSR 기본(dark)과 일치하므로 dark 사용자 FOUC 없음.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // 딥링크 복원: initialId가 있으면 선택된 백엔드에서 로드해 store에 주입.
  // 세션 확정(!authLoading) 후 판단. 게스트(noop)면 load=null → 홈으로.
  useEffect(() => {
    if (!initialId || authLoading) return;
    const current = useSession.getState().conversationId;
    if (current === initialId) return; // 이미 동일 대화 → skip

    let cancelled = false;
    (async () => {
      try {
        const conv = await selectBackend().loadConversation(initialId);
        if (cancelled) return;
        if (conv) {
          seedPersistCache(conv); // 복원 직후 무변경 재저장 방지(updatedAt 보존)
          hydrate(conv);
        } else {
          router.replace("/"); // 없는 ID/게스트 → 루트로
        }
      } catch {
        if (!cancelled) router.replace("/");
      }
    })();
    return () => {
      cancelled = true;
    };
  // hydrate/router는 렌더 간 안정. initialId·authUser·authLoading만 deps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId, authUser, authLoading]);

  // 자동 저장: store 상태 변화 구독 → schedulePersist(debounce·contentKey 스킵·backend 라우팅).
  // 게스트=noop 백엔드로 자연 흡수(무저장). 중복 억제·SAVED_EVENT·실패 고지는 persist 계층이 담당.
  useEffect(() => {
    const unsubscribe = useSession.subscribe((state) => schedulePersist(state));
    // 언마운트·탭 종료 시 debounce 대기 중인 마지막 편집 flush(유실 방지).
    const onBeforeUnload = () => {
      void flushPersist();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", onBeforeUnload);
      void flushPersist();
    };
  }, []);

  // 맥락 패널은 질문·결과 단계에서만 노출(0003 showContextPanel).
  const showContextPanel = stage === "questions" || stage === "result";

  return (
    <>
      <AppShell
        sidebar={<Sidebar />}
        contextPanel={showContextPanel ? <ContextPanel /> : undefined}
      >
        <Workspace />
      </AppShell>
      <Toaster />
    </>
  );
}
