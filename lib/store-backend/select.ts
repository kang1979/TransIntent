// 백엔드 선택 (AUTH_DB_DESIGN §5-A) — 매 호출 시 최신 인증 상태를 조회(반응형).
//   - 인증 꺼짐(env 없음) → local (현행 게스트 경로 100% 동일, CI 게이트 green)
//   - 로그인(user!=null) → server-client (브라우저 Supabase + RLS)
//   - 인증 켜짐 + 게스트/세션 미확정 → noop (무저장 §13-F)
// 인스턴스가 아니라 "호출 시점 조회"로 전이 즉시 다음 호출부터 새 백엔드가 적용된다.
"use client";

import { authEnabled } from "@/lib/auth/enabled";
import { useAuth } from "@/lib/auth/useAuth";
import { localBackend } from "./local";
import { serverBackend } from "./server-client";
import { noopBackend } from "./noop";
import type { StorageBackend } from "./types";

export function selectBackend(): StorageBackend {
  if (!authEnabled()) return localBackend;
  return useAuth.getState().user ? serverBackend : noopBackend;
}
