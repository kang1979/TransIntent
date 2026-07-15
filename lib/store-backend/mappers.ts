// 순수 Row 매퍼 (AUTH_DB_DESIGN §4-C) — server-only import 없는 **클라 안전 모듈**.
// server.ts(서버 전용, next/headers 의존)와 server-client.ts(브라우저) 양쪽이 재사용한다.
// JSONB(contexts/questions/result/messages)는 camelCase 그대로. 시간은 ms↔ISO. migrate/normalizeResult 재사용.
import {
  SCHEMA_VERSION,
  type Conversation,
  type ContextItem,
  type ContextProfile,
  type Preset,
  type Settings,
  type StoredConversation,
  type StoredProfile,
  type Theme,
} from "@/types";
import { migrate, migrateProfile, normalizeResult } from "@/lib/storage";

// ── Row 타입(snake_case, DB 스키마 대응 — supabase/migrations 0001·0002) ──

export type ConversationRow = {
  id: string;
  user_id: string;
  title: string;
  original_prompt: string;
  preset: string | null;
  contexts: ContextItem[];
  questions: import("@/types").Question[];
  result: import("@/types").ConversationResult | null;
  messages: import("@/types").Message[];
  approx_tokens: number | null;
  schema_version: number;
  created_at: string;
  updated_at: string;
};

export type ProfileRow = {
  id: string;
  user_id: string;
  name: string;
  contexts: ContextItem[];
  schema_version: number;
  created_at: string;
  updated_at: string;
};

export type SettingsRow = {
  user_id: string;
  theme: string;
  lang: string;
  default_target: string | null;
  quality: string;
  // 0002_add_personal_contexts: 나의 기본 맥락(마이그레이션 이전 행에는 없을 수 있어 optional 방어 읽기).
  personal_contexts?: ContextItem[];
  personal_context_enabled?: boolean;
  updated_at: string;
};

// ── Conversation ──

export function toConversationRow(conv: Conversation, userId: string): ConversationRow {
  return {
    id: conv.id,
    user_id: userId, // insert with check(user_id = auth.uid()) 충족
    title: conv.title,
    original_prompt: conv.originalPrompt,
    preset: conv.preset ?? null,
    contexts: conv.contexts,
    questions: conv.questions,
    result: conv.result,
    messages: conv.messages,
    approx_tokens: conv.approxTokens ?? null,
    schema_version: SCHEMA_VERSION,
    created_at: new Date(conv.createdAt).toISOString(),
    updated_at: new Date(conv.updatedAt).toISOString(), // §4-C ②: 자동 트리거 없음 → 매 저장 명시 기록
  };
}

export function fromConversationRow(row: ConversationRow): Conversation {
  const stored: StoredConversation = {
    id: row.id,
    title: row.title,
    createdAt: new Date(row.created_at).getTime(),
    updatedAt: new Date(row.updated_at).getTime(),
    originalPrompt: row.original_prompt,
    preset: (row.preset ?? undefined) as Preset | undefined,
    contexts: row.contexts ?? [],
    questions: row.questions ?? [],
    result: normalizeResult(row.result),
    messages: row.messages ?? [],
    approxTokens: row.approx_tokens ?? undefined,
    schemaVersion: row.schema_version, // §4-D 방어: migrate가 필요 시 승급
  };
  const m = migrate(stored);
  return {
    id: m.id,
    title: m.title,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    originalPrompt: m.originalPrompt,
    preset: m.preset,
    contexts: m.contexts,
    questions: m.questions,
    result: m.result,
    messages: m.messages,
    approxTokens: m.approxTokens,
  };
}

// ── Profile ──

export function toProfileRow(profile: ContextProfile, userId: string): ProfileRow {
  return {
    id: profile.id,
    user_id: userId,
    name: profile.name,
    contexts: profile.contexts,
    schema_version: SCHEMA_VERSION,
    created_at: new Date(profile.createdAt).toISOString(),
    updated_at: new Date(profile.updatedAt).toISOString(),
  };
}

export function fromProfileRow(row: ProfileRow): ContextProfile {
  const stored: StoredProfile = {
    id: row.id,
    name: row.name,
    contexts: row.contexts ?? [],
    createdAt: new Date(row.created_at).getTime(),
    updatedAt: new Date(row.updated_at).getTime(),
    schemaVersion: row.schema_version,
  };
  const m = migrateProfile(stored);
  return { id: m.id, name: m.name, contexts: m.contexts, createdAt: m.createdAt, updatedAt: m.updatedAt };
}

// ── Settings ──

export function toSettingsRow(s: Settings, userId: string): SettingsRow {
  return {
    user_id: userId,
    theme: s.theme,
    lang: s.lang,
    default_target: s.defaultTarget ?? null,
    quality: s.quality,
    // 0002: 나의 기본 맥락 — 미보유 시 빈 배열·전역 활성 기본(storage.ts loadSettings와 동형).
    personal_contexts: s.personalContexts ?? [],
    personal_context_enabled: s.personalContextEnabled ?? true,
    updated_at: new Date().toISOString(),
  };
}

export function fromSettingsRow(row: SettingsRow): Settings {
  // 레거시/이상값 방어(storage.ts loadSettings와 동형): 0003 다크/라이트·fast/max만 유효.
  const theme: Theme = row.theme === "light" ? "light" : "dark";
  const quality = row.quality === "max" ? "max" : "fast";
  const lang = row.lang === "en" ? "en" : "ko";
  return {
    theme,
    lang,
    quality,
    defaultTarget: row.default_target ?? undefined,
    // 0002 이전 행(필드 결손)도 안전 폴백: []·true.
    personalContexts: Array.isArray(row.personal_contexts) ? row.personal_contexts : [],
    personalContextEnabled:
      typeof row.personal_context_enabled === "boolean" ? row.personal_context_enabled : true,
  };
}
