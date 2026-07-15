import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Upstash 모듈을 모킹한다(외부 네트워크 없이 분기 검증). vi.hoisted로 호이스팅 안전하게 참조.
const { limitMock, incrMock, expireMock, slidingWindowMock } = vi.hoisted(() => ({
  limitMock: vi.fn(),
  incrMock: vi.fn(),
  expireMock: vi.fn(),
  slidingWindowMock: vi.fn(),
}));

vi.mock("@upstash/ratelimit", () => {
  class Ratelimit {
    limit = limitMock;
    static slidingWindow(...args: unknown[]) {
      slidingWindowMock(...args);
      return {};
    }
  }
  return { Ratelimit };
});

vi.mock("@upstash/redis", () => {
  class Redis {
    incr = incrMock;
    expire = expireMock;
    static fromEnv() {
      return new Redis();
    }
  }
  return { Redis };
});

function makeReq(ip = "1.2.3.4"): Request {
  return new Request("http://x/api/generate", {
    method: "POST",
    headers: { "x-forwarded-for": ip },
  });
}

const OLD_ENV = process.env;

beforeEach(() => {
  vi.resetModules(); // 모듈 싱글톤(_redis/_ipLimiter) 초기화 + RPM/QUOTA 재평가
  limitMock.mockReset();
  incrMock.mockReset();
  expireMock.mockReset();
  slidingWindowMock.mockReset();
  process.env = { ...OLD_ENV };
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.RATELIMIT_RPM;
  delete process.env.GEN_DAILY_QUOTA;
  delete process.env.Q_DAILY_QUOTA;
  delete process.env.TRUSTED_PROXY_HOPS;
  delete process.env.RATELIMIT_FALLBACK_RPM;
});

afterEach(() => {
  process.env = OLD_ENV;
});

function withUpstash() {
  process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "token";
}

describe("checkRateLimit", () => {
  it("환경변수 미설정 시 no-op로 통과한다", async () => {
    const { checkRateLimit } = await import("@/lib/ratelimit");
    const r = await checkRateLimit(makeReq());
    expect(r.ok).toBe(true);
    expect(limitMock).not.toHaveBeenCalled(); // Upstash 미호출
  });

  it("한도 내면 ok=true", async () => {
    withUpstash();
    limitMock.mockResolvedValue({ success: true, reset: Date.now() + 5000 });
    const { checkRateLimit } = await import("@/lib/ratelimit");
    const r = await checkRateLimit(makeReq());
    expect(r.ok).toBe(true);
  });

  it("한도 초과 시 ok=false + retryAfter>0", async () => {
    withUpstash();
    limitMock.mockResolvedValue({ success: false, reset: Date.now() + 5000 });
    const { checkRateLimit } = await import("@/lib/ratelimit");
    const r = await checkRateLimit(makeReq());
    expect(r.ok).toBe(false);
    expect(r.retryAfter).toBeGreaterThan(0);
  });

  it("Upstash 장애 시 fail-open(ok=true)", async () => {
    withUpstash();
    limitMock.mockRejectedValue(new Error("upstash down"));
    const { checkRateLimit } = await import("@/lib/ratelimit");
    const r = await checkRateLimit(makeReq());
    expect(r.ok).toBe(true); // 리미터 장애가 본기능을 막지 않음(fail-open)
  });
});

