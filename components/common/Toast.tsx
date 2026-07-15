"use client";
// 공통 Toast(COMPONENT_INVENTORY) — 저장 실패·로드 실패 등 비침습 알림.
// 상태는 lib/toast-store.ts(zustand), 여기는 렌더 + auto-dismiss 타이머만.
// SSR 안전: 토스트는 클라 이벤트로만 생기므로 빈 목록이면 null(서버 마크업과 일치).
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useToast, type ToastItem } from "@/lib/toast-store";
import styles from "./Toast.module.css";

const VARIANT_CLASS = {
  info: styles.info,
  success: styles.success,
  error: styles.error,
} as const;

function ToastCard({ item }: { item: ToastItem }) {
  const dismiss = useToast((s) => s.dismiss);

  // auto-dismiss. shownAt은 동일 message 재요청 시 증가 → 타이머 리셋.
  useEffect(() => {
    const timer = setTimeout(() => dismiss(item.id), item.duration);
    return () => clearTimeout(timer);
  }, [item.id, item.duration, item.shownAt, dismiss]);

  return (
    <div
      className={`${styles.card} ${VARIANT_CLASS[item.variant]}`}
      role={item.variant === "error" ? "alert" : "status"}
    >
      <span className={styles.message}>{item.message}</span>
      <button type="button" className={styles.close} aria-label="알림 닫기" onClick={() => dismiss(item.id)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

export function Toaster() {
  const toasts = useToast((s) => s.toasts);
  if (toasts.length === 0) return null;

  // body 포털 — 드로어/패널의 backdrop-filter가 fixed 배치를 클리핑하지 않도록(삭제 모달과 동일 사유).
  return createPortal(
    <div className={styles.viewport}>
      {toasts.map((t) => (
        <ToastCard key={t.id} item={t} />
      ))}
    </div>,
    document.body
  );
}
