"use client";
// root layout 자체가 죽는 경우 전용 — 자기 <html>/<body>를 직접 렌더해야 한다.
// next/font 변수는 없지만 --sans 폴백 스택(theme.css)으로 안전.
import "./globals.css";
import styles from "./error.module.css";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="ko" data-theme="dark">
      <body>
        <div className={styles.wrap}>
          <div className={styles.card} role="alert">
            <h1 className={styles.title}>문제가 발생했어요</h1>
            <p className={styles.desc}>
              일시적인 오류일 수 있어요. 다시 시도해 주세요.
              <br />
              대화는 브라우저에 자동 저장돼 있어요.
            </p>
            <button type="button" className={styles.retry} onClick={reset}>
              다시 시도
            </button>
            {error.digest && <p className={styles.digest}>오류 코드: {error.digest}</p>}
          </div>
        </div>
      </body>
    </html>
  );
}
