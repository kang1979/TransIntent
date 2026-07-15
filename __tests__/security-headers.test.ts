// next.config.ts 보안 응답 헤더(P1) 계약 테스트. headers()를 직접 호출해 CSP·헤더 존재/제한을 단언.
import { describe, it, expect, afterEach } from "vitest";
import nextConfig from "@/next.config";

const OLD_NODE_ENV = process.env.NODE_ENV;

/** headers() → 첫 규칙의 {key:value} 맵. */
async function headerMap(): Promise<Map<string, string>> {
  const rules = await nextConfig.headers!();
  return new Map(rules[0]!.headers.map((h) => [h.key, h.value] as [string, string]));
}

afterEach(() => {
  // NODE_ENV는 읽기전용처럼 취급되지만 vitest에선 재할당 가능 — 원복.
  (process.env as Record<string, string | undefined>).NODE_ENV = OLD_NODE_ENV;
});

describe("보안 응답 헤더 (P1)", () => {
  it("전 경로(/:path*)에 헤더 규칙을 적용한다", async () => {
    const rules = await nextConfig.headers!();
    expect(rules[0]!.source).toBe("/:path*");
  });

  it("정적 보안 헤더가 모두 존재하고 값이 정확하다", async () => {
    const m = await headerMap();
    expect(m.get("X-Frame-Options")).toBe("DENY");
    expect(m.get("X-Content-Type-Options")).toBe("nosniff");
    expect(m.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(m.get("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(m.get("Strict-Transport-Security")).toContain("includeSubDomains");
    expect(m.get("Permissions-Policy")).toContain("geolocation=()");
  });

  it("CSP: 클릭재킹·외부 전송 봉쇄 지시문", async () => {
    const csp = (await headerMap()).get("Content-Security-Policy")!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'"); // 클릭재킹 차단
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    // connect-src를 self+Supabase로 제한 → XSS 발생 시 JWT 외부 전송 차단(P1 핵심 방어)
    expect(csp).toContain("connect-src 'self' https://*.supabase.co wss://*.supabase.co");
    // 구글 아바타 origin만 허용
    expect(csp).toContain("img-src 'self' data: https://*.googleusercontent.com");
  });

  it("prod에서는 script-src에 'unsafe-eval'이 없다", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    const csp = (await headerMap()).get("Content-Security-Policy")!;
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("dev(비-prod)에서는 Next 개발 서버용 'unsafe-eval'을 허용", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "development";
    const csp = (await headerMap()).get("Content-Security-Policy")!;
    expect(csp).toContain("'unsafe-eval'");
  });
});
