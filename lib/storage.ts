// 게스트 LocalStorage 저장 (ARCHITECTURE_v2 §7).
// 키 분리(index/conv/settings) + schemaVersion 마이그레이션 + 탭 동기화. SSR-safe.
import {
  SCHEMA_VERSION,
  type Conversation,
  type ConversationMeta,
  type ConversationResult,
  type ContextProfile,
  type ProfileMeta,
  type Settings,
  type StoredConversation,
  type StoredProfile,
} from "@/types";

const INDEX_KEY = "transintent:index";
const CONV_PREFIX = "transintent:conv:";
const SETTINGS_KEY = "transintent:settings";
const PROFILES_INDEX_KEY = "transintent:profiles:index";
const PROFILE_PREFIX = "transintent:profile:";

const hasLS = () => typeof window !== "undefined" && !!window.localStorage;

function read<T>(key: string, fallback: T): T {
  if (!hasLS()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): boolean {
  if (!hasLS()) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // quota 초과 등 — 호출부에서 정리 안내
  }
}

/**
 * ConversationResult 방어 정규화: 손상/결손 blob(result 미보유·metaPrompt 비문자열)을 유효 기본으로.
 * server.ts(서버 레이어)와 로컬(loadConversation)이 공유하는 단일 출처 — 저장 경로 대칭 방어.
 */
export function normalizeResult(r: unknown): ConversationResult {
  const v = r as Partial<ConversationResult> | null;
  if (v && typeof v === "object" && typeof v.metaPrompt === "string") {
    return {
      metaPrompt: v.metaPrompt,
      editedMetaPrompt: typeof v.editedMetaPrompt === "string" ? v.editedMetaPrompt : undefined,
      version: typeof v.version === "number" ? v.version : 0, // version 결손도 방어
    };
  }
  return { metaPrompt: "", version: 0 };
}

/** 마이그레이션 체인: schemaVersion 보고 1→2→… 순차 변환. 읽기 시 항상 통과. */
export function migrate(stored: StoredConversation): StoredConversation {
  // 버전 분기 자리: 파괴적 스키마 변경 시 여기에 단계별 변환을 추가한다(구 버전 무변환 스탬프는 조용한 오염).
  // 예) if (stored.schemaVersion < 2) stored = { ...stored, /* v2 신규 필드 기본값 */, schemaVersion: 2 };
  // 필드 결손 방어는 loadConversation의 normalizeResult/배열 폴백이 담당(손상 blob도 크래시 없이 열람).
  return { ...stored, schemaVersion: SCHEMA_VERSION };
}

