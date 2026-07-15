// context-panel-profile.test.tsx — 프로필 저장 실패(quota/서버) 시 무음 실패 방지 + 파괴적 동작 게이트.
// A5: 프로필 CRUD가 selectBackend() 경유 async. 인증 꺼짐=local(storage) / 로그인=server-client(브라우저 Supabase).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import type { ContextItem } from "@/types";

// storage 계층 — saveProfile 성공/실패를 테스트가 제어(local 백엔드 경로).
const saveProfileMock = vi.fn((..._args: unknown[]) => true);
vi.mock("@/lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage")>();
  return { ...actual, saveProfile: (...args: Parameters<typeof actual.saveProfile>) => saveProfileMock(...args) };
});

// 브라우저 Supabase — 로그인 사용자 경로(server-client)가 실제 네트워크를 타지 않도록 스텁.
// upsert가 에러를 반환 → core가 throw → server 백엔드 saveGuard가 false로 흡수(서버 저장 실패 시뮬).
vi.mock("@/lib/auth/client", () => ({
  getSupabaseBrowser: () => ({
    from: () => ({ upsert: () => Promise.resolve({ error: { message: "fail" } }) }),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
  }),
}));

import { useSession } from "@/lib/store";
import { useToast } from "@/lib/toast-store";
import { useProfiles } from "@/lib/profiles-store";
import { useAuth, GUEST_SYNC_HINT } from "@/lib/auth/useAuth";
import { ContextPanel } from "@/components/ContextPanel/ContextPanel";
import type { ContextProfile } from "@/types";

const CTX: ContextItem = { id: "c1", category: "제약", label: "예산", value: "3만원", source: "manual", enabled: true };
const PROFILE: ContextProfile = {
  id: "p1",
  name: "내 프로필",
  contexts: [{ id: "pc1", category: "선호", label: "톤", value: "격식", source: "manual", enabled: true }],
  createdAt: 1,
  updatedAt: 1,
};

// 실제 storage(모킹 안 된 원본)로 프로필을 심고 메모리 목록을 동기화 — 칩이 렌더되도록.
async function seedProfile(p: ContextProfile) {
  const storage = await vi.importActual<typeof import("@/lib/storage")>("@/lib/storage");
  storage.saveProfile(p);
  await act(async () => {
    await useProfiles.getState().hydrateProfiles();
  });
}

beforeEach(() => {
  localStorage.clear();
  saveProfileMock.mockReset().mockReturnValue(true);
  act(() => useSession.getState().reset());
  act(() => useSession.setState({ stage: "questions", contexts: [CTX] }));
  useToast.setState({ toasts: [] });
});

function openSaveForm() {
  render(<ContextPanel />);
  fireEvent.click(screen.getByRole("button", { name: "현재 맥락 저장" }));
  fireEvent.change(screen.getByLabelText("프로필 이름"), { target: { value: "내 프로필" } });
}

