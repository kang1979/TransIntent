// personal-context.test.ts — applyPersonalContexts 병합 규칙(순서·enabled 필터·전역 off·40 상한).
import { describe, it, expect } from "vitest";
import { applyPersonalContexts } from "@/lib/personal-context";
import type { ContextItem } from "@/types";

const item = (id: string, enabled = true): ContextItem => ({
  id,
  category: "기타",
  label: id,
  value: `v-${id}`,
  source: "manual",
  enabled,
});

describe("applyPersonalContexts", () => {
  it("전역 활성: 개인 맥락을 세션 맥락 '앞에' 병합", () => {
    const session = [item("s1"), item("s2")];
    const personal = [item("p1"), item("p2")];
    const out = applyPersonalContexts(session, { personalContexts: personal, personalContextEnabled: true });
    expect(out.map((c) => c.id)).toEqual(["p1", "p2", "s1", "s2"]);
  });

  it("전역 off: 세션 맥락 그대로(무병합)", () => {
    const session = [item("s1")];
    const personal = [item("p1")];
    const out = applyPersonalContexts(session, { personalContexts: personal, personalContextEnabled: false });
    expect(out).toBe(session); // 동일 참조 반환(무변형)
  });

  it("개별 비활성 개인 맥락은 제외", () => {
    const session = [item("s1")];
    const personal = [item("p1", true), item("p2", false)];
    const out = applyPersonalContexts(session, { personalContexts: personal, personalContextEnabled: true });
    expect(out.map((c) => c.id)).toEqual(["p1", "s1"]);
  });

  it("개인 맥락이 비었거나 전부 비활성이면 세션 그대로", () => {
    const session = [item("s1")];
    expect(applyPersonalContexts(session, { personalContexts: [], personalContextEnabled: true })).toBe(session);
    expect(
      applyPersonalContexts(session, { personalContexts: [item("p1", false)], personalContextEnabled: true }),
    ).toBe(session);
  });

  it("40개 상한 초과 시 세션 맥락 보존, 넘치는 개인 맥락만 절단", () => {
    const personal = Array.from({ length: 5 }, (_, i) => item(`p${i}`));
    const session = Array.from({ length: 40 }, (_, i) => item(`s${i}`));
    const out = applyPersonalContexts(session, { personalContexts: personal, personalContextEnabled: true });
    expect(out).toHaveLength(40); // Zod contexts.max(40) 정합
    expect(out.map((c) => c.id)).toEqual(session.map((c) => c.id)); // 세션 40개 전량 보존, 개인은 자리 없어 제외
  });

  it("일부 자리만 남으면 개인 맥락은 앞에서 채우고 세션은 전량 보존", () => {
    const personal = Array.from({ length: 5 }, (_, i) => item(`p${i}`));
    const session = Array.from({ length: 38 }, (_, i) => item(`s${i}`)); // room = 2
    const out = applyPersonalContexts(session, { personalContexts: personal, personalContextEnabled: true });
    expect(out).toHaveLength(40);
    expect(out.slice(0, 2).map((c) => c.id)).toEqual(["p0", "p1"]); // 개인 우선 2개
    expect(out.slice(2).map((c) => c.id)).toEqual(session.map((c) => c.id)); // 세션 전량 보존
  });

  it("personalContextEnabled 미설정(undefined)이면 무병합", () => {
    const session = [item("s1")];
    const out = applyPersonalContexts(session, { personalContexts: [item("p1")], personalContextEnabled: undefined });
    expect(out).toBe(session);
  });
});
