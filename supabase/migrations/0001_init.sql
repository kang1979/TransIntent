-- 0001_init — 계정+DB 초기 스키마 (정본: docs/AUTH_DB_DESIGN.md §4-B, A1)
--
-- 설계 방침: "대화 1건 = 1행 + JSONB" — LocalStorage(lib/storage.ts) blob과 1:1 동형.
--   접근 패턴이 항상 부모 단위 읽기/쓰기라 ContextItem 관계형 정규화는 배제(§9).
-- 정합: schema_version 기본값 1 = types.ts:66 SCHEMA_VERSION(클라·서버 공용 SSOT, §4-D).
-- RLS는 테이블 생성과 한 파일(한 커밋)로 묶는다 — 정책 누락 리스크 완화(§12-A).
-- 공통: 소유자 = Supabase Auth 사용자. on delete cascade로 계정 삭제 시 전량 삭제(§7·§11-B).

-- 대화 (LocalStorage transintent:conv:<id> 대응)
create table public.conversations (
  id              text primary key,             -- 클라 생성 id 보존(= import 멱등키, §6-B)
  user_id         uuid not null references auth.users(id) on delete cascade,
  title           text not null default '',
  original_prompt text not null default '',
  preset          text,                          -- "writing"|"coding"|"image"|"research"|"planning" (types.ts Preset)
  contexts        jsonb not null default '[]',   -- ContextItem[]  (구조 보존, camelCase 그대로)
  questions       jsonb not null default '[]',   -- Question[]
  result          jsonb not null default '{}',   -- { metaPrompt, editedMetaPrompt?, version }
  messages        jsonb not null default '[]',   -- Message[]
  approx_tokens   integer,
  schema_version  integer not null default 1,    -- types.ts SCHEMA_VERSION 서버측 대응(§4-D)
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- 목록 조회(select id,title,updated_at — JSONB 제외 프로젝션, §4-C) 최적화
create index conversations_user_updated_idx on public.conversations (user_id, updated_at desc);

-- My Context 프로필 (LocalStorage transintent:profile:<id> 대응)
create table public.context_profiles (
  id             text primary key,
  user_id        uuid not null references auth.users(id) on delete cascade,
  name           text not null,
  contexts       jsonb not null default '[]',    -- ContextItem[]
  schema_version integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index context_profiles_user_updated_idx on public.context_profiles (user_id, updated_at desc);

-- 사용자 설정 (LocalStorage transintent:settings 대응, 사용자당 1행 — types.ts Settings)
create table public.user_settings (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  theme          text not null default 'dark',   -- "dark"|"light"
  lang           text not null default 'ko',     -- "ko"|"en"
  default_target text,                            -- 기본 AI 챗 어댑터 id
  quality        text not null default 'fast',   -- "fast"|"max"
  updated_at     timestamptz not null default now()
);

-- ── RLS: 소유자만 접근 (DB가 격리 강제, §2·§4-B) ──
alter table public.conversations    enable row level security;
alter table public.context_profiles enable row level security;
alter table public.user_settings    enable row level security;

-- 소유자 격리(M4 명시): 테이블당 `for all` 단일 정책이 4개 커맨드를 모두 커버한다 —
--   using      → select(읽기 대상 행)·update(수정 대상 행)·delete(삭제 대상 행) 제한
--   with check → insert(삽입 결과 행)·update(수정 결과 행) 제한
-- 서버 데이터 레이어는 사용자 세션의 anon key 클라이언트로 접근해야 auth.uid()가 채워진다(§2).
-- (select auth.uid()) 래핑: 행마다 재평가 대신 InitPlan 1회 평가(Supabase 린터 auth_rls_initplan).
-- to authenticated: anon 요청은 정책 평가 없이 조기 배제(의도 명시 — 소유 데이터는 로그인 전용).
create policy "own rows" on public.conversations
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows" on public.context_profiles
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own settings" on public.user_settings
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
