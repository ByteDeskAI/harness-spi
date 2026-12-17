#!/usr/bin/env bash
set -euo pipefail
# Enter a fresh runner directory. No live API credentials or network Git transports.
root=$PWD
cd "${RUNNER_TEMP:?}/spi-replay"
export REPLAY=$PWD PATH="$PWD:$PATH" GIT_ALLOW_PROTOCOL=file
unset NODE_AUTH_TOKEN GH_TOKEN GITHUB_TOKEN
name=$(cat name)
export GITHUB_REPOSITORY="Helms-AI/harness-spi-$name" CONSUMER="harness-spi-$name"
GITHUB_SHA=$(cat revision)
export GITHUB_SHA RUNNER_TEMP="$REPLAY/tmp" GITHUB_OUTPUT="$REPLAY/output"
mkdir "$RUNNER_TEMP"
export GIT_CONFIG_COUNT=2
export GIT_CONFIG_KEY_0="url.file://$REPLAY/catalog.insteadOf" GIT_CONFIG_VALUE_0=https://github.com/Helms-AI/marketplace.git
export GIT_CONFIG_KEY_1="url.file://$REPLAY/upstream.insteadOf" GIT_CONFIG_VALUE_1=https://github.com/Helms-AI/harness-spi.git

# Execute only named run steps from the pinned snapshots. Never evaluate action inputs.
step() {
  ruby -ryaml -e '
    file, job, name = ARGV
    steps = YAML.safe_load(File.read(file)).fetch("jobs").fetch(job).fetch("steps")
    match = steps.select { |s| s["name"] == name }
    abort "Missing or ambiguous step: #{name}" unless match.length == 1
    puts match.first.fetch("run")
  ' "$1" "$2" "$3" | bash -eu -o pipefail
}
sync() {
  # GitHub allocates a separate output file for each step.
  : > "$GITHUB_OUTPUT"
  step .github/workflows/sync-ryanhelms-deps.yml sync "$1"
}
value() { sed -n "s/^$1=//p" "$GITHUB_OUTPUT"; }

step notify.yml verify 'Wait for the tagged marketplace copy of this revision'
VERSION=$(value version)
export VERSION
test "$VERSION" = 0.16.1
step notify.yml notify 'Request reconciliation'
cat event
cd consumer
grep -q 'harness-spi-published' .github/workflows/sync-ryanhelms-deps.yml
cp runtime.lock.json "$REPLAY/expected.lock"
old=5a1d621bf9dda1fe01bfe3cdf94a45582c88e9c1
node scripts/pin-runtime.mts --source "$root" --commit "$old"
if [[ $name == registry ]]; then
  # Registry validates the old pin in both guides before replacing it.
  for guide in docs/getting-started/{installation,overview}.md; do
    sed -e 's/Harness SPI 0.16.1/Harness SPI 0.16.0/g' -e "s/$GITHUB_SHA/$old/g" "$guide" > "$guide.tmp"
    mv "$guide.tmp" "$guide"
  done
  reconcile='Verify the marketplace runtime against Harness SPI main'
  expected=0.2.4
else
  reconcile='Reconcile published Harness SPI'
  expected=0.7.2
fi
git config user.name Replay
git config user.email replay@example.com
git add -u
git commit -qm 'test: start with the previous runtime'
git clone -q --bare . "$REPLAY/origin"
git remote add origin "$REPLAY/origin"
git rev-parse HEAD > "$REPLAY/base"
: > "$GITHUB_OUTPUT"
sync "$reconcile"
cmp runtime.lock.json "$REPLAY/expected.lock"
node scripts/pin-runtime.mts --check

export BRANCH=chore/sync-ryanhelms-deps COMMIT_MODE=pr
export PLUGIN_FORGE_CLI="$REPLAY/forge/scripts/plugin-forge.mjs"
EXPECTED_BASE=$(cat "$REPLAY/base")
export EXPECTED_BASE
if [[ $name == registry ]]; then
  test "$(value updated)" = true
  sync 'Prepare one Registry patch for all changes'
  VERSION=$(value version)
  SUMMARY=$(value summary)
  export SUMMARY
  sync 'Publish or update the dependency PR'
else
  sync 'Prepare one patch release'
fi
HEAD_SHA=$(value head)
export HEAD_SHA
test "$HEAD_SHA" = "$(git rev-parse HEAD)"
test "$(jq -r .version package.json)" = "$expected"
git diff --check "$EXPECTED_BASE" HEAD

# Run actual checks before allowing the simulated GitHub status rollup to go green.
npm run verify
if [[ $name == registry ]]; then npm run site:test; fi
test "$(jq -r .version site/dist/version.json)" = "$expected"
git diff --exit-code --quiet
echo "$HEAD_SHA" > "$REPLAY/passed"
if [[ $name == registry ]]; then
  export PR_NUMBER=1 EXPECTED_HEAD="$HEAD_SHA" GH_TOKEN=replay GH_MERGE_TOKEN=replay
  sync 'Squash only the tested head after checks and reviews'
else
  export BASE_SHA="$EXPECTED_BASE" PREVIOUS='' APP_TOKEN=replay
  sync 'Reuse the App PR and require checks on this exact revision'
fi
test -s "$REPLAY/pr"
cmp "$REPLAY/passed" "$REPLAY/merged"

# Squash into a disposable local main and stage exactly the plugin's vendor manifest.
git switch -q --detach "$EXPECTED_BASE"
git merge --squash "$HEAD_SHA" >/dev/null
git commit -qm 'test: squash dependency update locally'
test "$(git rev-parse 'HEAD^{tree}')" = "$(git rev-parse "$HEAD_SHA^{tree}")"
mkdir "$REPLAY/package"
paths=()
while IFS= read -r file; do paths+=("$file"); done < <(jq -r '.output[]' vendor.json)
git archive HEAD -- "${paths[@]}" | tar -x -C "$REPLAY/package"
cmp runtime.lock.json "$REPLAY/package/runtime.lock.json"
diff -qr runtime "$REPLAY/package/runtime"
test "$(jq -r .version "$REPLAY/package/.claude-plugin/plugin.json")" = "$expected"

: > "$GITHUB_OUTPUT"
sync "$reconcile"
git diff --exit-code --quiet
if [[ $name == registry ]]; then
  test "$(value updated)" = false
  sync 'Prepare one Registry patch for all changes'
  test "$(value updated)" = false
else
  sync 'Prepare one patch release'
  test -z "$(value head)"
fi
test "$(git rev-parse HEAD^)" = "$EXPECTED_BASE"
echo "### $CONSUMER — dry run passed
Verified marketplace v2.9.3 and replayed SPI 0.16.0 → 0.16.1 ($GITHUB_SHA).
Runtime hashes, tests, build and staged package $expected passed. Repeating the update made no changes.
Dispatch, PR checks and merge were simulated locally. Nothing was published." >> "$GITHUB_STEP_SUMMARY"
