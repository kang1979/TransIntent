// lib/llm/prompts.ts 단위테스트 — NON-NEGOTIABLE 불변식(§2 user 역할만·§8 안정 프리픽스)과
// 순수 조립 함수 경계를 검증. platform-tailoring.test.ts는 타깃 부분만 다루므로 여기서 나머지를 보강.
import { describe, it, expect } from "vitest";
import {
  buildIntentSystem,
  buildGenerateSystem,
  buildFastGenerateSystem,
  buildCritiqueSystem,
  buildQuestionsSystem,
  assembleIntentMessages,
  assembleGenerateMessages,
  assembleCritiqueMessages,
  buildQuestionsUserMessage,
  isPlatformTarget,
} from "@/lib/llm/prompts";
import type { ContextItem, IntentBrief, Message } from "@/types";

const CTX: ContextItem[] = [
  { id: "ctx-request", category: "목표", label: "요청", value: "제주 여행 일정", source: "manual", enabled: true },
  { id: "ctx-secret", category: "제약", label: "숨김", value: "이건 비활성", source: "manual", enabled: false },
];

const MSGS: Message[] = [
  { role: "user", content: "예산은 100만원" },
  { role: "assistant", content: "무시되어야 함" },
];

const BRIEF: IntentBrief = {
  goal: "여행 일정 생성",
  audience: "일반 여행자",
  implicitNeeds: ["구체적일 것"],
  targetAI: undefined,
  successCriteria: ["목표 달성", "대상 적합"],
  risks: ["막연함"],
  recommendedStructure: "역할, 맥락, 작업",
};

const SYSTEM_BUILDERS = [
  ["buildIntentSystem", buildIntentSystem],
  ["buildGenerateSystem", buildGenerateSystem],
  ["buildFastGenerateSystem", buildFastGenerateSystem],
  ["buildCritiqueSystem", buildCritiqueSystem],
  ["buildQuestionsSystem", buildQuestionsSystem],
] as const;

describe("system 프리픽스 안정성 (§8 프롬프트 캐싱)", () => {
  it.each(SYSTEM_BUILDERS)("%s는 인자 없이 결정적 문자열 반환", (_name, fn) => {
    expect(fn()).toBe(fn()); // 호출마다 동일(가변부 미포함)
    expect(fn().length).toBeGreaterThan(50);
  });

  it("system 텍스트에는 사용자 값·lang이 포함되지 않음(안정 프리픽스)", () => {
    for (const [, fn] of SYSTEM_BUILDERS) {
      const s = fn();
      expect(s).not.toContain("제주 여행 일정"); // 사용자 값
      expect(s).not.toContain("예산은 100만원");
      expect(s).not.toContain("lang: ko"); // lang은 user 메시지로만
    }
  });
});

describe("assemble* 메시지 (§2 user 역할만)", () => {
  it("모든 조립 함수는 user 역할 메시지만 반환", () => {
    const all = [
      ...assembleIntentMessages(CTX, MSGS, "ko"),
      ...assembleGenerateMessages(CTX, MSGS, "ko", BRIEF),
      ...assembleCritiqueMessages(BRIEF, "초안 텍스트", "ko"),
    ];
    expect(all.length).toBeGreaterThan(0);
    for (const m of all) expect(m.role).toBe("user");
  });

  it("비활성(enabled=false) 맥락은 제외", () => {
    const [msg] = assembleGenerateMessages(CTX, MSGS, "ko", BRIEF);
    const content = msg.content as string;
    expect(content).toContain("제주 여행 일정"); // 활성
    expect(content).not.toContain("이건 비활성"); // 비활성 제외
  });

  it("user가 아닌 메시지(assistant)는 추가 요청에서 제외", () => {
    const [msg] = assembleGenerateMessages(CTX, MSGS, "ko", BRIEF);
    const content = msg.content as string;
    expect(content).toContain("예산은 100만원"); // user 메시지 반영
    expect(content).not.toContain("무시되어야 함"); // assistant 제외
  });

  it("value의 개행은 한 줄로 정규화(마크다운 구조 위조 차단)", () => {
    const injected: ContextItem[] = [
      { id: "x", category: "목표", label: "L", value: "첫줄\n# 가짜 헤더\n둘째줄", source: "manual", enabled: true },
    ];
    const [msg] = assembleGenerateMessages(injected, [], "ko");
    const content = msg.content as string;
    // "- L: 첫줄 # 가짜 헤더 둘째줄" 처럼 한 줄로 접힘 → 개행으로 시작하는 마크다운 헤더 없음
    expect(content).toContain("첫줄 # 가짜 헤더 둘째줄");
    expect(content).not.toContain("\n# 가짜 헤더");
  });

  it("target 섹션은 항상 마지막(authoritative), brief 다음에 위치", () => {
    const [msg] = assembleGenerateMessages(CTX, MSGS, "ko", BRIEF, "claude");
    const content = msg.content as string;
    const briefIdx = content.indexOf("# Intent brief");
    const targetIdx = content.indexOf("# Target-model tailoring");
    expect(briefIdx).toBeGreaterThanOrEqual(0);
    expect(targetIdx).toBeGreaterThan(briefIdx); // target이 brief 뒤
    expect(targetIdx).toBeGreaterThan(content.lastIndexOf("# Context")); // 맥락보다도 뒤
  });
});

describe("buildQuestionsUserMessage", () => {
  it("preset 있으면 preset 라인 포함, 없으면 생략", () => {
    const withPreset = buildQuestionsUserMessage("코드 짜줘", "coding", "ko");
    expect(withPreset).toContain("preset: coding");
    expect(withPreset).toContain("request: 코드 짜줘");
    expect(withPreset).toContain("lang: ko");

    const noPreset = buildQuestionsUserMessage("아무거나", undefined, "en");
    expect(noPreset).not.toContain("preset:");
    expect(noPreset).toContain("lang: en");
  });
});

describe("isPlatformTarget", () => {
  it("지원 플랫폼만 true", () => {
    expect(isPlatformTarget("claude")).toBe(true);
    expect(isPlatformTarget("chatgpt")).toBe(true);
    expect(isPlatformTarget("gemini")).toBe(true);
    expect(isPlatformTarget("grok")).toBe(true);
    expect(isPlatformTarget("perplexity")).toBe(true);
  });
  it("미지원·비문자열은 false", () => {
    expect(isPlatformTarget("gpt5")).toBe(false);
    expect(isPlatformTarget(undefined)).toBe(false);
    expect(isPlatformTarget(123)).toBe(false);
    expect(isPlatformTarget(null)).toBe(false);
  });
});
