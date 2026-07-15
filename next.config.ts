import type { NextConfig } from "next";

// ── 보안 응답 헤더 (전 경로) ────────────────────────────────────────────────
// next.config가 유일하게 올바른 위치: proxy.ts(구 미들웨어)는 authEnabled()가 false면 조기 통과라
// 게스트 모드에서 헤더가 누락된다. headers()는 인증 여부·경로와 무관하게 모든 응답에 적용된다.

/**
 * CSP 지시문 조립(정적형). App Router 하이드레이션 인라인 스크립트 때문에 script-src는 'unsafe-inline'을
 * 유지하되, connect-src를 self+Supabase로 좁혀 (가상의 XSS가 LocalStorage 세션 JWT를 읽어도) 외부 origin
 * 전송을 차단하고, frame-ancestors 'none'으로 클릭재킹을 봉쇄한다. dev에서만 Next 개발 서버가 요구하는
 * 'unsafe-eval'을 허용한다. NODE_ENV는 호출 시점(빌드/기동)에 읽어 dev/prod를 정확히 분기한다.
 */
function contentSecurityPolicy(): string {
  const isDev = process.env.NODE_ENV !== "production";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "form-action": ["'self'"],
    // 구글 OAuth 아바타(*.googleusercontent.com) + 로컬 로고(self) + data:(인라인 SVG 등)
    "img-src": ["'self'", "data:", "https://*.googleusercontent.com"],
    "font-src": ["'self'"],
    // next/font·프레임워크 인라인 스타일
    "style-src": ["'self'", "'unsafe-inline'"],
    // 동일출처 API + Supabase auth/realtime(REST+WebSocket)
    "connect-src": ["'self'", "https://*.supabase.co", "wss://*.supabase.co"],
    // App Router 하이드레이션 인라인 스크립트 → 'unsafe-inline'(정적형). dev만 'unsafe-eval' 추가.
    "script-src": ["'self'", "'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : [])],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

/** 전 경로 공통 보안 헤더. headers()가 호출될 때마다 CSP를 최신 NODE_ENV로 조립한다. */
function buildSecurityHeaders(): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy() },
    { key: "X-Frame-Options", value: "DENY" }, // frame-ancestors 백업(구형 브라우저)
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Vercel HTTPS 전제. 2년 + 서브도메인 + preload.
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
}

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: buildSecurityHeaders() }];
  },
};

export default nextConfig;
