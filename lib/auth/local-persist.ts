"use client";
// 로컬 저장 게이트 (2026-07-10 정책: 게스트 무저장 — AUTH_DB_DESIGN §13-F).
// authEnabled()·useAuth를 조합한 단일 술어. 읽기(하이드레이션)·쓰기(persist) 모두 이걸 통과한다.
import { authEnabled } from "@/lib/auth/enabled";
import { useAuth } from "@/lib/auth/useAuth";

/**
 * 로컬(localStorage) 저장·복원 허용 여부.
 * - 인증 꺼짐 → 항상 허용(로컬 우선 폴백, 현행과 100% 동일).
 * - 인증 켜짐 → 로그인 사용자만 허용. 게스트·세션 미확정(loading=user null)은 로컬에 남기지 않음.
 *
 * loading 중(초기 세션 조회 전, user===null)에는 게이트=무저장으로 취급 → 프라이버시 안전.
 * 로그인 확정 시점에 AppClient가 세션을 flush로 보정한다.
 */
export function localPersistAllowed(): boolean {
  return !authEnabled() || useAuth.getState().user !== null;
}
