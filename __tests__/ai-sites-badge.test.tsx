// ai-sites-badge.test.tsx — "AI 챗으로 열기" 배지가 글자 대신 브랜드 마크(인라인 SVG)로 렌더되는지.
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { adapters } from "@/lib/deeplink";
import { AiSites } from "@/components/Workspace/AiSites";

describe("AiSites — 브랜드 마크 배지", () => {
  it("각 사이트 버튼이 배지 마크(로고 이미지 또는 SVG)를 렌더한다(글자 폴백 아님)", () => {
    render(<AiSites prompt="테스트 프롬프트" />);
    // 초기(안내 토스트 닫힘)엔 사이트 버튼만 존재.
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBe(adapters.length);
    for (const btn of buttons) {
      // 배지 영역에 공식 로고 <img> 또는 마크 <svg>(Gemini)가 있어야 함.
      expect(btn.querySelector("img, svg")).not.toBeNull();
      // 버튼 접근명은 라벨 텍스트로 유지(스크린리더가 "ChatGPT" 등으로 읽음).
      expect(btn.textContent?.trim().length).toBeGreaterThan(0);
    }
  });

  it("로고 이미지 배지는 장식(alt 빈 문자열)이고 라벨은 텍스트로 유지된다", () => {
    render(<AiSites prompt="x" />);
    const imgs = document.querySelectorAll<HTMLImageElement>("img");
    // 공식 로고 4종(chatgpt/claude/perplexity/grok).
    expect(imgs.length).toBe(4);
    for (const img of imgs) {
      expect(img.getAttribute("alt")).toBe("");
      expect(img.getAttribute("src")).toMatch(/^\/brand\/.+\.png$/);
    }
  });

  it("알려진 5개 타깃 라벨이 모두 노출된다", () => {
    render(<AiSites prompt="x" />);
    for (const a of adapters) {
      expect(screen.getByRole("button", { name: new RegExp(a.label) })).toBeTruthy();
    }
  });
});
