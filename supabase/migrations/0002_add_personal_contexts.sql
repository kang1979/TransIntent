-- 0002_add_personal_contexts — user_settings에 "나의 기본 맥락" 추가 (A5, 트랙1)
--
-- 배경: types.ts Settings에는 personalContexts/personalContextEnabled가 있으나 0001_init의
--   user_settings에는 없어, 회원 설정을 서버에 저장하면 개인 맥락이 유실된다(§4-C 대응표 공백).
-- 조치: 컬럼 2개 추가 → 회원의 개인 맥락도 기기 간 동기화(§13-F 회원=서버 정본).
-- RLS는 0001의 "own settings" 정책(for all)이 컬럼 무관하게 그대로 커버 — 추가 정책 불필요.
-- 멱등: if not exists로 재실행 안전(SQL Editor 반복 실행 대비).

alter table public.user_settings
  add column if not exists personal_contexts jsonb not null default '[]',        -- ContextItem[] (camelCase 그대로)
  add column if not exists personal_context_enabled boolean not null default true; -- 전역 on/off (미보유=true)
