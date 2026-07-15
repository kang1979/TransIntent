"use client";
// 앱 전역 설정 store (V9). theme/lang/noticeDismissed.
// SSR 하이드레이션 불일치 방지: 초기 state = 기본값 고정, storage 접근은 hydrateSettings()에서만.
import { create } from "zustand";
import { selectBackend } from "@/lib/store-backend/select";
import { localPersistAllowed } from "@/lib/auth/local-persist";
import type { ContextItem, QualityMode, Theme } from "@/types";

const NOTICE_DISMISSED_KEY = "transintent:noticeDismissed";

/** ContextPanel 등에서 설정 모달을 열도록 요청하는 window 이벤트. Sidebar가 수신해 모달을 연다. */
export const OPEN_SETTINGS_EVENT = "transintent:open-settings";

export type SettingsState = {
  theme: Theme;
  lang: "ko" | "en";
  defaultTarget?: string; // 마지막으로 연 AI 챗 어댑터 id(다음에 강조)
  quality: QualityMode; // 생성 품질 모드(fast 기본 / max 정제 루프)
  noticeDismissed: boolean;
  personalContexts: ContextItem[]; // 나의 기본 맥락 — 항상 자동 적용(전역 싱글턴)
  personalContextEnabled: boolean; // 나의 기본 맥락 전역 on/off
  hydrated: boolean;
  // actions
  hydrateSettings: () => Promise<void>;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
  setLang: (l: "ko" | "en") => void;
  setDefaultTarget: (id: string) => void;
  clearDefaultTarget: () => void;
  setQuality: (q: QualityMode) => void;
  dismissNotice: () => void;
  restoreNotice: () => void;
  // 나의 기본 맥락 CRUD (개별 항목) + 전역 토글
  addPersonalContext: (label: string, value: string) => void;
  updatePersonalContext: (id: string, patch: Partial<Pick<ContextItem, "label" | "value">>) => void;
  removePersonalContext: (id: string) => void;
  togglePersonalContext: (id: string) => void;
  setPersonalContextEnabled: (on: boolean) => void;
  /** 로그아웃/게스트 전이 시 개인 맥락을 런타임에서만 비운다(저장소는 그대로 — 회원 데이터 보존). */
  resetPersonalContextRuntime: () => void;
};

/** storage에서 noticeDismissed 플래그를 읽는 헬퍼 (SSR safe). */
function readNoticeDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(NOTICE_DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

/** storage에 noticeDismissed 플래그를 쓰는 헬퍼. */
function writeNoticeDismissed(val: boolean): void {
  if (typeof window === "undefined") return;
  if (!localPersistAllowed()) return; // 게스트 무저장(§13-F)
  try {
    window.localStorage.setItem(NOTICE_DISMISSED_KEY, String(val));
  } catch {
    /* 용량 초과 등 — 무음 처리 */
  }
}

export const useSettings = create<SettingsState>((set, get) => {
  // 현재 state에서 영속 대상(Settings)을 구성 — 모든 저장 경로가 defaultTarget·개인맥락을 보존하도록.
  // 백엔드 라우팅: 게스트=noop(무저장 §13-F) / 로그인=서버 / 인증꺼짐=local. fire-and-forget.
  const persist = () => {
    const { theme, lang, defaultTarget, quality, personalContexts, personalContextEnabled } = get();
    void selectBackend().saveSettings({ theme, lang, defaultTarget, quality, personalContexts, personalContextEnabled });
  };
  return {
  // 기본값은 loadSettings() 기본(theme "dark", lang "ko", quality "fast")·layout.tsx data-theme="dark"와 일치
  theme: "dark",
  lang: "ko",
  defaultTarget: undefined,
  quality: "fast",
  noticeDismissed: false,
  personalContexts: [],
  personalContextEnabled: true,
  hydrated: false,

  /** effect에서 호출 — 선택된 백엔드에서 저장값을 읽어 store에 반영. noticeDismissed는 기기별(localStorage). */
  hydrateSettings: async () => {
    const stored = await selectBackend().loadSettings();
    const noticeDismissed = readNoticeDismissed();
    if (!stored) {
      // 서버 행 없음(최초 로그인)/게스트(noop) → 기본값 유지, hydrated만 확정.
      set({ noticeDismissed, hydrated: true });
      return;
    }
    set({
      theme: stored.theme,
      lang: stored.lang,
      defaultTarget: stored.defaultTarget,
      quality: stored.quality,
      noticeDismissed,
      // 미보유 저장값 방어 폴백([]·true).
      personalContexts: stored.personalContexts ?? [],
      personalContextEnabled: stored.personalContextEnabled ?? true,
      hydrated: true,
    });
  },

  setTheme: (theme) => {
    set({ theme });
    persist();
  },

  toggleTheme: () => {
    const theme: Theme = get().theme === "dark" ? "light" : "dark";
    set({ theme });
    persist();
  },

  setLang: (lang) => {
    set({ lang });
    persist();
  },

  setDefaultTarget: (defaultTarget) => {
    if (get().defaultTarget === defaultTarget) return; // 동일 → 저장 생략
    set({ defaultTarget });
    persist();
  },

  /** 기본 타깃을 비움 — "자동(최근 사용)"로 되돌리기. */
  clearDefaultTarget: () => {
    if (get().defaultTarget === undefined) return; // 이미 비어 있음 → 생략
    set({ defaultTarget: undefined });
    persist();
  },

  setQuality: (quality) => {
    if (get().quality === quality) return; // 동일 → 저장 생략
    set({ quality });
    persist();
  },

  addPersonalContext: (label, value) => {
    const l = label.trim();
    const v = value.trim();
    if (!v) return; // 값 없으면 무시
    const item: ContextItem = {
      id: crypto.randomUUID(),
      category: "기타",
      label: l || "추가",
      value: v,
      source: "manual",
      enabled: true,
    };
    set((s) => ({ personalContexts: [...s.personalContexts, item] }));
    persist();
  },

  updatePersonalContext: (id, patch) => {
    set((s) => ({
      personalContexts: s.personalContexts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
    persist();
  },

  removePersonalContext: (id) => {
    set((s) => ({ personalContexts: s.personalContexts.filter((c) => c.id !== id) }));
    persist();
  },

  togglePersonalContext: (id) => {
    set((s) => ({
      personalContexts: s.personalContexts.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c)),
    }));
    persist();
  },

  setPersonalContextEnabled: (on) => {
    if (get().personalContextEnabled === on) return; // 동일 → 저장 생략
    set({ personalContextEnabled: on });
    persist();
  },

  // persist() 호출 없음 — 저장소는 건드리지 않고 메모리만 초기화(직전 회원의 저장 데이터 보존).
  resetPersonalContextRuntime: () => set({ personalContexts: [], personalContextEnabled: true }),

  dismissNotice: () => {
    set({ noticeDismissed: true });
    writeNoticeDismissed(true);
  },

  /** dismissNotice의 역동작 — 안전 고지 배너 다시 표시. */
  restoreNotice: () => {
    set({ noticeDismissed: false });
    writeNoticeDismissed(false);
  },
  };
});
