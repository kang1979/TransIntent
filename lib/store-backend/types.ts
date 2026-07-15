// StorageBackend 인터페이스 (AUTH_DB_DESIGN §5-A) — **전 메서드 Promise 반환**(async-first).
// 게스트=local(동기 storage.ts를 Promise 래핑) · 로그인=server-client(브라우저 Supabase) · 미확정=noop.
// save류는 boolean 반환으로 통일(로컬=quota 성공여부 / 서버=에러 catch→false). 읽기 에러는 throw(호출부가 처리).
import type {
  Conversation,
  ConversationMeta,
  ContextProfile,
  ProfileMeta,
  Settings,
} from "@/types";

export type StorageBackend = {
  listConversations(): Promise<ConversationMeta[]>;
  loadConversation(id: string): Promise<Conversation | null>;
  /** 성공 true / 실패(quota·서버에러) false — 호출부가 무음손실 방지 고지에 사용. */
  saveConversation(conv: Conversation, uid?: string): Promise<boolean>;
  renameConversation(id: string, title: string): Promise<boolean>;
  deleteConversation(id: string): Promise<void>;
  /** 서버는 행 없으면 null(소비자가 기본값 폴백) · 로컬은 항상 기본값 포함 Settings. */
  loadSettings(): Promise<Settings | null>;
  saveSettings(s: Settings, uid?: string): Promise<boolean>;
  listProfiles(): Promise<ProfileMeta[]>;
  loadProfile(id: string): Promise<ContextProfile | null>;
  saveProfile(profile: ContextProfile, uid?: string): Promise<boolean>;
  deleteProfile(id: string): Promise<void>;
};
