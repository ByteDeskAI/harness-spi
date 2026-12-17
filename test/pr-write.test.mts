import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";

test("PR access is opt-in and isolated from dispatch tokens", () => {
  const caller = readFileSync(".github/workflows/probe-spi.yml", "utf8");
  assert.match(caller, /test_pr_write:\s+description: .*\s+type: boolean\s+default: false/);
  assert.match(caller, /if: inputs.test_pr_write && github.ref == 'refs\/heads\/main'/);
  assert.match(caller, /uses: \.\/\.github\/workflows\/probe-pr-write.yml/);
});

test("temporary drafts are edited, closed and removed even after a failed edit", (t) => {
  const workflow = readFileSync(".github/workflows/probe-pr-write.yml", "utf8");
  assert.match(workflow, /repositories: \$\{\{ matrix.consumer \}\}/);
  assert.match(workflow, /permission-pull-requests: write/);
  assert.doesNotMatch(workflow, /\/merge\b|auto-merge|checkout|publish/);
  const script = workflow.split("run: |\n")[1];
  assert.ok(script);
  const mocks = `
    gh() {
      shift
      echo "$*" >> calls
      case "$*" in
        installation/repositories) echo '{"total_count":1,"repositories":[{"full_name":"Helms-AI/harness-spi-registry"}]}' ;;
        */commits/main) echo '{"sha":"base","commit":{"tree":{"sha":"tree"}}}' ;;
        *git/trees*) cat >/dev/null; echo '{"sha":"tree2"}' ;;
        *git/commits*) echo '{"sha":"head"}' ;;
        *git/matching-refs*) if [[ ! -f branch ]]; then echo '[]'
          elif [[ $MODE == moved ]]; then echo '[{"object":{"sha":"other"}}]'
          else echo '[{"object":{"sha":"head"}}]'; fi ;;
        *DELETE*git/refs*) rm branch ;;
        *POST*git/refs*) touch branch ;;
        *POST*pulls*) touch open; [[ $MODE != lost ]] || return 1; receipt ;;
        *pulls\\?*) echo '['; receipt; echo ']' ;;
        *pulls/42*state=closed*) rm open; receipt ;;
        *pulls/42*body=*) [[ $MODE != failed ]] || return 1; touch edited; receipt ;;
        *pulls/42) receipt ;;
        *) exit 31 ;;
      esac
    }
    receipt() {
      state=closed; if [[ -f open ]]; then state=open; fi
      body=""; if [[ -f edited ]]; then body="Verified PR write access for SPI probe 123-1."; fi
      echo '{"number":42,"user":{"id":368353601,"login":"helms-ai-site-sync[bot]"},"head":{"ref":"chore/spi-probe-123-1","sha":"head","repo":{"full_name":"Helms-AI/harness-spi-registry"}},"base":{"ref":"main"},"draft":true,"merged":false,"state":"'"$state"'","body":"'"$body"'"}'
    }
  `;
  for (const mode of ["normal", "failed", "lost", "moved"]) {
    const cwd = mkdtempSync(join(tmpdir(), "spi-pr-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const result: SpawnSyncReturns<string> = spawnSync("bash", ["-eo", "pipefail", "-c", mocks + script], { cwd, encoding: "utf8",
      env: { PATH: process.env.PATH, TARGET: "Helms-AI/harness-spi-registry", PROBE_ID: "123-1",
        MODE: mode, GITHUB_STEP_SUMMARY: "/dev/null" } });
    assert.equal(result.status === 0, mode === "normal", result.stderr);
    const calls = readFileSync(join(cwd, "calls"), "utf8");
    assert.match(calls, /POST .*pulls .*draft=true/);
    if (mode !== "lost") assert.match(calls, /PATCH .*pulls\/42 .*body=/);
    assert.match(calls, /PATCH .*pulls\/42 .*state=closed/);
    assert.equal(calls.includes("DELETE"), mode !== "moved");
  }
});
