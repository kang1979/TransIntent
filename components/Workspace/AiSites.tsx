"use client";
// AiSites (FR-7) — 0003_dark. "AI 챗으로 열기" 5개 사이트 버튼 행.
// 어떤 사이트도 URL 프리필이 안 되므로(2026 현실), 모두 동일하게 "복사 → 안내 카드 → 사용자가 직접 열기".
import { useState, type ReactNode } from "react";
import { adapters, pickOpenUrl } from "@/lib/deeplink";
import type { ChatAdapter } from "@/lib/deeplink.types";
import { useSettings } from "@/lib/settings-store";
import { CopyButton } from "./CopyButton";
import styles from "./AiSites.module.css";

// 사이트별 배지: 공식 로고 이미지(public/brand) 또는 인라인 SVG(Gemini).
// img=공식 로고(로고 배경색을 bg로 깔아 라운드 타일 안에 표시). Gemini는 이미지 미제공 → 4점 스파클 SVG(흰색).
// bg 색은 딥링크 전용 상수(DESIGN_TOKENS §브랜드색) — 테마 토큰과 분리. 마크는 각 서비스로 "열기" 표기용.
// Gemini 흰색은 .badge의 color:var(--accent-fg)를 currentColor로 상속. 장식이므로 aria-hidden.
const GEMINI_ICON = (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2C12.4 6.8 17.2 11.6 22 12C17.2 12.4 12.4 17.2 12 22C11.6 17.2 6.8 12.4 2 12C6.8 11.6 12.4 6.8 12 2Z" />
  </svg>
);

// id 누락 시 라벨 첫 글자 글자 폴백(회색 타일).
const BADGE: Record<string, { img?: string; icon?: ReactNode; bg: string }> = {
  chatgpt: { img: "/brand/chatgpt.png", bg: "#ffffff" },
  claude: { img: "/brand/claude.png", bg: "#cd6f4f" },
  gemini: { icon: GEMINI_ICON, bg: "linear-gradient(135deg,#4285f4,#9b72cb)" },
  grok: { img: "/brand/grok.png", bg: "#ffffff" },
  perplexity: { img: "/brand/perplexity.png", bg: "#ffffff" },
};

type Guide = { adapter: ChatAdapter; copied: boolean };

export function AiSites({ prompt, disabled }: { prompt: string; disabled?: boolean }) {
  const [guide, setGuide] = useState<Guide | null>(null);
  const setDefaultTarget = useSettings((s) => s.setDefaultTarget);

  async function pick(a: ChatAdapter) {
    setDefaultTarget(a.id); // 마지막 선택 기억 → 다음에 강조
    // 클릭에선 "복사만". 탭을 안 여니 await 후 팝업차단 걱정 없음.
    // 안내를 먼저 보여주고(하단 고정 카드), 열기는 사용자가 카드의 [열기] 버튼으로.
    let copied = false;
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(prompt);
      copied = true;
    } catch {
      copied = false; // 자동 복사 거부 → 카드의 CopyButton(수동 재시도)으로 안내
    }
    setGuide({ adapter: a, copied });
  }

  function openSite(a: ChatAdapter) {
    // 카드의 [열기] = 새 사용자 제스처 → window.open 동기 호출(팝업차단 회피).
    // 프롬프트는 이미 복사/카드에 있으므로 팝업이 막혀도 안전(별도 모달 불필요).
    window.open(pickOpenUrl(a, prompt), "_blank", "noopener,noreferrer");
  }

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        AI 챗으로 열기
        <span className={styles.headHint}>버튼을 누르면 복사돼요 · 사이트를 열어 붙여넣기(Cmd/Ctrl+V)</span>
      </div>
      <div className={styles.sites}>
        {adapters.map((a) => {
          const b = BADGE[a.id];
          const bg = b?.bg ?? "linear-gradient(135deg,#555,#333)";
          return (
            <button
              key={a.id}
              type="button"
              className={styles.site}
              onClick={() => pick(a)}
              disabled={disabled}
            >
              <span className={styles.badge} style={{ background: bg }}>
                {b?.img ? (
                  // 로컬 public 정적 로고. next/image 미도입 관습(AuthFooter 선례). alt=""(장식) — 접근명은 옆 라벨.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={styles.badgeImg} src={b.img} alt="" />
                ) : (
                  b?.icon ?? a.label.slice(0, 1)
                )}
              </span>
              {a.label}
            </button>
          );
        })}
      </div>

      {guide && (
        <div className={styles.toast} role="status">
          <span className={styles.toastIcon}>{guide.copied ? "📋" : "⚠️"}</span>
          <div className={styles.toastBody}>
            <div className={styles.toastTitle}>
              {guide.copied ? "복사했어요" : "복사하지 못했어요"}
            </div>
            <div className={styles.toastText}>
              {guide.copied
                ? `${guide.adapter.label}을(를) 열고 입력창에 붙여넣기(Cmd/Ctrl+V) 하세요.`
                : "‘복사’를 눌러 다시 시도하거나, 결과 본문을 직접 선택해 복사하세요."}
            </div>
            <div className={styles.toastActions}>
              <CopyButton text={prompt} />
              <button type="button" className={styles.toastOpen} onClick={() => openSite(guide.adapter)}>
                {guide.adapter.label} 열기 ↗
              </button>
            </div>
          </div>
          <button type="button" className={styles.toastClose} onClick={() => setGuide(null)} aria-label="알림 닫기">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
