#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  architect) consumer=2c8023581ba444f636ea2898dc00182d20a3aab0 ;;
  registry) consumer=09a270539f771c847b166f2a1814303e7a8d909f ;;
  *) exit 1 ;;
esac

dir="${RUNNER_TEMP:?}/spi-replay"
mkdir "$dir"
echo "$1" > "$dir/name"
cp .github/replay/gh "$dir/"
# Inputs are immutable. Do not let a moved marketplace tag change the replay.
fetch() {
  git init -q -b main "$dir/$1"
  git -C "$dir/$1" fetch -q --depth=1 "https://github.com/Helms-AI/$2.git" "$3"
  git -C "$dir/$1" checkout -q -B main FETCH_HEAD
  git -C "$dir/$1" rev-parse HEAD
}
fetch consumer "harness-spi-$1" "$consumer"
test "$(git -C "$dir/consumer" rev-parse HEAD)" = "$consumer"
if [[ $1 == registry ]]; then
  fetch forge plugin-forge 5e2386306f3ebb3aa7769f4b42803f0b9eb6d650
fi
fetch catalog marketplace refs/tags/v2.9.3
test "$(git -C "$dir/catalog" rev-parse HEAD)" = d5397c4dcf89f310aae4621454acb5e773de7a27
git -C "$dir/catalog" tag v2.9.3 HEAD
git -C "$dir/catalog" fetch -q --depth=1 https://github.com/Helms-AI/marketplace.git c2ec5347a863717a3bdf8e8fab6fdfcfd370a901
git -C "$dir/catalog" show c2ec5347a863717a3bdf8e8fab6fdfcfd370a901:.github/workflows/notify-spi.yml > "$dir/notify.yml"
target=d94f3737e3327e0ff953f84e1d7d6852b9695087
git merge-base --is-ancestor "$target" HEAD
git init --bare -q -b main "$dir/upstream"
git -C "$dir/upstream" fetch -q "$PWD" "$target:refs/heads/main"
git archive "$target" .claude-plugin | tar -x -C "$dir"
echo "$target" > "$dir/revision"
cp "$dir/catalog/plugins/harness-spi/.vendored-from" "$dir/marker"
grep -qx 'v0.16.1 d94f373' "$dir/marker"
