// 로컬 백엔드 (AUTH_DB_DESIGN §5-A) — 동기 lib/storage.ts를 Promise로 얇게 래핑.
// storage.ts 자체는 무변경(대전제 1: 게스트 경로 손대지 않음). 인터페이스만 async로 맞춘다.
import {
  deleteConversation,
  deleteProfile,
  listConversations,
  listProfiles,
  loadConversation,
  loadProfile,
  loadSettings,
  renameConversation,
  saveConversation,
  saveProfile,
  saveSettings,
} from "@/lib/storage";
import type { StorageBackend } from "./types";

export const localBackend: StorageBackend = {
  listConversations: () => Promise.resolve(listConversations()),
  loadConversation: (id) => Promise.resolve(loadConversation(id)),
  saveConversation: (conv) => Promise.resolve(saveConversation(conv)), // storage.ts: quota 초과 시 false
  renameConversation: (id, title) => Promise.resolve(renameConversation(id, title)),
  deleteConversation: (id) => {
    deleteConversation(id);
    return Promise.resolve();
  },
  loadSettings: () => Promise.resolve(loadSettings()), // 로컬은 항상 기본값 포함(non-null)
  saveSettings: (s) => Promise.resolve(saveSettings(s)),
  listProfiles: () => Promise.resolve(listProfiles()),
  loadProfile: (id) => Promise.resolve(loadProfile(id)),
  saveProfile: (p) => Promise.resolve(saveProfile(p)),
  deleteProfile: (id) => {
    deleteProfile(id);
    return Promise.resolve();
  },
};
