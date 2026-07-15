// store-backend.test.ts — A5 저장 백엔드 추상화(local/noop/select) 단위 검증.
// server-client(브라우저 Supabase)는 store-backend-server.test(core 경유)가 커버하므로 여기선 로컬/선택 로직만.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { localBackend } from "@/lib/store-backend/local";
import { noopBackend } from "@/lib/store-backend/noop";
import { selectBackend } from "@/lib/store-backend/select";
import { serverBackend } from "@/lib/store-backend/server-client";
import { useAuth } from "@/lib/auth/useAuth";
import type { Conversation, ContextProfile } from "@/types";

const conv = (id: string): Conversation => ({
  id,
  title: "T",
  createdAt: 1,
  updatedAt: 2,
  originalPrompt: "p",
  contexts: [],
  questions: [],
  messages: [],
  result: { metaPrompt: "m", version: 1 },
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  useAuth.setState({ user: null, loading: false });
  localStorage.clear();
});

describe("localBackend — storage.ts async 래핑", () => {
  it("대화 저장/조회/목록/삭제 라운드트립(localStorage)", async () => {
    expect(await localBackend.saveConversation(conv("c1"))).toBe(true);
    expect((await localBackend.loadConversation("c1"))?.title).toBe("T");
    expect((await localBackend.listConversations()).map((m) => m.id)).toEqual(["c1"]);
    await localBackend.deleteConversation("c1");
    expect(await localBackend.loadConversation("c1")).toBeNull();
  });

  it("설정은 항상 non-null(기본값 포함)", async () => {
    const s = await localBackend.loadSettings();
    expect(s).not.toBeNull();
    expect(s?.theme).toBe("dark");
  });

  it("프로필 저장/조회", async () => {
    const p: ContextProfile = { id: "p1", name: "N", contexts: [], createdAt: 1, updatedAt: 2 };
    expect(await localBackend.saveProfile(p)).toBe(true);
    expect((await localBackend.loadProfile("p1"))?.name).toBe("N");
  });
});

describe("noopBackend — 무저장", () => {
  it("읽기=빈값, 대화 저장=성공 no-op, 프로필 저장=false", async () => {
    expect(await noopBackend.listConversations()).toEqual([]);
    expect(await noopBackend.loadConversation("x")).toBeNull();
    expect(await noopBackend.saveConversation(conv("c1"))).toBe(true); // 무음 no-op(실패 아님)
    expect(await noopBackend.loadSettings()).toBeNull(); // 소비자가 기본값 유지
    expect(await noopBackend.listProfiles()).toEqual([]);
    expect(await noopBackend.saveProfile({ id: "p", name: "n", contexts: [], createdAt: 1, updatedAt: 2 })).toBe(false);
    // 실제로 아무것도 저장되지 않음
    expect(localStorage.length).toBe(0);
  });
});

describe("selectBackend — 인증 상태별 백엔드 선택", () => {
  it("인증 꺼짐(env 없음) → local", () => {
    expect(selectBackend()).toBe(localBackend);
  });

  it("인증 켜짐 + 로그인 → server-client", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_x";
    useAuth.setState({ user: { id: "u1" } as never, loading: false });
    expect(selectBackend()).toBe(serverBackend);
  });

  it("인증 켜짐 + 게스트(user null) → noop", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_x";
    useAuth.setState({ user: null, loading: false });
    expect(selectBackend()).toBe(noopBackend);
  });
});
