"use client";
// 전역 ErrorBoundary — 클라 렌더 예외 시 크래시 대신 복구 UI.
// error.message는 내부 정보 노출 위험이 있어 표시하지 않고 digest만 소자로 표기.
import { useEffect } from "react";
import styles from "./error.module.css";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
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
  );
}
