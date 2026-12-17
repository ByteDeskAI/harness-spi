import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

test("probe isolates both tokens and requires matching successful receipts", () => {
  const workflow = readFileSync(".github/workflows/probe-spi.yml", "utf8");
  assert.match(workflow, /consumer: \[harness-spi-architect, harness-spi-registry\]/);
  assert.match(workflow, /repositories: \$\{\{ matrix.consumer \}\}/);
  assert.match(workflow, /permission-contents: write/);
  assert.doesNotMatch(workflow, /harness-spi-published|permission-pull-requests|checkout|vendor\.yml/);
  const script = workflow.split("run: |\n")[1];
  assert.ok(script);
  const run = { actor: { id: 368353601 }, display_title: "SPI probe 123-1", head_branch: "main",
    event: "repository_dispatch", status: "completed", conclusion: "success", html_url: "https://github.com/example" };
  function send(runs: typeof run[], count = 1): number | null {
    const mocks = `
      gh() {
        if [[ "$2" == installation/repositories ]]; then echo "$SCOPE"
        else [[ "$*" == *"repos/Helms-AI/harness-spi-registry/dispatches"* && "$*" == *"event_type=harness-spi-probe"* ]]
        fi
      }
      curl() { echo "$RUNS"; }
      sleep() { exit 2; }
    `;
    return spawnSync("bash", ["-eo", "pipefail", "-c", mocks + script], {
      env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: "/dev/null", TARGET: "Helms-AI/harness-spi-registry",
        PROBE_ID: "123-1", RUNS: JSON.stringify({ workflow_runs: runs }),
        SCOPE: JSON.stringify({ total_count: count, repositories: [{ full_name: "Helms-AI/harness-spi-registry" }] }) }
    }).status;
  }
  assert.equal(send([run]), 0);
  for (const runs of [[], [run, run], [{ ...run, conclusion: "skipped" }], [{ ...run, actor: { id: 1 } }],
    [{ ...run, display_title: "SPI probe 123-2" }]]) assert.notEqual(send(runs), 0);
  assert.notEqual(send([run], 2), 0);
});
