// profiles.test.ts — My Context 프로필 저장 계층(키 분리·정렬·삭제·마이그레이션) + store 액션.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  saveProfile,
  loadProfile,
  listProfiles,
  deleteProfile,
  migrateProfile,
  STORAGE_KEYS,
} from "@/lib/storage";
import { SCHEMA_VERSION, type ContextItem, type ContextProfile, type StoredProfile } from "@/types";

const ctx = (label: string, value: string): ContextItem => ({
  id: `c-${label}`,
  category: "기타",
  label,
  value,
  source: "manual",
  enabled: true,
});

const makeProfile = (id: string, name: string, updatedAt = 1): ContextProfile => ({
  id,
  name,
  contexts: [ctx("톤", "친근"), ctx("대상", "초보자")],
  createdAt: 1,
  updatedAt,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("profiles 저장 계층", () => {
  it("saveProfile → loadProfile 라운드트립(맥락 보존)", () => {
    const p = makeProfile("p1", "블로그 기본");
    expect(saveProfile(p)).toBe(true);
    const loaded = loadProfile("p1");
    expect(loaded).toMatchObject({ id: "p1", name: "블로그 기본" });
    expect(loaded?.contexts).toHaveLength(2);
    expect(loaded?.contexts[0]).toMatchObject({ label: "톤", value: "친근" });
  });

  it("listProfiles — updatedAt 내림차순 정렬", () => {
    saveProfile(makeProfile("a", "A", 10));
    saveProfile(makeProfile("b", "B", 30));
    saveProfile(makeProfile("c", "C", 20));
    expect(listProfiles().map((m) => m.id)).toEqual(["b", "c", "a"]);
  });

  it("deleteProfile — 본문·인덱스 동시 제거", () => {
    saveProfile(makeProfile("p1", "X"));
    saveProfile(makeProfile("p2", "Y"));
    deleteProfile("p1");
    expect(loadProfile("p1")).toBeNull();
    expect(listProfiles().map((m) => m.id)).toEqual(["p2"]);
    expect(localStorage.getItem(STORAGE_KEYS.PROFILE_PREFIX + "p1")).toBeNull();
  });

  it("loadProfile — 없는 id는 null", () => {
    expect(loadProfile("nope")).toBeNull();
  });

  it("migrateProfile — schemaVersion을 현재 버전으로 스탬프", () => {
    const stale = { ...makeProfile("p1", "X"), schemaVersion: 0 } as StoredProfile;
    expect(migrateProfile(stale).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("대화 인덱스 키와 분리(프로필 저장이 conv 인덱스를 오염하지 않음)", () => {
    saveProfile(makeProfile("p1", "X"));
    expect(localStorage.getItem(STORAGE_KEYS.INDEX_KEY)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.PROFILES_INDEX_KEY)).not.toBeNull();
  });

  it("saveProfile — 본문 write 실패(quota) 시 false, 인덱스 미오염", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(saveProfile(makeProfile("p1", "X"))).toBe(false);
    vi.restoreAllMocks();
    expect(listProfiles()).toEqual([]);
  });
});

// 인증 꺼짐(env 없음) → selectBackend=local → storage.ts(localStorage) 경유. 액션은 async.
describe("useProfiles store", () => {
  it("saveAsProfile → 목록 반영, 빈 이름/맥락은 거부", async () => {
    const { useProfiles } = await import("@/lib/profiles-store");
    useProfiles.setState({ profiles: [], hydrated: false });

    expect(await useProfiles.getState().saveAsProfile("", [ctx("톤", "친근")])).toBe(false);
    expect(await useProfiles.getState().saveAsProfile("이름", [])).toBe(false);

    expect(await useProfiles.getState().saveAsProfile("내 프로필", [ctx("톤", "친근")])).toBe(true);
    expect(useProfiles.getState().profiles.some((p) => p.name === "내 프로필")).toBe(true);
  });

  it("updateProfile — 이름 변경(id·createdAt 보존, updatedAt 갱신)", async () => {
    const { useProfiles } = await import("@/lib/profiles-store");
    useProfiles.setState({ profiles: [], hydrated: false });
    saveProfile(makeProfile("p1", "이전 이름", 100)); // createdAt=1, updatedAt=100
    await useProfiles.getState().hydrateProfiles();

    expect(await useProfiles.getState().updateProfile("p1", { name: "새 이름" })).toBe(true);
    const loaded = loadProfile("p1");
    expect(loaded).toMatchObject({ id: "p1", name: "새 이름", createdAt: 1 });
    expect(loaded!.updatedAt).toBeGreaterThan(100); // 갱신됨
    expect(loaded!.contexts).toHaveLength(2); // 내용 보존
    expect(useProfiles.getState().profiles[0].name).toBe("새 이름"); // 목록 반영
  });

  it("updateProfile — 내용 편집(맥락 교체)", async () => {
    const { useProfiles } = await import("@/lib/profiles-store");
    useProfiles.setState({ profiles: [], hydrated: false });
    saveProfile(makeProfile("p1", "X"));

    expect(await useProfiles.getState().updateProfile("p1", { contexts: [ctx("출력", "표")] })).toBe(true);
    const loaded = loadProfile("p1");
    expect(loaded!.contexts).toHaveLength(1);
    expect(loaded!.contexts[0]).toMatchObject({ label: "출력", value: "표" });
    expect(loaded!.name).toBe("X"); // 이름 보존
  });

  it("updateProfile — 없는 id·빈 이름·빈 맥락은 false", async () => {
    const { useProfiles } = await import("@/lib/profiles-store");
    saveProfile(makeProfile("p1", "X"));
    expect(await useProfiles.getState().updateProfile("nope", { name: "새" })).toBe(false);
    expect(await useProfiles.getState().updateProfile("p1", { name: "   " })).toBe(false);
    expect(await useProfiles.getState().updateProfile("p1", { contexts: [] })).toBe(false);
  });
});

// 게스트 무저장 게이트(§13-F) — 인증 켜짐 + 게스트면 프로필을 저장하지 않는다.
describe("useProfiles store — 게스트 무저장 게이트 (§13-F)", () => {
  afterEach(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false });
    localStorage.clear();
  });

  it("인증 켜짐 + 게스트: saveAsProfile은 false 반환·미저장", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false }); // 확정 게스트

    const { useProfiles } = await import("@/lib/profiles-store");
    useProfiles.setState({ profiles: [], hydrated: false });

    // 인증 켜짐 + user null → selectBackend=noop → saveProfile false(미저장).
    expect(await useProfiles.getState().saveAsProfile("게스트 프로필", [ctx("톤", "친근")])).toBe(false);
    expect(useProfiles.getState().profiles).toEqual([]);
    expect(localStorage.getItem(STORAGE_KEYS.PROFILES_INDEX_KEY)).toBeNull();
  });
});
