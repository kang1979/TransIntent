// settings.test.ts — SettingsStore 검증 (V9)
// setTheme/setLang이 saveSettings로 영속되고 hydrateSettings로 복원되는지.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadSettings } from "@/lib/storage";
import { useSettings } from "@/lib/settings-store";

beforeEach(() => {
  localStorage.clear();
  // zustand 싱글톤 격리 — 테스트 간 store 상태 누수 방지(순서 의존 flaky 방지).
  useSettings.setState({
    theme: "dark",
    lang: "ko",
    defaultTarget: undefined,
    noticeDismissed: false,
    personalContexts: [],
    personalContextEnabled: true,
    hydrated: false,
  });
});
afterEach(() => localStorage.clear());

// useSettings는 zustand 모듈 싱글톤 — 테스트 간 상태 격리를 위해 직접 스토리지 계층 검증 우선.
// store 자체 동작은 통합 경로(storage + store action)로 검증한다.

describe("settings store — storage 영속 (통합)", () => {
  it("초기 기본값: theme=dark, lang=ko", () => {
    const settings = loadSettings();
    expect(settings.theme).toBe("dark");
    expect(settings.lang).toBe("ko");
  });

  it("레거시 theme(vivid) 저장값은 dark로 정규화", () => {
    localStorage.setItem("transintent:settings", JSON.stringify({ theme: "vivid", lang: "ko" }));
    expect(loadSettings().theme).toBe("dark");
  });

  it("setTheme → saveSettings → loadSettings 라운드트립", async () => {
    // settings-store의 setTheme은 import side-effect가 있으므로 동적 import로 격리
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().setTheme("dark");
    const loaded = loadSettings();
    expect(loaded.theme).toBe("dark");
  });

  it("setLang → saveSettings → loadSettings 라운드트립", async () => {
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().setLang("en");
    const loaded = loadSettings();
    expect(loaded.lang).toBe("en");
  });

  it("hydrateSettings — localStorage 저장값을 store에 반영", async () => {
    const { saveSettings } = await import("@/lib/storage");
    const { useSettings } = await import("@/lib/settings-store");

    // localStorage에 직접 심기
    saveSettings({ theme: "light", lang: "en", quality: "max" });

    await useSettings.getState().hydrateSettings();
    const state = useSettings.getState();
    expect(state.theme).toBe("light");
    expect(state.lang).toBe("en");
    expect(state.quality).toBe("max");
    expect(state.hydrated).toBe(true);
  });

  it("setDefaultTarget → 영속 후 hydrate 복원, theme/lang 저장 시 보존", async () => {
    const { useSettings } = await import("@/lib/settings-store");

    useSettings.getState().setDefaultTarget("claude");
    expect(loadSettings().defaultTarget).toBe("claude");

    // 이후 theme 저장이 defaultTarget을 지우지 않아야 한다.
    useSettings.getState().setTheme("light");
    expect(loadSettings().defaultTarget).toBe("claude");

    await useSettings.getState().hydrateSettings();
    expect(useSettings.getState().defaultTarget).toBe("claude");
  });

  it("dismissNotice — noticeDismissed=true 영속 후 hydrate 시 복원", async () => {
    const { useSettings } = await import("@/lib/settings-store");

    useSettings.getState().dismissNotice();
    expect(localStorage.getItem("transintent:noticeDismissed")).toBe("true");

    // hydrate로 복원
    await useSettings.getState().hydrateSettings();
    expect(useSettings.getState().noticeDismissed).toBe(true);
  });
});

