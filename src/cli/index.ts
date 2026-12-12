#!/usr/bin/env bun
import { mkdirSync, writeFileSync } from "node:fs";
import {
  cleanupOrphanedSandboxes,
  listArchivedRuns,
  runMultiverseExperiment,
  runRaceHunterAgent,
} from "../lib/interleave/archil-runner";
import { SCENARIO_LIST } from "../lib/interleave/scenarios";
import type { CodeVariant, ExperimentRun, ScenarioId } from "../lib/interleave/types";

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  amber: "\x1b[33m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  white: "\x1b[97m",
};

function printHeader() {
  console.log(`\n${C.bold}${C.white}INTERLEAVE${C.reset} ${C.dim}— Multiverse Concurrency Debugger (powered by Archil)${C.reset}`);
}

function printRunSummary(run: ExperimentRun) {
  console.log(`\n${C.bold}Paused Checkpoint${C.reset}`);
  console.log(`  Base Sandbox   ${C.dim}${run.baseSandboxId}${C.reset} (${run.baseCreateMs}ms boot · ${run.pauseMs}ms pause)`);
  console.log(`  Checkpoint     ${C.dim}${run.checkpointId}${C.reset}`);
  console.log(`  Parallel Fork  ${C.cyan}${run.parallelForkMs}ms${C.reset} for ${run.timelines.length} live Firecracker VMs`);
  console.log(`  Inherited RAM  PID ${C.white}${run.frozenState.pid}${C.reset} · nonce ${C.cyan}${run.frozenState.inMemoryNonce}${C.reset} ${run.summary.allMemoryMatched ? `${C.green}✓ ALL MATCHED${C.reset}` : `${C.red}✗ MISMATCH${C.reset}`}`);

  console.log(`\n${C.bold}Multiverse Timelines${C.reset}`);
  for (const [i, tl] of run.timelines.entries()) {
    const branch = i === run.timelines.length - 1 ? "└─" : "├─";
    const status = tl.invariant.passed
      ? `${C.green}PASS${C.reset}`
      : `${C.red}${C.bold}FAIL${C.reset}`;
    console.log(
      `  ${C.dim}${branch}${C.reset} [${status}] ${C.white}${tl.scheduleName}${C.reset} ${C.dim}(${tl.forkMs}ms fork · ${tl.execMs}ms exec · ${tl.forkSandboxId.slice(0, 8)})${C.reset}`
    );
    console.log(
      `       ${tl.invariant.passed ? C.green : C.red}${tl.invariant.headline}${C.reset} ${C.dim}— expected ${tl.invariant.expected}, got ${tl.invariant.actual}${C.reset}`
    );
    console.log(`       ${C.dim}Order: ${tl.releaseOrder.join(" → ")}${C.reset}`);
  }

  const verdictColor = run.summary.failed === 0 ? C.green : C.red;
  console.log(
    `\n${C.bold}Verdict:${C.reset} ${verdictColor}${run.summary.passed}/${run.summary.total} schedules passed${C.reset} ${C.dim}(total ${(run.totalMs / 1000).toFixed(1)}s)${C.reset}`
  );
  if (run.archiveDiskId) {
    console.log(`${C.dim}Archived to Archil Disk ${run.archiveDiskId} → ${run.archiveKey}${C.reset}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "help";
  const scenarioArg = (args[1] || "ticket-drop") as ScenarioId;
  const exportFlag = args.includes("--export");

  printHeader();

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(`
${C.bold}Commands:${C.reset}
  bun run interleave run [scenario] [--export]     Fork buggy code across parallel Archil VMs to expose races
  bun run interleave verify [scenario]             Replay failing schedules against the atomic fix
  bun run interleave agent [scenario] [--export]   Run autonomous Race-Hunter Agent (hunt → diagnose → fix → verify)
  bun run interleave archive                       List archived runs stored on your Archil Disk
  bun run interleave cleanup                       Delete any leftover interleave-* sandboxes

${C.bold}Scenarios:${C.reset}
${SCENARIO_LIST.map((s) => `  ${C.cyan}${s.id.padEnd(18)}${C.reset} ${s.tagline}`).join("\n")}
`);
    return;
  }

  if (cmd === "cleanup") {
    const res = await cleanupOrphanedSandboxes();
    console.log(`${C.green}Deleted ${res.deleted.length} sandboxes.${C.reset}`);
    for (const d of res.deleted) console.log(`  - ${d}`);
    if (res.failed.length) {
      console.log(`${C.red}Failed: ${res.failed.join(", ")}${C.reset}`);
    }
    return;
  }

  if (cmd === "archive") {
    const { diskId, runs } = await listArchivedRuns();
    if (!diskId || runs.length === 0) {
      console.log(`${C.dim}No archived runs found on Archil Disk yet.${C.reset}`);
      return;
    }
    console.log(`\n${C.bold}Archil Disk Archive${C.reset} ${C.dim}(${diskId})${C.reset}`);
    for (const r of runs) {
      const badge = r.failed > 0 ? `${C.red}${r.failed} failed${C.reset}` : `${C.green}${r.passed}/${r.total} pass${C.reset}`;
      console.log(`  ${r.runId}  [${r.variant}]  ${badge}  ${C.dim}${r.createdAt}${C.reset}`);
    }
    return;
  }

  if (cmd === "run" || cmd === "verify") {
    const variant: CodeVariant = cmd === "verify" ? "fixed" : "buggy";
    const run = await runMultiverseExperiment({ scenarioId: scenarioArg, variant }, (evt) => {
      if (evt.type === "status") {
        console.log(`${C.dim}[${(evt.elapsedMs / 1000).toFixed(1)}s]${C.reset} ${evt.message}`);
      } else if (evt.type === "sandbox_paused") {
        console.log(`${C.cyan}  ⏸ Paused ${evt.sandboxId.slice(0, 8)} in ${evt.pauseMs}ms (PID ${evt.frozenState.pid})${C.reset}`);
      } else if (evt.type === "forks_ready") {
        console.log(`${C.cyan}  ⑂ Forked ${evt.forks.length} live VMs in ${evt.parallelForkMs}ms${C.reset}`);
      }
    });
    printRunSummary(run);

    if (exportFlag) {
      mkdirSync("exported-tests", { recursive: true });
      const outPath = `exported-tests/${run.scenarioId}.regression.test.ts`;
      writeFileSync(outPath, run.regressionTestCode);
      console.log(`${C.green}Exported regression test → ${outPath}${C.reset}`);
    }
    return;
  }

  if (cmd === "agent") {
    const campaign = await runRaceHunterAgent(scenarioArg, (evt) => {
      if (evt.type === "agent_stage") {
        console.log(`\n${C.bold}${C.amber}▸ [${evt.stage.toUpperCase()}]${C.reset} ${evt.message}`);
      } else if (evt.type === "status") {
        console.log(`  ${C.dim}[${(evt.elapsedMs / 1000).toFixed(1)}s]${C.reset} ${evt.message}`);
      }
    });

    console.log(`\n${C.bold}=== BEFORE (BUGGY) ===${C.reset}`);
    printRunSummary(campaign.buggyRun);

    console.log(`\n${C.bold}=== AGENT DIAGNOSIS (${campaign.diagnosis.mode}) ===${C.reset}`);
    console.log(`  ${C.white}${campaign.diagnosis.summary}${C.reset}`);
    console.log(`  ${C.dim}${campaign.diagnosis.rootCause}${C.reset}`);
    console.log(`  ${C.green}Fix:${C.reset} ${campaign.diagnosis.patchSummary}`);

    console.log(`\n${C.bold}=== AFTER (ATOMIC FIX REPLAY) ===${C.reset}`);
    printRunSummary(campaign.fixedRun);

    console.log(
      `\n${C.bold}${C.green}PROOF:${C.reset} ${C.red}${campaign.buggyRun.summary.passed}/${campaign.buggyRun.summary.total}${C.reset} → ${C.green}${campaign.fixedRun.summary.passed}/${campaign.fixedRun.summary.total} schedules passed${C.reset}\n`
    );

    if (exportFlag) {
      mkdirSync("exported-tests", { recursive: true });
      const outPath = `exported-tests/${scenarioArg}.regression.test.ts`;
      writeFileSync(outPath, campaign.buggyRun.regressionTestCode);
      console.log(`${C.green}Exported regression test → ${outPath}${C.reset}`);
    }
    return;
  }

  console.error(`${C.red}Unknown command: ${cmd}${C.reset}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(`${C.red}Error:${C.reset}`, err instanceof Error ? err.message : err);
  process.exit(1);
});