describe("checkDailyQuota", () => {
  it("환경변수 미설정 시 no-op로 통과한다", async () => {
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkDailyQuota(makeReq());
    expect(r.ok).toBe(true);
    expect(incrMock).not.toHaveBeenCalled();
  });

  it("첫 요청은 통과 + TTL(EXPIRE NX) 설정", async () => {
    withUpstash();
    incrMock.mockResolvedValue(1);
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkDailyQuota(makeReq());
    expect(r.ok).toBe(true);
    expect(expireMock).toHaveBeenCalledTimes(1);
    expect(expireMock).toHaveBeenCalledWith(expect.any(String), expect.any(Number), "NX");
  });

  it("한도와 같으면(=20) 통과", async () => {
    withUpstash();
    process.env.GEN_DAILY_QUOTA = "20";
    incrMock.mockResolvedValue(20); // 정확히 한도 — 경계
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkDailyQuota(makeReq());
    expect(r.ok).toBe(true);
  });

  it("쿼터 초과 시 ok=false (retryAfter=자정까지 초)", async () => {
    withUpstash();
    process.env.GEN_DAILY_QUOTA = "20";
    incrMock.mockResolvedValue(21); // 한도(20) 초과
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkDailyQuota(makeReq());
    expect(r.ok).toBe(false);
    expect(r.retryAfter).toBeGreaterThan(0);
    expect(expireMock).toHaveBeenCalled(); // NX는 매 요청 호출(없을 때만 실제 설정)
  });

  it("Upstash 장애 시 fail-open(ok=true)", async () => {
    withUpstash();
    incrMock.mockRejectedValue(new Error("upstash down"));
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkDailyQuota(makeReq());
    expect(r.ok).toBe(true);
  });

  it("scope 없으면 기존 generate 키(하위호환) — scope 세그먼트 없음 (F-06)", async () => {
    withUpstash();
    incrMock.mockResolvedValue(1);
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    await checkDailyQuota(makeReq());
    const key = incrMock.mock.calls[0]![0] as string;
    expect(key.startsWith("ti:quota:1.2.3.4:")).toBe(true);
  });

  it("scope 지정 시 별도 버킷 키 — generate 쿼터 잠식 방지 (F-06)", async () => {
    withUpstash();
    incrMock.mockResolvedValue(1);
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    await checkDailyQuota(makeReq(), { scope: "q" });
    expect(incrMock).toHaveBeenCalledWith(expect.stringContaining("ti:quota:q:1.2.3.4:"));
  });
});

