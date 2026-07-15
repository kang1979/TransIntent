"use client";
// 사이드바 설정 푸터의 인증 분기 (A3, AUTH_DB_DESIGN §3-E·§13-C).
// env 없음/세션 확정 전 = 기존 정적 게스트 푸터와 동일 마크업(깜빡임·hydration mismatch 방지).
// 유도는 상시·저강도 로그인 버튼 + 게스트 전용 힌트 배너(M-4)뿐 — 모달·팝업·인터셉트 금지(§13-C).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { authEnabled } from "@/lib/auth/enabled";
import { useAuth, signInWithGoogle, signOut } from "@/lib/auth/useAuth";
import styles from "./Sidebar.module.css";

/** 힌트 ②(대화 축적) 노출 임계 — §13-C "대화 10건↑". */
const SYNC_HINT_THRESHOLD = 10;
/** 디스미스 영속 키 — settings-store noticeDismissed와 동형 관습. */
const SYNC_HINT_DISMISSED_KEY = "transintent:hint:syncDismissed";

export const SYNC_HINT_NOTICE = "대화가 쌓이고 있어요. 로그인하면 다른 기기에서도 이어볼 수 있어요.";
export const LOGIN_LABEL = "로그인";

function readSyncHintDismissed(): boolean {
  try {
    return localStorage.getItem(SYNC_HINT_DISMISSED_KEY) === "1";
  } catch {
    return true; // storage 불가 — 영속 못 하는 힌트는 띄우지 않는다
  }
}

function writeSyncHintDismissed(): void {
  try {
    localStorage.setItem(SYNC_HINT_DISMISSED_KEY, "1");
  } catch {
    /* fail-silent — 이번 세션은 state로 숨김 유지 */
  }
}

type Props = {
  /** 힌트 ②(대화 축적) 판정용 — Sidebar의 히스토리 목록 수. */
  conversationCount: number;
  onOpenSettings: () => void;
};

