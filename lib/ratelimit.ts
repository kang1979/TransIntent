// 서버측 레이트리밋 + 일일 생성 쿼터 (진입부 ①). Upstash Redis 사용.
// 불변식:
//   - UPSTASH_REDIS_REST_URL/TOKEN 미설정 시 전부 no-op로 통과(로컬·CI·MOCK_LLM green).
//   - fail-open: Upstash 장애 시에도 본 기능(생성/질문)을 막지 않는다(리미터는 부가 가드).
// 지연 생성: lib/llm/client.ts:getClient() 패턴 — import 시점에 인스턴스화하지 않는다.
//   (키/URL 없는 분기에서도 이 모듈이 정적 import되므로, 생성을 import 시점에 하면 깨진다.)
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { logError } from "@/lib/log";

export type RateLimitResult = { ok: boolean; retryAfter: number };

/** 양의 정수 env 파싱. 빈 문자열·비숫자·0 이하는 기본값으로 폴백. */
//  ?? 만으로는 ""(빈 문자열)을 못 잡아 Number("")=0 → 전트래픽 차단, NaN → 쿼터 조용한 무력화 위험.
function posIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? fallback : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

// 분당 IP 요청 한도 / 일일 생성 횟수 한도. 운영에서 env로 조정 가능.
const RPM = posIntEnv("RATELIMIT_RPM", 20);
const DAILY_QUOTA = posIntEnv("GEN_DAILY_QUOTA", 20);
// 질문 엔드포인트 일일 쿼터(별도 버킷) — "질문 더 받기"로 자주 호출되므로 생성보다 넉넉히.
const Q_DAILY_QUOTA = posIntEnv("Q_DAILY_QUOTA", 40);
// 신뢰 프록시 홉 수: XFF에서 '우측에서 이 개수만큼' 안쪽이 신뢰 프록시가 append한 실 클라 IP.
// Vercel은 단일 edge 홉이라 기본 1. 최좌측(클라 주입 가능)은 신뢰하지 않는다.
const TRUSTED_PROXY_HOPS = posIntEnv("TRUSTED_PROXY_HOPS", 1);
// Redis 장애(fail-open) 중 인스턴스별 분당 폴백 상한. 완전 무제한 대신 과금 폭발반경을 축소.
// Redis 정상 한도(RPM)보다 여유를 둬 정상 복구 후 정합. 서버리스는 인스턴스별이라 전역 정확도는 아님.
const FALLBACK_RPM = posIntEnv("RATELIMIT_FALLBACK_RPM", RPM * 2);

let _redis: Redis | null = null;
let _ipLimiter: Ratelimit | null = null;

/** Upstash 환경변수가 모두 있을 때만 레이트리밋이 실제 동작한다. 없으면 no-op. */
function enabled(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

function redis(): Redis {
  if (!_redis) _redis = Redis.fromEnv();
  return _redis;
}

function ipLimiter(): Ratelimit {
  if (!_ipLimiter) {
    _ipLimiter = new Ratelimit({
      redis: redis(),
      limiter: Ratelimit.slidingWindow(RPM, "60 s"),
      prefix: "ti:rl",
    });
  }
  return _ipLimiter;
}

/** 리미터 장애는 경고만 — fail-open으로 통과시킨다(가용성 우선). 기록은 logError 단일출구로. */
function warnFailOpen(scope: string, err: unknown): void {
  logError("ratelimit", err, { level: "warn", limiter: scope, failOpen: true });
}

/** 지금부터 다음 UTC 자정까지 남은 초(>=1). 일일 쿼터 TTL·Retry-After에 공용. */
function secondsToUtcMidnight(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

/**
 * 레이트리밋 키용 IP 정규화. IPv6는 /64(앞 4 hextet)로 절단 — 단일 사용자가 /64(수조 개 주소)를
 * 로테이션해 쿼터를 우회하지 못하게. IPv4/unknown/콜론 없는 값은 그대로.
 * 절대 정확한 파싱이 아니라 "같은 /64 → 같은 키"의 안정 매핑이 목적('::' 축약도 확장해 정합).
 */
export function normalizeIp(ip: string): string {
  if (!ip.includes(":")) return ip; // IPv4 또는 unknown
  const bare = ip.split("%")[0]!.toLowerCase(); // zone id(fe80::1%eth0) 제거
  // IPv4-mapped IPv6(::ffff:1.2.3.4)는 앞 4그룹이 모두 0 → 0::/64로 붕괴되어 서로 다른 클라가
  // 한 버킷을 공유한다. 내장 IPv4를 그대로 키로 써서 붕괴를 방지.
  const mapped = bare.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1]!;
  let groups: string[];
  if (bare.includes("::")) {
    const [head, tail] = bare.split("::");
    const headParts = head ? head.split(":") : [];
    const tailParts = tail ? tail.split(":") : [];
    const missing = Math.max(0, 8 - headParts.length - tailParts.length);
    groups = [...headParts, ...Array(missing).fill("0"), ...tailParts];
  } else {
    groups = bare.split(":");
  }
  const prefix = Array.from({ length: 4 }, (_, i) => groups[i] || "0"); // 앞 4그룹(/64)
  return `${prefix.join(":")}::/64`;
}

/**
 * 클라이언트 IP 추출(레이트리밋 키). Vercel이 세팅하는 x-real-ip(실 클라 IP)를 우선.
 * 없으면 XFF에서 '우측에서 TRUSTED_PROXY_HOPS번째'(신뢰 프록시가 append한 값)를 취한다 —
 * 최좌측은 클라가 임의 주입 가능한 스푸핑 표면이므로 신뢰하지 않는다. 모두 없으면 "unknown".
 * IPv6는 normalizeIp로 /64 정규화.
 */
export function clientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip");
  if (realIp?.trim()) return normalizeIp(realIp.trim());
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) {
      const idx = parts.length - TRUSTED_PROXY_HOPS; // 우측에서 hops번째
      // hops가 XFF 길이보다 크면(오설정) idx<0 → 최좌측(스푸핑 가능값) 채택 대신 unknown으로.
      // 스푸핑 바이패스를 허용하느니 공유 버킷으로 강등해 오설정이 눈에 띄게(과다 스로틀) 만든다.
      if (idx < 0) return "unknown";
      return normalizeIp(parts[idx]!);
    }
  }
  return "unknown";
}

