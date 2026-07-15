// A4 서버 데이터 레이어 — 순수 매퍼(toRow/fromRow) + repo CRUD.
// Supabase 클라이언트는 vi.mock으로 대체 — env·실 DB 없이 결정적(§8). RLS 격리 통합은 게이트 밖(C3).
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { SCHEMA_VERSION, type Conversation, type ContextProfile, type Settings } from "@/types";

vi.mock("@/lib/auth/server", () => ({ getSupabaseServer: vi.fn() }));
import { getSupabaseServer } from "@/lib/auth/server";
import * as repo from "@/lib/store-backend/server";

const mockedGet = getSupabaseServer as unknown as Mock;

const makeConv = (over: Partial<Conversation> = {}): Conversation => ({
  id: "c1",
  title: "테스트",
  createdAt: 1000,
  updatedAt: 2000,
  originalPrompt: "원본",
  preset: "coding",
  contexts: [{ id: "x", category: "제약", label: "예산", value: "3만", source: "manual", enabled: true }],
  questions: [{ id: "q1", text: "?", type: "short", skipped: false }],
  result: { metaPrompt: "결과", version: 2 },
  messages: [{ role: "user", content: "안녕" }],
  approxTokens: 42,
  ...over,
});

/** Supabase 클라이언트 스텁 — 체이닝 기록 + 프리셋 결과 반환(thenable). */
function makeSupabase(opts: { result?: { data: unknown; error: unknown }; user?: { id: string } | null; getUserError?: unknown } = {}) {
  const calls = {
    table: null as string | null,
    select: null as string | null,
    order: null as { col: string; ascending?: boolean } | null,
    eqs: [] as { col: string; val: unknown }[],
    upsert: null as { payload: Record<string, unknown>; options?: unknown } | null,
    update: null as Record<string, unknown> | null,
    deleteCalled: false,
    maybeSingle: false,
  };
  const result = opts.result ?? { data: null, error: null };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const builder: any = {
    select: (cols: string) => ((calls.select = cols), builder),
    order: (col: string, o: { ascending?: boolean }) => ((calls.order = { col, ...o }), builder),
    eq: (col: string, val: unknown) => (calls.eqs.push({ col, val }), builder),
    upsert: (payload: Record<string, unknown>, options?: unknown) => ((calls.upsert = { payload, options }), builder),
    update: (payload: Record<string, unknown>) => ((calls.update = payload), builder),
    delete: () => ((calls.deleteCalled = true), builder),
    maybeSingle: () => ((calls.maybeSingle = true), Promise.resolve(result)),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej),
  };
  const client = {
    from: (table: string) => ((calls.table = table), builder),
    auth: {
      getUser: vi.fn(async () =>
        opts.getUserError
          ? { data: { user: null }, error: opts.getUserError }
          : { data: { user: opts.user ?? null }, error: null }
      ),
    },
  };
  return { client, calls };
}

beforeEach(() => mockedGet.mockReset());