describe("checkQuestionsDailyQuota (F-06)", () => {
  it("'q' 버킷 + Q_DAILY_QUOTA 한도로 초과 판정", async () => {
    withUpstash();
    process.env.Q_DAILY_QUOTA = "40";
    incrMock.mockResolvedValue(41); // 40 초과
    const { checkQuestionsDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkQuestionsDailyQuota(makeReq());
    expect(r.ok).toBe(false);
    expect(incrMock).toHaveBeenCalledWith(expect.stringContaining("ti:quota:q:"));
  });

  it("Q_DAILY_QUOTA 기본값(40) — generate 기본(20)보다 넉넉", async () => {
    withUpstash();
    incrMock.mockResolvedValue(21); // generate라면 초과지만 질문 기본 40 이내
    const { checkQuestionsDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkQuestionsDailyQuota(makeReq());
    expect(r.ok).toBe(true);
  });
});

describe("env 파싱(footgun 방지)", () => {
  it("RATELIMIT_RPM이 빈 문자열이면 기본값 20으로 폴백", async () => {
    withUpstash();
    process.env.RATELIMIT_RPM = ""; // Number("")=0 → 전트래픽 차단 위험
    limitMock.mockResolvedValue({ success: true, reset: Date.now() + 1000 });
    const { checkRateLimit } = await import("@/lib/ratelimit");
    await checkRateLimit(makeReq()); // ipLimiter 생성 트리거
    expect(slidingWindowMock).toHaveBeenCalledWith(20, "60 s");
  });

  it("RATELIMIT_RPM이 비숫자면 기본값 20으로 폴백", async () => {
    withUpstash();
    process.env.RATELIMIT_RPM = "abc";
    limitMock.mockResolvedValue({ success: true, reset: Date.now() + 1000 });
    const { checkRateLimit } = await import("@/lib/ratelimit");
    await checkRateLimit(makeReq());
    expect(slidingWindowMock).toHaveBeenCalledWith(20, "60 s");
  });
});

describe("tooManyRequests", () => {
  it("429 + Retry-After 헤더를 반환한다", async () => {
    const { tooManyRequests } = await import("@/lib/ratelimit");
    const res = tooManyRequests(7);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("7");
  });

  // C-1(AUTH_DB_DESIGN §13-B): 쿼터 소진 시점 로그인 유도 금지 — 문구 회귀 가드.
  it("기본 429 문구에 로그인 유도가 없다(C-1)", async () => {
    const { tooManyRequests } = await import("@/lib/ratelimit");
    const body = await tooManyRequests(7).text();
    expect(body).not.toContain("로그인");
  });
});

describe("clientIp (P2: XFF 스푸핑 방어)", () => {
  it("x-real-ip(Vercel 실 클라 IP)를 최우선 — XFF가 있어도 무시", async () => {
    const { clientIp } = await import("@/lib/ratelimit");
    const req = new Request("http://x", {
      headers: { "x-real-ip": "8.8.8.8", "x-forwarded-for": "1.1.1.1, 9.9.9.9" },
    });
    expect(clientIp(req)).toBe("8.8.8.8");
  });

  it("XFF는 최우측(신뢰 프록시가 append)을 취한다 — 최좌측 스푸핑 무시", async () => {
    const { clientIp } = await import("@/lib/ratelimit");
    // 공격자가 최좌측에 임의 IP 주입 → Vercel이 우측에 실 클라 IP append. 기본 hops=1 → 최우측.
    const req = new Request("http://x", { headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" } });
    expect(clientIp(req)).toBe("10.0.0.1");
  });

  it("TRUSTED_PROXY_HOPS로 우측에서 N번째를 실 클라로 선택", async () => {
    process.env.TRUSTED_PROXY_HOPS = "2";
    const { clientIp } = await import("@/lib/ratelimit");
    const req = new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8, 9.9.9.9" } });
    expect(clientIp(req)).toBe("5.6.7.8"); // 우측에서 2번째
  });

  it("단일 값 XFF는 그 값 그대로(하위호환)", async () => {
    const { clientIp } = await import("@/lib/ratelimit");
    const req = new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4" } });
    expect(clientIp(req)).toBe("1.2.3.4");
  });

  it("hops가 XFF 길이보다 크면(오설정) 최좌측 스푸핑값 대신 unknown", async () => {
    process.env.TRUSTED_PROXY_HOPS = "3";
    const { clientIp } = await import("@/lib/ratelimit");
    const req = new Request("http://x", { headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" } });
    expect(clientIp(req)).toBe("unknown"); // idx<0 → 스푸핑 바이패스 회피
  });

  it("헤더가 없으면 unknown", async () => {
    const { clientIp } = await import("@/lib/ratelimit");
    expect(clientIp(new Request("http://x"))).toBe("unknown");
  });
});

describe("normalizeIp (P2: IPv6 /64 로테이션 차단)", () => {
  it("IPv4는 그대로", async () => {
    const { normalizeIp } = await import("@/lib/ratelimit");
    expect(normalizeIp("203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("unknown")).toBe("unknown");
  });

  it("같은 /64의 서로 다른 IPv6 주소는 동일 키로 정규화", async () => {
    const { normalizeIp } = await import("@/lib/ratelimit");
    const a = normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    const b = normalizeIp("2001:db8:1:2:0:0:0:1");
    expect(a).toBe(b);
    expect(a).toBe("2001:db8:1:2::/64");
  });

  it("'::' 축약을 확장해 /64를 정확히 계산", async () => {
    const { normalizeIp } = await import("@/lib/ratelimit");
    expect(normalizeIp("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(normalizeIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64"); // zone id 제거
  });

  it("다른 /64는 다른 키", async () => {
    const { normalizeIp } = await import("@/lib/ratelimit");
    expect(normalizeIp("2001:db8:1:2::9")).not.toBe(normalizeIp("2001:db8:1:3::9"));
  });

  it("IPv4-mapped IPv6는 내장 IPv4로 — 0::/64 단일 버킷 붕괴 방지", async () => {
    const { normalizeIp } = await import("@/lib/ratelimit");
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("::ffff:203.0.113.7")).not.toBe(normalizeIp("::ffff:198.51.100.9"));
  });
});

describe("fail-open 폴백 (P2: Redis 장애 시 무제한 통과 방지)", () => {
  it("Redis 장애 중 폴백 상한 초과분은 차단(ok=false)", async () => {
    withUpstash();
    process.env.RATELIMIT_FALLBACK_RPM = "2"; // 인스턴스별 분당 2회로 축소
    limitMock.mockRejectedValue(new Error("upstash down"));
    const { checkRateLimit } = await import("@/lib/ratelimit");
    const r1 = await checkRateLimit(makeReq("5.5.5.5"));
    const r2 = await checkRateLimit(makeReq("5.5.5.5"));
    const r3 = await checkRateLimit(makeReq("5.5.5.5"));
    expect(r1.ok).toBe(true); // 폴백 상한 내
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(false); // 상한 초과 → 완전 무제한이 아님
  });

  it("Redis 장애여도 상한 이내면 통과(가용성 유지)", async () => {
    withUpstash();
    incrMock.mockRejectedValue(new Error("upstash down"));
    const { checkDailyQuota } = await import("@/lib/ratelimit");
    const r = await checkDailyQuota(makeReq("6.6.6.6"));
    expect(r.ok).toBe(true);
  });

  it("env 미설정이면 폴백도 없이 no-op 통과(로컬/CI green 불변)", async () => {
    const { checkRateLimit } = await import("@/lib/ratelimit");
    const r = await checkRateLimit(makeReq());
    expect(r.ok).toBe(true);
    expect(limitMock).not.toHaveBeenCalled();
  });
});