/** 설정 푸터: 게스트(로그인 버튼) ↔ 로그인(유저 영역) 분기. env 없으면 기존 정적 푸터 그대로. */
export function AuthFooter({ conversationCount, onOpenSettings }: Props) {
  const user = useAuth((s) => s.user);
  const loading = useAuth((s) => s.loading);
  const [signingIn, setSigningIn] = useState(false);
  // lazy init의 localStorage 판독은 SSR에서 try/catch로 true(미노출) 폴백.
  // 힌트 가시성은 loading 해제(클라 전용) 뒤에만 열리므로 hydration 불일치 없음.
  const [hintDismissed, setHintDismissed] = useState(readSyncHintDismissed);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // 로그아웃 확인 모달: Escape 닫기 + 취소 버튼 초기 포커스(실수 로그아웃 방지) — 삭제 모달과 동형.
  useEffect(() => {
    if (!confirmOpen) return;
    cancelRef.current?.focus();
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmOpen(false);
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [confirmOpen]);

  const enabled = authEnabled();

  async function handleSignIn() {
    if (signingIn) return;
    setSigningIn(true);
    try {
      await signInWithGoogle(); // 성공하면 리다이렉트 — 실패 시에만 아래 도달
    } finally {
      setSigningIn(false);
    }
  }

  function dismissHint() {
    setHintDismissed(true);
    writeSyncHintDismissed();
  }

  // 로그인 상태: 아바타 + 이름/이메일 + 로그아웃 + 설정.
  if (enabled && user) {
    const email = user.email ?? "";
    // user_metadata는 신뢰 불가 입력 — 캐스팅이 아니라 typeof 검증(비문자열이면 렌더 크래시).
    const rawName = user.user_metadata?.name;
    const name = typeof rawName === "string" && rawName ? rawName : email;
    const initial = (name || "U").trim().charAt(0).toUpperCase() || "U";
    const rawAvatar = user.user_metadata?.avatar_url;
    const avatarUrl = typeof rawAvatar === "string" ? rawAvatar : undefined;
    return (
      <div className={styles.footer}>
        <div className={styles.userRow}>
          {/* key=user.id — 재로그인 등 유저 전환 시 로드 실패 폴백 state 리셋 */}
          <UserAvatar key={user.id} avatarUrl={avatarUrl} initial={initial} />
          <div className={styles.userMeta}>
            <span className={styles.userName} title={name}>
              {name}
            </span>
            <span className={styles.userSub} title={email}>
              {email}
            </span>
          </div>
          <button
            type="button"
            className={styles.settingsBtn}
            aria-label="로그아웃"
            onClick={() => setConfirmOpen(true)}
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
          <SettingsButton onClick={onOpenSettings} />
        </div>
        {confirmOpen &&
          createPortal(
            // body 포털 — 글래스 패널·드로어의 backdrop-filter/transform 클리핑 회피(삭제 모달과 동일).
            <div
              className={styles.overlay}
              role="dialog"
              aria-modal="true"
              aria-label="로그아웃 확인"
              onClick={(e) => {
                if (e.target === e.currentTarget) setConfirmOpen(false);
              }}
            >
              <div className={styles.modal}>
                <div className={styles.modalIconNeutral}>
                  <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                </div>
                <div className={styles.modalTitle}>로그아웃할까요?</div>
                <div className={styles.modalValue}>다시 로그인하면 이어서 볼 수 있어요.</div>
                <div className={styles.modalActions}>
                  <button ref={cancelRef} type="button" className={styles.cancelBtn} onClick={() => setConfirmOpen(false)}>
                    취소
                  </button>
                  <button
                    type="button"
                    className={styles.confirmBtn}
                    onClick={() => {
                      setConfirmOpen(false);
                      signOut();
                    }}
                  >
                    로그아웃
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  // 게스트(세션 확정) 상태에서만 로그인 버튼·힌트 노출. env 없음/loading은 정적 푸터.
  const resolvedGuest = enabled && !loading;
  const showSyncHint = resolvedGuest && conversationCount >= SYNC_HINT_THRESHOLD && !hintDismissed;

  return (
    <div className={styles.footer}>
      {showSyncHint && (
        <div className={styles.hintCard} role="note">
          <span className={styles.hintText}>{SYNC_HINT_NOTICE}</span>
          <button type="button" className={styles.hintDismiss} aria-label="안내 닫기" onClick={dismissHint}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}
      {resolvedGuest ? (
        // 확정 게스트: 가짜 신원(아바타·게스트 라벨) 없이 로그인 버튼 + 설정 버튼만.
        <div className={styles.guestActions}>
          <button type="button" className={styles.loginBtn} disabled={signingIn} onClick={handleSignIn}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
              <polyline points="10 17 15 12 10 7" />
              <line x1="15" y1="12" x2="3" y2="12" />
            </svg>
            {LOGIN_LABEL}
          </button>
          <SettingsButton onClick={onOpenSettings} />
        </div>
      ) : (
        // env 없음/세션 확정 전: 기존 정적 게스트 푸터 유지(마크업 불변 → hydration 안전).
        <div className={styles.userRow}>
          <div className={styles.avatar} aria-hidden="true">U</div>
          <div className={styles.userMeta}>
            <span className={styles.userName}>게스트</span>
            <span className={styles.userSub}>로컬 저장 · 무료</span>
          </div>
          <SettingsButton onClick={onOpenSettings} />
        </div>
      )}
    </div>
  );
}

/** 유저 아바타 — 이미지 로드 실패 시 이니셜 폴백(내부 state, 부모가 key로 리셋). */
function UserAvatar({ avatarUrl, initial }: { avatarUrl?: string; initial: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.avatar} aria-hidden="true">
      {avatarUrl && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- 30px 외부(구글) 아바타. next/image remotePatterns 설정은 과설계, onError 폴백 필요.
        <img className={styles.avatarImg} src={avatarUrl} alt="" onError={() => setFailed(true)} />
      ) : (
        initial
      )}
    </div>
  );
}

/** 기존 설정 기어 버튼 — 게스트/로그인 양쪽 공용. */
function SettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={styles.settingsBtn} aria-label="설정" onClick={onClick}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  );
}
