"use client";
// MobileDrawer — 모바일/태블릿에서 사이드바·맥락 패널을 띄우는 슬라이드 드로어.
// 표준 모달 패턴(SettingsModal 정본): role=dialog/aria-modal/ESC/배경클릭/초기 포커스+복귀.
// 조상 글래스 패널의 backdrop-filter가 fixed의 containing block을 바꾸므로 body 포털 필수.
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import styles from "./MobileDrawer.module.css";

type Props = {
  side: "left" | "right";
  label: string;
  onClose: () => void;
  children: ReactNode;
};

export function MobileDrawer({ side, label, onClose, children }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prevFocus?.focus?.(); // 트리거 버튼으로 포커스 복귀
    };
  }, [onClose]);

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // 오버레이 클릭 닫기
      }}
    >
      <div className={`${styles.panel} ${side === "left" ? styles.left : styles.right}`}>
        <div className={styles.header}>
          <button ref={closeRef} type="button" className={styles.iconClose} aria-label={`${label} 닫기`} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className={styles.body}>{children}</div>
      </div>
    </div>,
    document.body
  );
}
