#!/usr/bin/env bash
# gates.sh — 자율 빌드 루프 검증 게이트 (매 /iterate 사이클 실행)
# 종료코드 0 = 통과(커밋 허용), 비0 = 실패(커밋 차단, 태스크 doing 유지).
# 목 먼저(MOCK_LLM=1)이므로 ANTHROPIC_API_KEY 없이 전부 통과해야 한다.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

fail=0

# 스캐폴드 전이면(아직 package.json 없음) 우아하게 통과 — V0/V1 진입 허용
if [ ! -f package.json ]; then
  echo "ℹ package.json 없음 — 아직 미스캐폴드. 게이트 skip(통과)."
  exit 0
fi

has_script () { node -e "process.exit(require('./package.json').scripts?.['$1']?0:1)" 2>/dev/null; }

gate () {  # gate <label> <npm-script> [required]
  local label="$1" script="$2" required="${3:-required}"
  if ! has_script "$script"; then
    if [ "$required" = "optional" ]; then
      printf '\n──▶ %s\n   ◦ npm script "%s" 없음 — skip\n' "$label" "$script"
      return 0
    fi
    printf '\n──▶ %s\n   ✗ npm script "%s" 없음(필수)\n' "$label" "$script"
    fail=1; return 1
  fi
  printf '\n──▶ %s (npm run %s)\n' "$label" "$script"
  if npm run --silent "$script"; then printf '   ✓ %s\n' "$label"
  else printf '   ✗ %s (실패)\n' "$label"; fail=1; fi
}

gate "typecheck" typecheck
gate "lint"      lint      optional
gate "build"     build
gate "test"      test      optional

if [ "$fail" -eq 0 ]; then
  printf '\n✅ 모든 게이트 통과 — 커밋 허용\n'; exit 0
else
  printf '\n❌ 게이트 실패 — 커밋 차단, 태스크 doing 유지\n'; exit 1
fi