describe("ContextPanel — 프로필 저장 실패 알림", () => {
  it("저장 실패(quota) → 에러 토스트 + 폼 유지(이름 보존)", async () => {
    saveProfileMock.mockReturnValue(false);
    openSaveForm();
    fireEvent.click(screen.getByRole("button", { name: "프로필 저장" }));

    await waitFor(() => expect(useToast.getState().toasts).toHaveLength(1));
    const toasts = useToast.getState().toasts;
    expect(toasts[0].variant).toBe("error");
    expect(toasts[0].message).toContain("프로필 저장에 실패");
    // 폼이 닫히지 않고 이름 보존 → 재시도 가능
    expect((screen.getByLabelText("프로필 이름") as HTMLInputElement).value).toBe("내 프로필");
  });

  it("저장 성공 → success 토스트 + 폼 닫힘", async () => {
    openSaveForm();
    fireEvent.click(screen.getByRole("button", { name: "프로필 저장" }));

    await waitFor(() => expect(useToast.getState().toasts).toHaveLength(1));
    expect(useToast.getState().toasts[0].variant).toBe("success");
    await waitFor(() => expect(screen.queryByLabelText("프로필 이름")).toBeNull());
  });

  // 게스트(noop 백엔드)는 저장이 막혀 로그인 유도 문구, 로그인 사용자는 서버 저장 실패 → 원문(유도 없음)으로 분기.
  it("게스트(인증 켜짐) 저장 → 로그인 유도 / 로그인 사용자 저장 실패 → 원문 그대로", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_test";
    try {
      // 게스트: selectBackend=noop → saveProfile false → localPersistAllowed=false → 로그인 유도 info.
      useAuth.setState({ user: null, loading: false });
      openSaveForm();
      fireEvent.click(screen.getByRole("button", { name: "프로필 저장" }));
      await waitFor(() =>
        expect(useToast.getState().toasts[0]?.message).toContain("로그인하면 My Context 프로필을 저장할 수 있어요"),
      );

      // 로그인 사용자: selectBackend=server → 서버 저장 실패 → 원문 그대로(게스트 유도 없음).
      useToast.setState({ toasts: [] });
      useAuth.setState({ user: { id: "u1" } as never, loading: false });
      fireEvent.click(screen.getByRole("button", { name: "프로필 저장" }));
      await waitFor(() => expect(useToast.getState().toasts[0]?.message).toContain("프로필 저장에 실패"));
      expect(useToast.getState().toasts[0].message).not.toContain(GUEST_SYNC_HINT);
    } finally {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      useAuth.setState({ user: null, loading: false });
    }
  });
});

describe("ContextPanel — 파괴적 동작 확인 게이트 + 저장 취소", () => {
  beforeEach(() => {
    act(() => useProfiles.setState({ profiles: [], hydrated: false }));
  });

  it("덮어쓰기 모드로 칩 클릭 → 확인 모달, 확정 시 맥락 교체", async () => {
    await seedProfile(PROFILE);
    render(<ContextPanel />);

    fireEvent.click(screen.getByRole("radio", { name: "덮어쓰기" }));
    fireEvent.click(screen.getByRole("button", { name: "내 프로필" }));

    // 확인 모달이 뜨고 아직 교체되지 않음.
    expect(screen.getByRole("dialog", { name: "덮어쓰기 확인" })).toBeTruthy();
    expect(useSession.getState().contexts.map((c) => c.id)).toEqual(["c1"]);

    fireEvent.click(screen.getByRole("button", { name: "덮어쓰기" }));
    await waitFor(() => expect(useSession.getState().contexts.map((c) => c.label)).toEqual(["톤"]));
  });

  it("덮어쓰기 확인 모달 취소 → 맥락 보존", async () => {
    await seedProfile(PROFILE);
    render(<ContextPanel />);

    fireEvent.click(screen.getByRole("radio", { name: "덮어쓰기" }));
    fireEvent.click(screen.getByRole("button", { name: "내 프로필" }));
    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useSession.getState().contexts.map((c) => c.id)).toEqual(["c1"]);
  });

  it("추가 모드는 확인 없이 즉시 추가(모달 없음)", async () => {
    await seedProfile(PROFILE);
    render(<ContextPanel />);

    // 기본 loadMode는 append.
    fireEvent.click(screen.getByRole("button", { name: "내 프로필" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(useSession.getState().contexts.map((c) => c.label)).toEqual(["예산", "톤"]));
  });

  it("프로필 삭제 X → 확인 모달, 확정 시 제거", async () => {
    await seedProfile(PROFILE);
    render(<ContextPanel />);

    fireEvent.click(screen.getByRole("button", { name: '"내 프로필" 프로필 삭제' }));
    expect(screen.getByRole("dialog", { name: "프로필 삭제 확인" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "삭제" }));
    await waitFor(() => expect(useProfiles.getState().profiles.find((p) => p.id === "p1")).toBeUndefined());
  });

  it("저장 폼 취소 버튼 → 폼 닫힘", () => {
    render(<ContextPanel />);
    fireEvent.click(screen.getByRole("button", { name: "현재 맥락 저장" }));
    expect(screen.getByLabelText("프로필 이름")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "저장 취소" }));
    expect(screen.queryByLabelText("프로필 이름")).toBeNull();
  });
});