/**
 * 인메모리 폴백 한도(fail-open 완화). Redis 장애 중에도 인스턴스별로 분당 요청을 bound.
 * 고정 윈도(60s) 카운터 — 완전 무제한 통과를 막아 과금 폭발반경을 축소한다.
 * @returns 허용 여부(false면 폴백 상한 초과).
 */
const _fallbackHits = new Map<string, { count: number; resetAt: number }>();
function fallbackAllow(key: string, now: number): boolean {
  const WINDOW_MS = 60_000;
  // 만료 엔트리 지연 스윕 — Redis 장애 지속 + 로테이션 소스로 Map이 단조증가하는 것을 방지.
  // 정상 운영(catch 미진입)에선 엔트리가 생성되지 않아 이 경로 자체가 실행되지 않는다.
  if (_fallbackHits.size > 10_000) {
    for (const [k, v] of _fallbackHits) if (now >= v.resetAt) _fallbackHits.delete(k);
  }
  const e = _fallbackHits.get(key);
  if (!e || now >= e.resetAt) {
    _fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  e.count += 1;
  return e.count <= FALLBACK_RPM;
}

/** 분당 IP 레이트리밋(진입부 ①). 환경변수 없으면 통과. 리미터 장애 시 fail-open. */
export async function checkRateLimit(req: Request): Promise<RateLimitResult> {
  if (!enabled()) return { ok: true, retryAfter: 0 };
  try {
    const { success, reset } = await ipLimiter().limit(clientIp(req));
    if (success) return { ok: true, retryAfter: 0 };
    return { ok: false, retryAfter: Math.max(1, Math.ceil((reset - Date.now()) / 1000)) };
  } catch (err) {
    warnFailOpen("rl", err);
    // Redis 장애 — 완전 무제한 대신 인메모리 폴백으로 인스턴스별 bound(과금 폭발반경 축소).
    if (!fallbackAllow(`rl:${clientIp(req)}`, Date.now())) return { ok: false, retryAfter: 60 };
    return { ok: true, retryAfter: 0 };
  }
}

/**
 * 일일 쿼터(IP 기준, UTC 일자). 기본은 generate 버킷, opts.scope로 별도 버킷 분리.
 * 환경변수 없으면 통과. 리미터 장애 시 fail-open.
 * TTL은 `EXPIRE ... NX`(없을 때만)로 매 요청 보정 → 만료 없는 영구 카운터 방지(self-heal),
 * 윈도 슬라이딩 없이 자정 경계에 정렬.
 *
 * @param opts.scope 별도 쿼터 버킷 이름(예: 'q'=질문). 생략 시 generate와 동일 키(하위호환).
 * @param opts.limit 이 버킷의 일일 상한. 생략 시 GEN_DAILY_QUOTA.
 */
export async function checkDailyQuota(
  req: Request,
  opts?: { scope?: string; limit?: number },
): Promise<RateLimitResult> {
  if (!enabled()) return { ok: true, retryAfter: 0 };
  const limit = opts?.limit ?? DAILY_QUOTA;
  const now = new Date();
  const day = now.toISOString().slice(0, 10); // yyyy-mm-dd (UTC)
  // scope 있으면 별도 버킷 — generate 쿼터를 잠식하지 않음. 없으면 기존 키 그대로(하위호환).
  const key = opts?.scope
    ? `ti:quota:${opts.scope}:${clientIp(req)}:${day}`
    : `ti:quota:${clientIp(req)}:${day}`;
  const ttl = secondsToUtcMidnight(now);
  try {
    const r = redis();
    const count = await r.incr(key);
    await r.expire(key, ttl, "NX"); // TTL 없을 때만 — 첫 요청·실패복구 모두 커버(비원자 expire의 영구키 방지)
    if (count > limit) return { ok: false, retryAfter: ttl };
    return { ok: true, retryAfter: 0 };
  } catch (err) {
    warnFailOpen("quota", err);
    // Redis 장애 — 버킷별(scope) 인메모리 폴백으로 인스턴스별 bound(완전 무제한 방지).
    const fbKey = `quota:${opts?.scope ?? "gen"}:${clientIp(req)}`;
    if (!fallbackAllow(fbKey, now.getTime())) return { ok: false, retryAfter: ttl };
    return { ok: true, retryAfter: 0 };
  }
}

/** 질문 엔드포인트 일일 쿼터(별도 버킷 'q'). generate 쿼터와 독립. */
export function checkQuestionsDailyQuota(req: Request): Promise<RateLimitResult> {
  return checkDailyQuota(req, { scope: "q", limit: Q_DAILY_QUOTA });
}

/** 429 응답 헬퍼(Retry-After 포함). 클라의 streamClient.ts 429 경로와 짝을 이룬다. */
export function tooManyRequests(retryAfter: number, message = "요청이 많습니다. 잠시 후 다시 시도해 주세요."): Response {
  return new Response(message, {
    status: 429,
    headers: { "Retry-After": String(retryAfter) },
  });
}