// 나의 기본 맥락 — CRUD·전역 토글·persist/hydrate
describe("settings store — 나의 기본 맥락", () => {
  it("레거시 저장값(필드 없음)은 personalContexts=[]·enabled=true로 정규화", () => {
    localStorage.setItem("transintent:settings", JSON.stringify({ theme: "dark", lang: "ko", quality: "fast" }));
    const s = loadSettings();
    expect(s.personalContexts).toEqual([]);
    expect(s.personalContextEnabled).toBe(true);
  });

  it("addPersonalContext → 항목 추가 + 영속, hydrate 복원", async () => {
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().addPersonalContext("직무", "마케터");
    const items = useSettings.getState().personalContexts;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: "직무", value: "마케터", source: "manual", enabled: true });
    // 영속 확인
    expect(loadSettings().personalContexts).toHaveLength(1);
    // hydrate 라운드트립
    useSettings.setState({ personalContexts: [] });
    await useSettings.getState().hydrateSettings();
    expect(useSettings.getState().personalContexts).toHaveLength(1);
  });

  it("addPersonalContext — 값이 비면 무시, 레이블 비면 '추가'", async () => {
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().addPersonalContext("무시", "   ");
    expect(useSettings.getState().personalContexts).toHaveLength(0);
    useSettings.getState().addPersonalContext("", "값만");
    expect(useSettings.getState().personalContexts[0].label).toBe("추가");
  });

  it("update/remove/toggle 개별 항목", async () => {
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().addPersonalContext("톤", "친근");
    const id = useSettings.getState().personalContexts[0].id;

    useSettings.getState().updatePersonalContext(id, { value: "격식" });
    expect(useSettings.getState().personalContexts[0].value).toBe("격식");

    useSettings.getState().togglePersonalContext(id);
    expect(useSettings.getState().personalContexts[0].enabled).toBe(false);
    expect(loadSettings().personalContexts![0].enabled).toBe(false); // 영속 확인

    useSettings.getState().removePersonalContext(id);
    expect(useSettings.getState().personalContexts).toHaveLength(0);
  });

  it("setPersonalContextEnabled 전역 토글 영속", async () => {
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().setPersonalContextEnabled(false);
    expect(useSettings.getState().personalContextEnabled).toBe(false);
    expect(loadSettings().personalContextEnabled).toBe(false);
  });

  it("resetPersonalContextRuntime — 런타임만 비우고 저장소는 보존(로그아웃 누수 방지)", async () => {
    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().addPersonalContext("직무", "마케터");
    expect(loadSettings().personalContexts).toHaveLength(1); // 저장됨(인증 꺼짐)

    useSettings.getState().resetPersonalContextRuntime();
    expect(useSettings.getState().personalContexts).toEqual([]); // 런타임 비워짐
    expect(useSettings.getState().personalContextEnabled).toBe(true);
    expect(loadSettings().personalContexts).toHaveLength(1); // 저장소는 그대로(회원 데이터 보존)
  });

  it("게스트 무저장: addPersonalContext는 런타임만 반영, 미저장", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false }); // 확정 게스트

    const { useSettings } = await import("@/lib/settings-store");
    useSettings.setState({ personalContexts: [] });
    useSettings.getState().addPersonalContext("직무", "마케터");

    expect(useSettings.getState().personalContexts).toHaveLength(1); // 런타임 반영
    expect(localStorage.getItem("transintent:settings")).toBeNull(); // 미저장

    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    useAuth.setState({ user: null, loading: false });
  });
});

// 게스트 무저장 게이트(§13-F) — 인증 켜짐 + 게스트면 설정을 localStorage에 쓰지 않는다.
describe("settings store — 게스트 무저장 게이트 (§13-F)", () => {
  afterEach(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false }); // 다른 테스트로 누수 방지
    localStorage.clear();
  });

  it("인증 켜짐 + 게스트: setTheme이 localStorage에 저장하지 않음 (런타임 반영만)", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false }); // 확정 게스트

    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().setTheme("light");

    // store(런타임)에는 반영되지만 localStorage에는 기록 안 됨.
    expect(useSettings.getState().theme).toBe("light");
    expect(localStorage.getItem("transintent:settings")).toBeNull();
  });

  it("인증 켜짐 + 게스트: dismissNotice가 noticeDismissed를 저장하지 않음", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    const { useAuth } = await import("@/lib/auth/useAuth");
    useAuth.setState({ user: null, loading: false });

    const { useSettings } = await import("@/lib/settings-store");
    useSettings.getState().dismissNotice();

    expect(useSettings.getState().noticeDismissed).toBe(true); // 런타임 반영
    expect(localStorage.getItem("transintent:noticeDismissed")).toBeNull(); // 미저장
  });
});