export function listConversations(): ConversationMeta[] {
  return read<ConversationMeta[]>(INDEX_KEY, []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadConversation(id: string): Conversation | null {
  const raw = read<StoredConversation | null>(CONV_PREFIX + id, null);
  if (!raw) return null;
  const m = migrate(raw);
  // 필드 단위 방어: 유효 JSON이지만 구조가 깨진 blob(result 결손·배열 아님)도 크래시 없이 열람.
  // hydrate(store.ts)가 result.metaPrompt·contexts.reduce·questions.length에 접근하므로 이 셋이 크래시 표면.
  return {
    id: m.id ?? id,
    title: m.title,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    originalPrompt: m.originalPrompt,
    preset: m.preset,
    contexts: Array.isArray(m.contexts) ? m.contexts : [],
    questions: Array.isArray(m.questions) ? m.questions : [],
    result: normalizeResult(m.result),
    messages: Array.isArray(m.messages) ? m.messages : [],
    approxTokens: m.approxTokens,
  };
}

export function saveConversation(conv: Conversation): boolean {
  const stored: StoredConversation = { ...conv, schemaVersion: SCHEMA_VERSION };
  if (!write(CONV_PREFIX + conv.id, stored)) return false;
  const index = read<ConversationMeta[]>(INDEX_KEY, []).filter((m) => m.id !== conv.id);
  index.push({ id: conv.id, title: conv.title, updatedAt: conv.updatedAt });
  return write(INDEX_KEY, index);
}

/** 대화 제목 변경 (0003 인라인 rename). conv 본문 + 인덱스 동시 갱신. */
export function renameConversation(id: string, title: string): boolean {
  const t = title.trim();
  if (!t) return false;
  const raw = read<StoredConversation | null>(CONV_PREFIX + id, null);
  if (raw) write(CONV_PREFIX + id, { ...raw, title: t });
  const index = read<ConversationMeta[]>(INDEX_KEY, []).map((m) =>
    m.id === id ? { ...m, title: t } : m,
  );
  return write(INDEX_KEY, index);
}

export function deleteConversation(id: string): void {
  if (hasLS()) {
    try {
      window.localStorage.removeItem(CONV_PREFIX + id);
    } catch {
      /* noop */
    }
  }
  const index = read<ConversationMeta[]>(INDEX_KEY, []).filter((m) => m.id !== id);
  write(INDEX_KEY, index);
}

export function loadSettings(): Settings {
  const s = read<Settings>(SETTINGS_KEY, { theme: "dark", lang: "ko", quality: "fast" });
  // 레거시 정규화: 구 정본(vivid 등) 저장값 → dark 폴백(0003 다크/라이트만 유효).
  if (s.theme !== "dark" && s.theme !== "light") s.theme = "dark";
  // quality 미보유(이전 스키마) → fast 기본.
  if (s.quality !== "fast" && s.quality !== "max") s.quality = "fast";
  // 나의 기본 맥락 미보유(이전 스키마) → 빈 배열·전역 활성 기본.
  if (!Array.isArray(s.personalContexts)) s.personalContexts = [];
  if (typeof s.personalContextEnabled !== "boolean") s.personalContextEnabled = true;
  return s;
}

export function saveSettings(s: Settings): boolean {
  return write(SETTINGS_KEY, s);
}

// ── My Context 프로필 (대화와 동일한 키 분리·schemaVersion·마이그레이션 패턴 재사용) ──

/** 프로필 마이그레이션 체인(대화 migrate와 동형 — 버전 분기 골격, 현재 v1 무변환 스탬프). */
export function migrateProfile(stored: StoredProfile): StoredProfile {
  // 예) if (stored.schemaVersion < 2) stored = { ...stored, /* v2 변환 */, schemaVersion: 2 };
  return { ...stored, schemaVersion: SCHEMA_VERSION };
}

export function listProfiles(): ProfileMeta[] {
  return read<ProfileMeta[]>(PROFILES_INDEX_KEY, []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadProfile(id: string): ContextProfile | null {
  const raw = read<StoredProfile | null>(PROFILE_PREFIX + id, null);
  if (!raw) return null;
  const m = migrateProfile(raw);
  return {
    id: m.id ?? id,
    name: m.name,
    contexts: Array.isArray(m.contexts) ? m.contexts : [], // 손상 blob 방어(contexts 순회 크래시 차단)
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

export function saveProfile(profile: ContextProfile): boolean {
  const stored: StoredProfile = { ...profile, schemaVersion: SCHEMA_VERSION };
  if (!write(PROFILE_PREFIX + profile.id, stored)) return false; // quota 초과 → 인덱스 미오염
  const index = read<ProfileMeta[]>(PROFILES_INDEX_KEY, []).filter((m) => m.id !== profile.id);
  index.push({ id: profile.id, name: profile.name, updatedAt: profile.updatedAt });
  return write(PROFILES_INDEX_KEY, index);
}

export function deleteProfile(id: string): void {
  if (hasLS()) {
    try {
      window.localStorage.removeItem(PROFILE_PREFIX + id);
    } catch {
      /* noop */
    }
  }
  const index = read<ProfileMeta[]>(PROFILES_INDEX_KEY, []).filter((m) => m.id !== id);
  write(PROFILES_INDEX_KEY, index);
}

/**
 * 탭 동기화: 다른 탭의 index/settings/conv/profile 변경을 구독. cleanup 함수 반환.
 * 모든 키를 공유 구독한다(구독자별 필터 없음) — 콜백은 가벼운 재조회(list*)라 과다 발화 비용이 무시 가능.
 */
export function onStorageSync(cb: () => void): () => void {
  if (!hasLS()) return () => {};
  const handler = (e: StorageEvent) => {
    if (
      !e.key ||
      e.key === INDEX_KEY ||
      e.key === SETTINGS_KEY ||
      e.key === PROFILES_INDEX_KEY ||
      e.key.startsWith(CONV_PREFIX) ||
      e.key.startsWith(PROFILE_PREFIX)
    ) {
      cb();
    }
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

export const STORAGE_KEYS = { INDEX_KEY, CONV_PREFIX, SETTINGS_KEY, PROFILES_INDEX_KEY, PROFILE_PREFIX };
