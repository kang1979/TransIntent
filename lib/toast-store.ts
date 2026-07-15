"use client";
// 공유 Toast store (COMPONENT_INVENTORY 공통 Toast). zustand 미니 store —
// AppClient의 useSession.subscribe 콜백처럼 React 밖에서도 toast.error() 호출 가능.
// store는 목록 상태만 유지(타이머 없음 — auto-dismiss는 Toaster의 effect 담당).
import { create } from "zustand";

export type ToastVariant = "info" | "success" | "error";

export type ToastItem = {
  id: number;
  message: string;
  variant: ToastVariant;
  /** ms. Toaster가 이 시간 뒤 dismiss. */
  duration: number;
  /** 동일 message 재요청 시 갱신 — Toaster의 타이머 리셋 키. */
  shownAt: number;
};

const DEFAULT_DURATION: Record<ToastVariant, number> = {
  info: 3200,
  success: 3200,
  error: 6000,
};

/** 동시 표시 상한 — 초과 시 가장 오래된 항목 제거. */
const MAX_TOASTS = 3;

let toastSeq = 0;

export type ToastState = {
  toasts: ToastItem[];
  /** 토스트 표시. 동일 message가 떠 있으면 새로 쌓지 않고 타이머만 리셋(반복 실패 스팸 방지). */
  show: (message: string, opts?: { variant?: ToastVariant; duration?: number }) => number;
  dismiss: (id: number) => void;
};

export const useToast = create<ToastState>((set, get) => ({
  toasts: [],

  show: (message, opts) => {
    const variant = opts?.variant ?? "info";
    const duration = opts?.duration ?? DEFAULT_DURATION[variant];

    const existing = get().toasts.find((t) => t.message === message);
    if (existing) {
      // 중복 억제: id 유지, variant·duration은 최신값, shownAt 갱신 → Toaster가 타이머 리셋.
      // (variant 갱신: info로 떠 있던 문구가 error로 재발화되면 role="alert" 승격이 필요)
      set((s) => ({
        toasts: s.toasts.map((t) => (t.id === existing.id ? { ...t, variant, duration, shownAt: t.shownAt + 1 } : t)),
      }));
      return existing.id;
    }

    const item: ToastItem = { id: ++toastSeq, message, variant, duration, shownAt: 0 };
    set((s) => ({ toasts: [...s.toasts, item].slice(-MAX_TOASTS) }));
    return item.id;
  },

  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** React 밖(subscribe 콜백·이벤트 핸들러)에서 쓰는 명령형 헬퍼. */
export const toast = {
  info: (message: string) => useToast.getState().show(message),
  success: (message: string) => useToast.getState().show(message, { variant: "success" }),
  error: (message: string) => useToast.getState().show(message, { variant: "error" }),
};
