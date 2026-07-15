// 타깃 플랫폼별 메타프롬프트 최적화 — 가이드 주입·캐싱 불변·mock 마커.
import { describe, it, expect } from "vitest";
import {
  assembleGenerateMessages,
  assembleCritiqueMessages,
  buildGenerateSystem,
  buildFastGenerateSystem,
  isPlatformTarget,
  PLATFORM_LABEL,
  type PlatformTarget,
} from "@/lib/llm/prompts";
import { mockMetaPrompt } from "@/lib/llm/mock";
import { Body } from "@/app/api/generate/route";
import type { ContextItem, IntentBrief } from "@/types";

const CTX: ContextItem[] = [
  { id: "c1", category: "역할", label: "역할", value: "카피라이터", source: "manual", enabled: true },
];
const BRIEF: IntentBrief = {
  goal: "제품 소개 문구 작성",
  audience: "일반 소비자",
  implicitNeeds: [],
  successCriteria: [],
  risks: [],
  recommendedStructure: "",
};
const ALL: PlatformTarget[] = ["chatgpt", "claude", "gemini", "grok", "perplexity"];

function userText(msgs: ReturnType<typeof assembleGenerateMessages>): string {
  return msgs.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
}

describe("isPlatformTarget 가드", () => {
  it("지원 5종만 true", () => {
    for (const t of ALL) expect(isPlatformTarget(t)).toBe(true);
  });
  it("임의 문자열·undefined·비문자열은 false", () => {
    expect(isPlatformTarget("gpt")).toBe(false);
    expect(isPlatformTarget(undefined)).toBe(false);
    expect(isPlatformTarget(123)).toBe(false);
    expect(isPlatformTarget("")).toBe(false);
  });
});

describe("assembleGenerateMessages — 타깃 튜닝 주입", () => {
  it("target 없으면 튜닝 섹션 부재(중립)", () => {
    const text = userText(assembleGenerateMessages(CTX, [], "ko"));
    expect(text).not.toContain("Target-model tailoring");
  });

  it("target 있으면 튜닝 헤더 + authoritative + 이식성 문구 포함", () => {
    const text = userText(assembleGenerateMessages(CTX, [], "ko", undefined, "claude"));
    expect(text).toContain("# Target-model tailoring");
    expect(text).toContain("This target selection is authoritative");
    expect(text).toContain("do not rely on syntax unique to one model"); // 이식성
    expect(text).toContain("Claude"); // 라벨
  });

  it("각 플랫폼은 자기 라벨과 고유 가이드 문구를 넣는다", () => {
    const distinctive: Record<PlatformTarget, string> = {
      chatgpt: "numbered steps",
      claude: "long context",
      gemini: "concise",
      grok: "conversational",
      perplexity: "cite",
    };
    for (const t of ALL) {
      const text = userText(assembleGenerateMessages(CTX, [], "en", undefined, t));
      expect(text).toContain(PLATFORM_LABEL[t]);
      expect(text.toLowerCase()).toContain(distinctive[t]);
    }
  });

  it("fast(brief 없음)·max(brief 있음) 양쪽에서 튜닝 섹션이 마지막에 온다", () => {
    const fast = userText(assembleGenerateMessages(CTX, [], "ko", undefined, "grok"));
    const max = userText(assembleGenerateMessages(CTX, [], "ko", BRIEF, "grok"));
    expect(fast).toContain("Target-model tailoring");
    // brief 섹션보다 뒤(authoritative)
    expect(max.indexOf("Target-model tailoring")).toBeGreaterThan(max.indexOf("Intent brief"));
  });

  it("critique 메시지도 target 있으면 튜닝 섹션 포함", () => {
    const text = userText(assembleCritiqueMessages(BRIEF, "초안", "ko", "perplexity"));
    expect(text).toContain("Target-model tailoring");
    expect(text).toContain("Perplexity");
  });
});

describe("캐싱 프리픽스 불변(회귀 가드)", () => {
  it("system 프롬프트는 target과 무관하게 고정", () => {
    // system 빌더는 target 인자를 받지 않는다 — 프리픽스가 갈라지지 않음(§8).
    const a = buildGenerateSystem();
    const b = buildFastGenerateSystem();
    expect(a).not.toContain("ChatGPT");
    expect(a).not.toContain("Perplexity");
    expect(b).not.toContain("Target-model tailoring");
  });
});

describe("route Body — target 검증·중립 강등", () => {
  const base = { contexts: CTX, messages: [], lang: "ko", mode: "max" };

  it("유효 target은 파싱", () => {
    const r = Body.safeParse({ ...base, target: "claude" });
    expect(r.success && r.data.target).toBe("claude");
  });

  it("무효 target은 400이 아니라 undefined로 강등하고 다른 필드는 정상 파싱", () => {
    const r = Body.safeParse({ ...base, target: "gpt" });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.target).toBeUndefined(); // catch(undefined)
      expect(r.data.mode).toBe("max"); // 타 필드 무영향
      expect(r.data.lang).toBe("ko");
    }
  });

  it("target 생략도 정상(중립)", () => {
    const r = Body.safeParse(base);
    expect(r.success && r.data.target).toBeUndefined();
  });
});

describe("mockMetaPrompt — 결정적 플랫폼 마커", () => {
  it("target 있으면 optimized 마커 포함, 없으면 미포함", () => {
    expect(mockMetaPrompt(CTX, [], "ko", undefined, "claude")).toContain("optimized for Claude");
    expect(mockMetaPrompt(CTX, [], "en", undefined, "perplexity")).toContain("optimized for Perplexity");
    expect(mockMetaPrompt(CTX, [], "ko", undefined, undefined)).not.toContain("optimized for");
  });

  it("동일 입력은 결정적(마커 포함 전체 동일)", () => {
    const a = mockMetaPrompt(CTX, [], "ko", undefined, "gemini");
    const b = mockMetaPrompt(CTX, [], "ko", undefined, "gemini");
    expect(a).toBe(b);
  });
});
