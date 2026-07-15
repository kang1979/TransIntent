// 브라우저 백엔드 (AUTH_DB_DESIGN §5-A) — 로그인 사용자용.
// core.ts CRUD에 getSupabaseBrowser(지연 싱글톤·쿠키 세션 자동 첨부)를 주입 → PostgREST 직접 쿼리.
// RLS(auth.uid())가 소유자 격리를 DB에서 강제하므로 별도 API 라우트 불필요(§2 서버 표면 최소).
// 클라 안전: next/headers 미의존. logError(next/server after 의존) 대신 console.error로 관측(클라 번들 보호).
"use client";

import { getSupabaseBrowser } from "@/lib/auth/client";
import { useAuth } from "@/lib/auth/useAuth";
import { createRepo } from "./core";
import type { StorageBackend } from "./types";

const repo = createRepo(async () => getSupabaseBrowser());

/**
 * 쓰기 소유자 uid — 호출부 명시값 우선, 없으면 클라 세션(useAuth)에서 취득.
 * 이미 로컬에 있는 uid를 넘겨 core의 getUser()(매번 /auth/v1/user 네트워크 검증) 왕복을 제거한다.
 * RLS가 서버에서 실제 소유자를 강제하므로 클라 uid 신뢰는 안전. 미확정이면 undefined → core가 getUser 폴백.
 */
function currentUid(explicit?: string): string | undefined {
  return explicit ?? useAuth.getState().user?.id;
}

/** save류 throw → boolean 통일 + 관측(무음손실 방지 고지는 호출부 토스트). */
async function saveGuard(op: string, run: () => Promise<void>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (err) {
    console.error(JSON.stringify({ kind: "error", scope: "store-backend", op, message: err instanceof Error ? err.message : String(err) }));
    return false;
  }
}

export const serverBackend: StorageBackend = {
  listConversations: () => repo.listConversations(),
  loadConversation: (id) => repo.loadConversation(id),
  saveConversation: (conv, uid) => saveGuard("saveConversation", () => repo.saveConversation(conv, currentUid(uid))),
  renameConversation: (id, title) => saveGuard("renameConversation", () => repo.renameConversation(id, title)),
  deleteConversation: (id) => repo.deleteConversation(id),
  loadSettings: () => repo.loadSettings(),
  saveSettings: (s, uid) => saveGuard("saveSettings", () => repo.saveSettings(s, currentUid(uid))),
  listProfiles: () => repo.listProfiles(),
  loadProfile: (id) => repo.loadProfile(id),
  saveProfile: (p, uid) => saveGuard("saveProfile", () => repo.saveProfile(p, currentUid(uid))),
  deleteProfile: (id) => repo.deleteProfile(id),
};
