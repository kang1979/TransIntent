// persist-schedule.test.ts — A5 자동저장 동시성(debounce·coalesce·seed 스킵·flush) 검증.
// 인증 꺼짐(env 없음) → selectBackend=local → storage.ts(localStorage)로 실제 기록.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  schedulePersist,
  flushPersist,
  seedPersistCache,
  resetPersistState,
  persistSession,
  toConversation,
} from "@/lib/persist";
import { loadConversation } from "@/lib/storage";
import { useSession } from "@/lib/store";
import type { SessionState } from "@/lib/store";

/** persist 대상 필드를 세팅한 store 스냅샷 반환. */
function snapWith(over: Partial<SessionState>): SessionState {
  useSession.setState({ originalPrompt: "p", conversationId: "c1", createdAt: 1, metaPrompt: "", ...over });
  return useSession.getState();
}

beforeEach(() => {
  localStorage.clear();
  useSession.getState().reset();
  resetPersistState();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("schedulePersist — debounce", () => {
  it("debounce 창(800ms) 전에는 미기록, 이후 기록", async () => {
    schedulePersist(snapWith({ metaPrompt: "v1" }));
    expect(loadConversation("c1")).toBeNull(); // 아직 미기록

    await vi.advanceTimersByTimeAsync(800);
    expect(loadConversation("c1")?.result.metaPrompt).toBe("v1");
  });

  it("연속 편집 coalesce — 마지막 상태만 기록", async () => {
    schedulePersist(snapWith({ metaPrompt: "a" }));
    schedulePersist(snapWith({ metaPrompt: "b" }));
    schedulePersist(snapWith({ metaPrompt: "c" }));
    await vi.advanceTimersByTimeAsync(800);
    expect(loadConversation("c1")?.result.metaPrompt).toBe("c");
  });
});

describe("seedPersistCache — 무변경 스킵", () => {
  it("복원 직후 동일 내용 schedule은 write 스킵(updatedAt 보존 취지)", async () => {
    const snap = snapWith({ metaPrompt: "seeded" });
    const conv = { ...loadConversation("c1"), ...{
      id: "c1", title: snap.originalPrompt, createdAt: 1, updatedAt: 999,
      originalPrompt: "p", contexts: [], questions: [], messages: [],
      result: { metaPrompt: "seeded", version: 1 },
    } };
    // 시드: 캐시에 현재 내용 해시 주입 → 동일 내용 저장은 스킵.
    seedPersistCache(conv as never);
    schedulePersist(snap);
    await vi.advanceTimersByTimeAsync(800);
    // 시드와 동일 내용이라 write 스킵 → 저장본 없음.
    expect(loadConversation("c1")).toBeNull();
  });
});

describe("resetPersistState — 오염 캐시 후 강제 재기록 (M-1 회귀)", () => {
  it("로딩창 noop drain이 캐시를 오염(무변경 오판)시켜도 reset 후 flush는 실제 기록", async () => {
    // 로딩 중 noop 백엔드가 성공(true)을 반환하며 contentKey만 채운 상황을 seed로 모사(저장본은 없음).
    const snap = snapWith({ metaPrompt: "recover" });
    seedPersistCache(toConversation(snap)!);
    // 오염 상태: 내용이 캐시와 동일로 오판 → write 스킵 → 저장본 없음(=본인 세션 유실 경로).
    expect(await persistSession(snap)).toBe(true);
    expect(loadConversation("c1")).toBeNull();
    // 로그인 flush 직전 resetPersistState()로 오염 캐시 제거 → 실제 기록됨.
    resetPersistState();
    expect(await persistSession(snap)).toBe(true);
    expect(loadConversation("c1")?.result.metaPrompt).toBe("recover");
  });
});

describe("flushPersist — 즉시 기록", () => {
  it("debounce 대기 없이 flush로 즉시 기록", async () => {
    schedulePersist(snapWith({ metaPrompt: "flushme" }));
    expect(loadConversation("c1")).toBeNull();
    await flushPersist();
    expect(loadConversation("c1")?.result.metaPrompt).toBe("flushme");
  });
});