describe("순수 매퍼 — Conversation", () => {
  it("toConversationRow: 필드/케이스 변환 + user_id 주입 + 시간 ISO", () => {
    const row = repo.toConversationRow(makeConv(), "user-9");
    expect(row.user_id).toBe("user-9");
    expect(row.original_prompt).toBe("원본");
    expect(row.approx_tokens).toBe(42);
    expect(row.schema_version).toBe(SCHEMA_VERSION);
    expect(row.created_at).toBe(new Date(1000).toISOString());
    // §4-C ②: updated_at은 conv.updatedAt에서 명시 기록(자동 트리거 없음)
    expect(row.updated_at).toBe(new Date(2000).toISOString());
    // JSONB는 camelCase 그대로
    expect(row.contexts[0].label).toBe("예산");
  });

  it("toConversationRow: preset/approxTokens 미보유 → null", () => {
    const row = repo.toConversationRow(makeConv({ preset: undefined, approxTokens: undefined }), "u");
    expect(row.preset).toBeNull();
    expect(row.approx_tokens).toBeNull();
  });

  it("라운드트립(domain→row→domain) 무손상", () => {
    const conv = makeConv();
    const back = repo.fromConversationRow(repo.toConversationRow(conv, "u"));
    expect(back).toEqual(conv);
  });

  it("fromRow: result가 null·빈 객체여도 유효 기본으로 정규화(§4-C ①)", () => {
    const base = repo.toConversationRow(makeConv(), "u");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(repo.fromConversationRow({ ...base, result: null as any }).result).toEqual({ metaPrompt: "", version: 0 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(repo.fromConversationRow({ ...base, result: {} as any }).result).toEqual({ metaPrompt: "", version: 0 });
  });

  it("fromRow: schema_version 0 → migrate 통과(필드 무손상)", () => {
    const row = { ...repo.toConversationRow(makeConv({ title: "유지" }), "u"), schema_version: 0 };
    const back = repo.fromConversationRow(row);
    expect(back.title).toBe("유지");
    expect(back.result.metaPrompt).toBe("결과");
  });
});

describe("순수 매퍼 — Profile / Settings", () => {
  const profile: ContextProfile = {
    id: "p1",
    name: "내 프로필",
    contexts: [{ id: "a", category: "톤", label: "격식", value: "높임", source: "manual", enabled: true }],
    createdAt: 5000,
    updatedAt: 6000,
  };

  it("Profile 라운드트립 무손상", () => {
    expect(repo.fromProfileRow(repo.toProfileRow(profile, "u"))).toEqual(profile);
  });

  it("Settings 라운드트립 + defaultTarget↔default_target(null)", () => {
    const s: Settings = { theme: "light", lang: "en", quality: "max", defaultTarget: "chatgpt" };
    const row = repo.toSettingsRow(s, "u");
    expect(row.user_id).toBe("u");
    expect(row.default_target).toBe("chatgpt");
    expect(repo.fromSettingsRow(row)).toMatchObject(s);

    const noTarget = repo.toSettingsRow({ theme: "dark", lang: "ko", quality: "fast" }, "u");
    expect(noTarget.default_target).toBeNull();
    expect(repo.fromSettingsRow(noTarget).defaultTarget).toBeUndefined();
  });

  it("fromSettingsRow: 이상값 방어(theme/quality/lang 폴백)", () => {
    const s = repo.fromSettingsRow({ user_id: "u", theme: "vivid", lang: "fr", default_target: null, quality: "turbo", updated_at: "" });
    expect(s).toMatchObject({ theme: "dark", lang: "ko", quality: "fast" });
  });
});

describe("repo CRUD (Supabase mock)", () => {
  it("listConversations: 명시 프로젝션 + updated_at desc 정렬, ms 변환", async () => {
    const { client, calls } = makeSupabase({
      result: { data: [{ id: "c1", title: "T", updated_at: "1970-01-01T00:00:02.000Z" }], error: null },
    });
    mockedGet.mockResolvedValue(client);

    const list = await repo.listConversations();
    expect(calls.table).toBe("conversations");
    expect(calls.select).toBe("id,title,updated_at"); // select * 금지
    expect(calls.order).toEqual({ col: "updated_at", ascending: false });
    expect(list).toEqual([{ id: "c1", title: "T", updatedAt: 2000 }]);
  });

  it("loadConversation: 행 있으면 fromRow, 없으면 null", async () => {
    const row = repo.toConversationRow(makeConv(), "u");
    const found = makeSupabase({ result: { data: row, error: null } });
    mockedGet.mockResolvedValue(found.client);
    expect((await repo.loadConversation("c1"))?.title).toBe("테스트");
    expect(found.calls.eqs).toEqual([{ col: "id", val: "c1" }]);
    expect(found.calls.maybeSingle).toBe(true);

    const missing = makeSupabase({ result: { data: null, error: null } });
    mockedGet.mockResolvedValue(missing.client);
    expect(await repo.loadConversation("nope")).toBeNull();
  });

  it("saveConversation: upsert 페이로드에 user_id + 명시 updated_at, onConflict id", async () => {
    const { client, calls } = makeSupabase({ user: { id: "user-7" }, result: { data: null, error: null } });
    mockedGet.mockResolvedValue(client);

    await repo.saveConversation(makeConv());
    expect(calls.upsert?.payload.user_id).toBe("user-7");
    expect(calls.upsert?.payload.updated_at).toBe(new Date(2000).toISOString());
    expect(calls.upsert?.options).toEqual({ onConflict: "id" });
  });

  it("saveConversation: 미인증(getUser user 없음) → throw", async () => {
    const { client } = makeSupabase({ user: null, result: { data: null, error: null } });
    mockedGet.mockResolvedValue(client);
    await expect(repo.saveConversation(makeConv())).rejects.toThrow(/인증/);
  });

  it("renameConversation: 빈 제목은 no-op, 유효하면 update에 title+명시 updated_at", async () => {
    const noop = makeSupabase({ result: { data: null, error: null } });
    mockedGet.mockResolvedValue(noop.client);
    await repo.renameConversation("c1", "   ");
    expect(noop.calls.update).toBeNull(); // 트림 후 빈 값 → 쿼리 미실행

    const ok = makeSupabase({ result: { data: null, error: null } });
    mockedGet.mockResolvedValue(ok.client);
    await repo.renameConversation("c1", "  새 제목  ");
    expect(ok.calls.update?.title).toBe("새 제목");
    expect(typeof ok.calls.update?.updated_at).toBe("string"); // §4-C ②: 정렬용 명시 기록
    expect(ok.calls.eqs).toEqual([{ col: "id", val: "c1" }]);
  });

  it("saveSettings: upsert onConflict user_id + user_id 주입", async () => {
    const { client, calls } = makeSupabase({ user: { id: "user-3" }, result: { data: null, error: null } });
    mockedGet.mockResolvedValue(client);
    await repo.saveSettings({ theme: "dark", lang: "ko", quality: "fast" });
    expect(calls.table).toBe("user_settings");
    expect(calls.upsert?.payload.user_id).toBe("user-3");
    expect(calls.upsert?.options).toEqual({ onConflict: "user_id" });
  });

  it("saveProfile: 미인증 → throw / loadProfile 없으면 null", async () => {
    const unauth = makeSupabase({ user: null, result: { data: null, error: null } });
    mockedGet.mockResolvedValue(unauth.client);
    await expect(
      repo.saveProfile({ id: "p1", name: "n", contexts: [], createdAt: 1, updatedAt: 2 })
    ).rejects.toThrow(/인증/);

    const missing = makeSupabase({ result: { data: null, error: null } });
    mockedGet.mockResolvedValue(missing.client);
    expect(await repo.loadProfile("nope")).toBeNull();
  });

  it("읽기 경로도 DB error면 throw(listConversations)", async () => {
    const { client } = makeSupabase({ result: { data: null, error: { message: "boom" } } });
    mockedGet.mockResolvedValue(client);
    await expect(repo.listConversations()).rejects.toBeTruthy();
  });

  it("deleteConversation: delete + eq(id)", async () => {
    const { client, calls } = makeSupabase({ result: { data: null, error: null } });
    mockedGet.mockResolvedValue(client);
    await repo.deleteConversation("c1");
    expect(calls.deleteCalled).toBe(true);
    expect(calls.eqs).toEqual([{ col: "id", val: "c1" }]);
  });

  it("saveConversation: DB error → throw", async () => {
    const { client } = makeSupabase({ user: { id: "u" }, result: { data: null, error: { message: "boom" } } });
    mockedGet.mockResolvedValue(client);
    await expect(repo.saveConversation(makeConv())).rejects.toBeTruthy();
  });

  it("loadSettings: 행 없으면 null / listProfiles: 프로젝션", async () => {
    const noSettings = makeSupabase({ result: { data: null, error: null } });
    mockedGet.mockResolvedValue(noSettings.client);
    expect(await repo.loadSettings()).toBeNull();
    expect(noSettings.calls.table).toBe("user_settings");

    const profiles = makeSupabase({ result: { data: [], error: null } });
    mockedGet.mockResolvedValue(profiles.client);
    await repo.listProfiles();
    expect(profiles.calls.select).toBe("id,name,updated_at");
    expect(profiles.calls.order).toEqual({ col: "updated_at", ascending: false });
  });
});
