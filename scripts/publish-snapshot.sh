#!/usr/bin/env bash
# publish-snapshot.sh — 로컬 build/* (문서 포함 전체 이력) → 앱코드-only orphan 스냅샷 → origin/<dev|main>
#
# 공개 레포(kang1979/TransIntent) 유출 방지가 목적. 방식 = fail-closed 허용 목록:
#   - 최상위(top-level)에서 ALLOW 목록에 없는 항목은 전부 삭제(신규 민감 파일도 기본 배제).
#   - 그 뒤 제외 세트(정본: CLAUDE.md 브랜치 전략)가 트리에 잔존하면 abort(이중 안전망).
# 스냅샷은 커밋된 HEAD 트리에서만 만든다(워킹트리 미커밋/미추적 산출물 배제).
#
# 사용법:
#   scripts/publish-snapshot.sh <dev|main>            # 드라이런: 검증 + 파일목록 출력(푸시 안 함)
#   scripts/publish-snapshot.sh <dev|main> --push     # 실제 push(사용자 승인 후에만)
#   SKIP_GATES=1 scripts/publish-snapshot.sh dev --push
set -euo pipefail

TARGET="${1:-}"
PUSH="${2:-}"
REMOTE="origin"

if [[ "$TARGET" != "dev" && "$TARGET" != "main" ]]; then
  echo "usage: $0 <dev|main> [--push]" >&2
  exit 1
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

# 스냅샷 대상 = 현재 HEAD(커밋된 트리). 미커밋 변경이 있으면 알린다(스냅샷엔 미반영).
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "⚠️  미커밋 변경이 있습니다 — 스냅샷은 HEAD($(git rev-parse --short HEAD)) 트리만 반영합니다."
fi

# ── 허용 목록(top-level) — origin/dev 세트 + proxy.ts(인증 미들웨어) + supabase(마이그레이션) ──
ALLOW=(
  .env.example .github .gitignore
  __tests__ app components config e2e lib public scripts styles supabase
  eslint.config.mjs next-env.d.ts next.config.ts
  package.json package-lock.json playwright.config.ts proxy.ts
  tsconfig.json types.ts vitest.config.ts
)

# ── 제외 세트(정본: CLAUDE.md) — 잔존 시 abort 검사용 정규식 ──
FORBIDDEN_RE='^(docs/|PRD\.md$|ARCHITECTURE|CLAUDE\.md$|evals/|사업계획서_.*\.pdf$|TransIntent_000.*\.html$|index\.html$|\.claude/|__tests__/rubric\.test\.ts$)'

# ── 게이트(typecheck·lint·build·test) 선통과 강제 ──
if [[ "${SKIP_GATES:-0}" != "1" ]]; then
  echo "▶ 게이트 실행(scripts/gates.sh) …"
  bash scripts/gates.sh
else
  echo "▶ SKIP_GATES=1 — 게이트 건너뜀"
fi

# ── 임시 worktree에 HEAD 체크아웃(detached) ──
WORKTREE="$(mktemp -d)/snapshot"
cleanup() { git worktree remove --force "$WORKTREE" 2>/dev/null || true; }
trap cleanup EXIT
git worktree add --quiet --detach "$WORKTREE" HEAD

# 최상위에서 허용 목록 밖 항목 제거(fail-closed)
shopt -s dotglob nullglob
for entry in "$WORKTREE"/*; do
  name="$(basename "$entry")"
  [[ "$name" == ".git" ]] && continue  # worktree 링크 파일 — 삭제 금지(삭제 시 git 조작 불가)
  keep=0
  for a in "${ALLOW[@]}"; do [[ "$name" == "$a" ]] && keep=1 && break; done
  [[ $keep -eq 0 ]] && rm -rf -- "$entry"
done
shopt -u dotglob nullglob
# 허용 디렉터리 내부의 개별 제외 파일
rm -f "$WORKTREE/__tests__/rubric.test.ts"

# 삭제를 인덱스에 반영 → 순수 앱코드 트리
git -C "$WORKTREE" add -A

# ── 이중 안전망: 제외 세트 잔존 검사 ──
LEAKED="$(git -C "$WORKTREE" ls-files | grep -E "$FORBIDDEN_RE" || true)"
if [[ -n "$LEAKED" ]]; then
  echo "❌ 유출 위험 — 제외 세트가 스냅샷에 남아 있습니다:" >&2
  echo "$LEAKED" >&2
  exit 1
fi

# ── 필수 앱 파일 존재 확인(허용 목록 과삭제 방지) ──
for must in package.json app lib/store-backend/core.ts proxy.ts next.config.ts; do
  if ! git -C "$WORKTREE" ls-files --error-unmatch "$must" >/dev/null 2>&1; then
    echo "❌ 필수 파일 누락 — 스냅샷이 손상됐습니다: $must" >&2
    exit 1
  fi
done

FILE_COUNT="$(git -C "$WORKTREE" ls-files | wc -l | tr -d ' ')"
echo ""
echo "── 스냅샷 파일 목록(${FILE_COUNT}개) → ${REMOTE}/${TARGET} ──"
git -C "$WORKTREE" ls-files | sed 's/^/  /'
echo ""

# ── orphan 커밋 생성(부모 없음) ──
TREE="$(git -C "$WORKTREE" write-tree)"
MSG="chore: 앱 코드 스냅샷 → $TARGET (문서/설계/사업계획서 제외) [HEAD $(git rev-parse --short HEAD)]"
COMMIT="$(git -C "$WORKTREE" commit-tree "$TREE" -m "$MSG")"
echo "orphan 커밋: $COMMIT"

if [[ "$PUSH" == "--push" ]]; then
  echo "▶ push: $COMMIT → $REMOTE/$TARGET (force)"
  git push --force "$REMOTE" "$COMMIT:refs/heads/$TARGET"
  echo "✅ push 완료 — Vercel이 $TARGET 배포를 시작합니다."
else
  echo "ℹ️  드라이런(푸시 안 함). 실제 배포하려면:"
  echo "    SKIP_GATES=1 scripts/publish-snapshot.sh $TARGET --push"
fi
