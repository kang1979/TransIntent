// store ↔ 저장소 직렬화 + 자동저장 동시성 (AUTH_DB_DESIGN §5-A). 클라 전용.
// A5: 저장 경로를 selectBackend()(게스트=local / 로그인=서버 / 미확정=noop)로 라우팅.
//   서버 백엔드는 비동기·왕복 비용이 있으므로 read-before-write 대신:
//   ① in-memory contentKey 캐시로 무변경 write 스킵(read 왕복 제거)
//   ② debounce로 스트리밍 델타·연속 편집 coalesce
//   ③ 대화별 in-flight 쓰기 잠금으로 순서 뒤집힘 방지(마지막 상태 우선)
import { selectBackend } from "@/lib/store-backend/select";
import type { Conversation } from "@/types";
import type { SessionState } from "@/lib/store";

const MAX_TITLE_LEN = 40;
const DEBOUNCE_MS = 800;

/** 같은 탭 저장 후 Sidebar 목록 갱신용 커스텀 이벤트명. */
export const SAVED_EVENT = "transintent:saved";

type PersistSlice = Pick<SessionState,
  | "originalPrompt"
  | "conversationId"
  | "createdAt"
  | "questions"
  | "contexts"
  | "messages"
  | "metaPrompt"
  | "preset"
> & { title?: string };

/**
 * store 스냅샷 → Conversation 변환.
 * originalPrompt가 비었거나 conversationId가 ""이면 null(저장 안 함).
 * 제목: 사용자가 rename한 store.title 우선, 없으면 originalPrompt에서 파생.
 */
export function toConversation(s: PersistSlice): Conversation | null {
  if (!s.originalPrompt.trim() || !s.conversationId) return null;

  const raw = s.originalPrompt.trim();
  const title = s.title?.trim()
    ? s.title.trim()
    : raw.length > MAX_TITLE_LEN
      ? raw.slice(0, MAX_TITLE_LEN) + "…"
      : raw;

  return {
    id: s.conversationId,
    title,
    createdAt: s.createdAt,
    updatedAt: Date.now(),
    originalPrompt: s.originalPrompt,
    preset: s.preset,
    questions: s.questions,
    contexts: s.contexts,
    messages: s.messages,
    result: { metaPrompt: s.metaPrompt, version: 1 },
  };
}

/**
 * updatedAt을 제외한 "내용" 동등성 키(toConversation이 쓰는 필드만).
 * 복원(읽기 전용)/무변경 재저장을 스킵해 정렬 키(updatedAt)를 보존한다.
 * ⚠️ toConversation이 쓰는 필드와 1:1로 유지할 것(누락 시 편집이 "내용 동일"로 오판돼 유실).
 */
function contentKey(c: Conversation): string {
  return JSON.stringify({
    id: c.id,
    title: c.title,
    createdAt: c.createdAt,
    originalPrompt: c.originalPrompt,
    preset: c.preset,
    questions: c.questions,
    contexts: c.contexts,
    messages: c.messages,
    metaPrompt: c.result.metaPrompt,
  });
}

// ── 자동저장 상태(모듈 스코프, 대화 id별) ──
const lastContentKey = new Map<string, string>(); // 마지막 저장 내용 해시 — read 왕복 대체
const timers = new Map<string, ReturnType<typeof setTimeout>>(); // debounce 타이머
const pending = new Map<string, Conversation>(); // 최신 스냅샷(coalesce 대상)
const inFlight = new Map<string, Promise<void>>(); // 대화별 쓰기 잠금

/** 저장 실패 고지 콜백(무음손실 방지). AppClient가 1회 등록. didFail=true면 실패. */
let failureHandler: ((didFail: boolean) => void) | null = null;
export function setPersistFailureHandler(fn: ((didFail: boolean) => void) | null): void {
  failureHandler = fn;
}

function emitSaved(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SAVED_EVENT));
}

/**
 * 로드/복원 직후 캐시 선주입 — 첫 subscribe 발화가 "내용 동일인데 캐시 미보유"로
 * 불필요 write→updatedAt 갱신→정렬 깨짐을 일으키지 않게 한다(현행 read-before-write의 updatedAt 보존 대체).
 */
export function seedPersistCache(conv: Conversation): void {
  lastContentKey.set(conv.id, contentKey(conv));
}

/** in-flight 잠금 하에 pending을 순차 배출(coalesce) — 순서 뒤집힘 방지, 마지막 상태 우선. */
async function drain(id: string): Promise<void> {
  while (pending.has(id)) {
    const conv = pending.get(id)!;
    pending.delete(id);
    const key = contentKey(conv);
    if (lastContentKey.get(id) === key) continue; // 무변경 → write 스킵
    const ok = await selectBackend().saveConversation(conv);
    if (ok) {
      lastContentKey.set(id, key);
      emitSaved();
      failureHandler?.(false);
    } else {
      failureHandler?.(true);
    }
  }
}

function kick(id: string): void {
  if (inFlight.has(id)) return; // 진행 중인 drain 루프가 새 pending을 흡수
  const p = drain(id).finally(() => inFlight.delete(id));
  inFlight.set(id, p);
}

/**
 * 자동저장 예약(debounce). store subscribe에서 호출(await 불필요 — fire-and-forget).
 * 게스트=noop 백엔드로 자연 흡수(무저장), 인증꺼짐=local, 로그인=서버.
 */
export function schedulePersist(s: SessionState): void {
  const conv = toConversation(s);
  if (!conv) return;
  pending.set(conv.id, conv);
  const prev = timers.get(conv.id);
  if (prev) clearTimeout(prev);
  timers.set(
    conv.id,
    setTimeout(() => {
      timers.delete(conv.id);
      kick(conv.id);
    }, DEBOUNCE_MS),
  );
}

/**
 * 즉시 저장(debounce 우회) — 로그인 확정 시 본인 세션 flush 등.
 * 무변경이면 스킵(true). 실패면 false.
 */
export async function persistSession(s: SessionState): Promise<boolean> {
  const conv = toConversation(s);
  if (!conv) return true;
  const key = contentKey(conv);
  if (lastContentKey.get(conv.id) === key) return true; // 무변경 → updatedAt 보존
  const ok = await selectBackend().saveConversation(conv);
  if (ok) {
    lastContentKey.set(conv.id, key);
    emitSaved();
  }
  return ok;
}

/** pending 저장을 즉시 실행하고 완료를 대기 — 언마운트·beforeunload·라우트 이탈·전이 flush. */
export async function flushPersist(): Promise<void> {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  for (const id of [...pending.keys()]) kick(id);
  await Promise.all([...inFlight.values()]);
}

/**
 * 전이(로그인/로그아웃/계정전환) 시 상태 폐기 — 직전 사용자의 pending·캐시·타이머가
 * 새 백엔드로 새지 않게 한다. in-flight 쓰기는 호출 시점 백엔드로 무해하게 완료(본인 데이터).
 */
export function resetPersistState(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  pending.clear();
  lastContentKey.clear();
}
