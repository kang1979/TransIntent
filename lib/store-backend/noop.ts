// 무저장 백엔드 (AUTH_DB_DESIGN §13-F) — 인증 켜짐 + 게스트/세션 미확정용.
// 읽기=빈값 · 대화 저장=성공 no-op(게스트는 의도적 무저장이라 실패 토스트 금지) ·
// 프로필 저장=false(UI가 "로그인하면 저장" 안내를 띄우도록 — localPersistAllowed 술어와 대칭).
import type { StorageBackend } from "./types";

export const noopBackend: StorageBackend = {
  listConversations: () => Promise.resolve([]),
  loadConversation: () => Promise.resolve(null),
  saveConversation: () => Promise.resolve(true), // 무음 no-op(무저장 정책 — 실패 아님)
  renameConversation: () => Promise.resolve(true),
  deleteConversation: () => Promise.resolve(),
  loadSettings: () => Promise.resolve(null), // 소비자(settings-store)가 기본값 유지
  saveSettings: () => Promise.resolve(true),
  listProfiles: () => Promise.resolve([]),
  loadProfile: () => Promise.resolve(null),
  saveProfile: () => Promise.resolve(false), // 게스트는 프로필 저장 불가 → 안내
  deleteProfile: () => Promise.resolve(),
};
