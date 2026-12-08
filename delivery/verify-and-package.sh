#!/usr/bin/env bash
# Run only from the trusted, isolated Linux VM as ghrunner, with the Actions service stopped.
set -Eeuo pipefail
umask 077
[[ "$(hostname)" == repx-ci-vm && "$(id -un)" == ghrunner ]] || { echo 'Requires isolated repx-ci-vm as ghrunner'; exit 1; }
[[ $# == 2 && "$2" =~ ^[a-f0-9]{40}$ ]] || { echo 'Usage: verify-and-package.sh /path/to/reviewed-clean-checkout full-approved-sha'; exit 2; }
root=$(realpath "$1"); sha=$2
[[ "$root" == /home/ghrunner/* && "$root" != /home/ghrunner/_work/* && "$root" != /home/ghrunner/_work ]] || { echo 'Use a separate dedicated guest checkout'; exit 2; }
cd "$root"
[[ "$(git rev-parse HEAD)" == "$sha" && -z "$(git status --porcelain --untracked-files=all)" ]] || { echo 'Reviewed SHA or clean checkout check failed'; exit 3; }
[[ ! -e .env && ! -e repx.db ]] || { echo 'Production-like files present; refusing'; exit 3; }
[[ "$(node -v)" == v24.* ]] || { echo 'Node 24 required'; exit 3; }
# Explicit local execution only; no GitHub workflow dispatch, pushes, releases or deployment.
export CI=true DATABASE_URL='' GEMINI_API_KEY='' WORKOUTX_API_KEY='' WORKOUTX_ENABLED=false NODE_OPTIONS='--max-old-space-size=3072' NPM_CONFIG_CACHE=/home/ghrunner/.npm-cache PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers
unset GH_TOKEN GITHUB_TOKEN GOOGLE_API_KEY OPENAI_API_KEY
out=$(mktemp -d "/home/ghrunner/repx-delivery-${sha:0:12}-XXXXXXXX")
status=failed; trap 'printf "status=%s\ncommit=%s\n" "$status" "$sha" > "$out/STATUS.txt"; echo "Local delivery record: $out"' EXIT
exec > >(tee "$out/verification.log") 2>&1
npm ci --include=dev --prefer-offline
npm run check:structure
npm run type-check
npm run build
# The current workpack includes this required gate; fail rather than silently skip it.
npm run check:budgets
npm test -- --pool=forks --maxWorkers=1
npm run assets:check-public
npm run assets:check
npx --no-install playwright install chromium
npm run verify:browser
node --import tsx scripts/verification/verify-city-arena-responsive-ux.ts
node --import tsx scripts/verification/verify-city-arena-multitab-locks.ts
npm audit --audit-level=high
npm run check:build
git diff --exit-code HEAD --
[[ "$(git rev-parse HEAD)" == "$sha" ]]
printf 'commit=%s\nnode=%s\nnpm=%s\ncreated=%s\n' "$sha" "$(node -v)" "$(npm -v)" "$(date -u +%FT%TZ)" > "$out/BUILD-INFO.txt"
tar --exclude='*.map' -czf "$out/repx-build.tar.gz" dist dist-server package.json package-lock.json
(cd "$out" && sha256sum repx-build.tar.gz > SHA256SUMS && sha256sum -c SHA256SUMS)
status=passed
