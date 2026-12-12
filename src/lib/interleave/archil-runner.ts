import { Archil, type Disk, type Sandbox } from "disk";
import { getScenario, type RawWorkerResult } from "./scenarios";
import type {
  AgentCampaignResult,
  AgentDiagnosis,
  ArchivedRunMeta,
  CodeVariant,
  ExperimentRun,
  FrozenVmState,
  ScenarioId,
  ScheduleDefinition,
  StreamEvent,
  TimelineResult,
  TraceEvent,
} from "./types";

const ARCHIVE_DISK_NAME = "interleave-archive";
const DEFAULT_REGION = process.env.ARCHIL_REGION || "aws-us-east-1";

export function getArchilConfig() {
  const apiKey = process.env.ARCHIL_API_KEY;
  const region = process.env.ARCHIL_REGION || DEFAULT_REGION;
  return { apiKey, region, configured: Boolean(apiKey && apiKey.trim().length > 0) };
}

export function createArchilClient(): Archil {
  const { apiKey, region } = getArchilConfig();
  if (!apiKey) {
    throw new Error(
      "Missing ARCHIL_API_KEY. Create one at https://console.archil.com/api-keys and add it to .env.local."
    );
  }
  return new Archil({ apiKey, region });
}

let cachedArchiveDisk: Disk | null = null;

export async function getOrCreateArchiveDisk(client?: Archil): Promise<Disk> {
  if (cachedArchiveDisk) return cachedArchiveDisk;
  const archil = client ?? createArchilClient();
  const existing = await archil.disks.list({ name: ARCHIVE_DISK_NAME });
  const match = existing.find((d) => d.name === ARCHIVE_DISK_NAME);
  if (match) {
    cachedArchiveDisk = match;
    return match;
  }
  const { disk } = await archil.disks.create({ name: ARCHIVE_DISK_NAME });
  cachedArchiveDisk = disk;
  return disk;
}

export async function archiveRunToDisk(
  run: ExperimentRun,
  client?: Archil
): Promise<{ diskId: string; key: string }> {
  const disk = await getOrCreateArchiveDisk(client);
  const key = `runs/${run.runId}.json`;
  const testKey = `tests/${run.runId}.test.ts`;
  const withArchive: ExperimentRun = {
    ...run,
    archiveDiskId: disk.id,
    archiveKey: key,
  };

  await Promise.all([
    disk.putObject(key, JSON.stringify(withArchive, null, 2), "application/json"),
    disk.putObject(testKey, run.regressionTestCode, "text/typescript"),
  ]);

  // Update lightweight index object so listing archived runs is a single O(1) read
  const indexKey = "runs/index.json";
  let entries: ArchivedRunMeta[] = [];
  try {
    const raw = await disk.getObject(indexKey);
    entries = JSON.parse(new TextDecoder().decode(raw)) as ArchivedRunMeta[];
  } catch {
    entries = [];
  }
  const meta: ArchivedRunMeta = {
    runId: run.runId,
    key,
    scenarioId: run.scenarioId,
    scenarioTitle: run.scenarioTitle,
    variant: run.variant,
    createdAt: run.createdAt,
    passed: run.summary.passed,
    failed: run.summary.failed,
    total: run.summary.total,
    totalMs: run.totalMs,
    diskId: disk.id,
  };
  entries = [meta, ...entries.filter((e) => e.runId !== run.runId)].slice(0, 30);
  await disk.putObject(indexKey, JSON.stringify(entries, null, 2), "application/json");

  return { diskId: disk.id, key };
}

export async function listArchivedRuns(): Promise<{
  diskId: string | null;
  runs: ArchivedRunMeta[];
}> {
  if (!getArchilConfig().configured) return { diskId: null, runs: [] };
  const client = createArchilClient();
  const existing = await client.disks.list({ name: ARCHIVE_DISK_NAME });
  const disk = existing.find((d) => d.name === ARCHIVE_DISK_NAME);
  if (!disk) return { diskId: null, runs: [] };
  cachedArchiveDisk = disk;

  try {
    const raw = await disk.getObject("runs/index.json");
    const runs = JSON.parse(new TextDecoder().decode(raw)) as ArchivedRunMeta[];
    return { diskId: disk.id, runs };
  } catch {
    return { diskId: disk.id, runs: [] };
  }
}

export async function getArchivedRun(runId: string): Promise<ExperimentRun | null> {
  if (!/^[a-zA-Z0-9_-]+$/.test(runId)) return null;
  const disk = await getOrCreateArchiveDisk();
  try {
    const raw = await disk.getObject(`runs/${runId}.json`);
    return JSON.parse(new TextDecoder().decode(raw)) as ExperimentRun;
  } catch {
    return null;
  }
}

function buildGateScript(releaseOrder: string[]): string {
  const safeGates = releaseOrder.map((g) => {
    if (!/^[a-z0-9-]+$/.test(g)) throw new Error(`Invalid gate name: ${g}`);
    return g;
  });

  const lines = safeGates.map(
    (g) => `touch /app/gates/${g}
for i in $(seq 1 120); do [ -f /app/events/done-${g} ] && break; sleep 0.025; done`
  );

  lines.push(
    `for i in $(seq 1 120); do [ -f /app/result.json ] && break; sleep 0.025; done`
  );
  lines.push(`cat /app/result.json`);
  return lines.join("\n");
}

function parseTrace(rawTrace: string): TraceEvent[] {
  return rawTrace
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as TraceEvent;
      } catch {
        return null;
      }
    })
    .filter((e): e is TraceEvent => e !== null);
}

export interface RunExperimentOptions {
  scenarioId: ScenarioId;
  variant: CodeVariant;
  schedules?: ScheduleDefinition[];
  persistToDisk?: boolean;
}

export async function runMultiverseExperiment(
  options: RunExperimentOptions,
  onEvent?: (event: StreamEvent) => void
): Promise<ExperimentRun> {
  const tStart = performance.now();
  const emit = (e: StreamEvent) => onEvent?.(e);
  const elapsed = () => Math.round(performance.now() - tStart);

  const client = createArchilClient();
  const { region } = getArchilConfig();
  const scenario = getScenario(options.scenarioId);
  const schedules =
    options.schedules && options.schedules.length > 0
      ? options.schedules
      : scenario.defaultSchedules;

  const runId = `run-${options.scenarioId}-${options.variant}-${Date.now().toString(36)}`;
  const tag = Date.now().toString(36);
  const createdSandboxes: Sandbox[] = [];

  try {
    emit({
      type: "status",
      phase: "creating",
      message: `Booting base Firecracker sandbox (${scenario.shortTitle} · ${options.variant})…`,
      elapsedMs: elapsed(),
    });

    const tCreate = performance.now();
    const base = await client.sandboxes.create({
      name: `interleave-base-${tag}`,
      baseImage: "oven/bun:1-slim",
      vcpuCount: 1,
      memSizeMiB: 1024,
      idleTtlSeconds: 300,
    });
    createdSandboxes.push(base);
    const baseCreateMs = Math.round(performance.now() - tCreate);

    emit({
      type: "sandbox_created",
      sandboxId: base.id,
      sandboxName: base.name,
      createMs: baseCreateMs,
    });

    emit({
      type: "status",
      phase: "running_to_freeze",
      message: "Running app to mid-flight checkpoint (Alice reads state into RAM)…",
      elapsedMs: elapsed(),
    });

    const workerCode = scenario.buildWorkerScript(options.variant);
    await base.exec("mkdir -p /app");
    await base.files.uploadFile(new TextEncoder().encode(workerCode), "/app/worker.ts");

    const workerProc = await base.run("bun /app/worker.ts");

    const waitReady = await base.exec(
      "for i in $(seq 1 120); do [ -f /app/ready ] && cat /app/ready && exit 0; sleep 0.05; done; exit 1"
    );
    if (waitReady.exitCode !== 0 || !waitReady.stdout.trim()) {
      throw new Error(`Worker failed to reach freeze point: ${waitReady.stderr || waitReady.stdout}`);
    }

    const readyData = JSON.parse(waitReady.stdout.trim()) as {
      pid: number;
      memoryVars: Array<{ key: string; value: string; actor?: "alice" | "bob" }>;
      dbSummary: string;
      waitingGates: string[];
    };

    await workerProc.disconnect();

    emit({
      type: "status",
      phase: "pausing",
      message: `Pausing live microVM (PID ${readyData.pid} · CPU + RAM + SQLite snapshot)…`,
      elapsedMs: elapsed(),
    });

    const tPause = performance.now();
    await base.pause({ wait: true });
    const pauseMs = Math.round(performance.now() - tPause);
    const checkpointId = base.checkpoint || `sandbox-${base.id}-epoch-1`;

    // Note: inMemoryNonce is still ONLY in RAM until the children resume!
    const preliminaryFrozenState: FrozenVmState = {
      pid: readyData.pid,
      inMemoryNonce: "sealed-in-ram",
      memoryVars: readyData.memoryVars,
      dbSummary: readyData.dbSummary,
      waitingGates: readyData.waitingGates,
    };

    emit({
      type: "sandbox_paused",
      sandboxId: base.id,
      checkpointId,
      pauseMs,
      frozenState: preliminaryFrozenState,
    });

    emit({
      type: "status",
      phase: "forking",
      message: `Forking paused microVM into ${schedules.length} parallel live timelines…`,
      elapsedMs: elapsed(),
    });

    const tForkAll = performance.now();
    const forkEntries = await Promise.all(
      schedules.map(async (schedule, idx) => {
        const tOne = performance.now();
        const fork = await base.fork({
          name: `interleave-f${idx + 1}-${tag}`,
          wait: true,
        });
        createdSandboxes.push(fork);
        return {
          schedule,
          fork,
          forkMs: Math.round(performance.now() - tOne),
        };
      })
    );
    const parallelForkMs = Math.round(performance.now() - tForkAll);

    emit({
      type: "forks_ready",
      parallelForkMs,
      forks: forkEntries.map((f) => ({
        scheduleId: f.schedule.id,
        scheduleName: f.schedule.name,
        sandboxId: f.fork.id,
        sandboxName: f.fork.name,
        forkMs: f.forkMs,
      })),
    });

    emit({
      type: "status",
      phase: "executing",
      message: `Stepping ${schedules.length} independent execution orders across live forks…`,
      elapsedMs: elapsed(),
    });

    let referenceNonce: string | null = null;
    const rawTimelines = await Promise.all(
      forkEntries.map(async ({ schedule, fork, forkMs }) => {
        const tExec = performance.now();
        const gateCmd = buildGateScript(schedule.releaseOrder);
        const execRes = await fork.exec(gateCmd);
        if (execRes.exitCode !== 0 || !execRes.stdout.trim()) {
          throw new Error(
            `Schedule ${schedule.id} failed in fork ${fork.id}: ${execRes.stderr || execRes.stdout}`
          );
        }
        const traceRes = await fork.exec("cat /app/events/trace.jsonl");
        const execMs = Math.round(performance.now() - tExec);

        const raw = JSON.parse(execRes.stdout.trim()) as RawWorkerResult;
        if (!referenceNonce) referenceNonce = raw.inMemoryNonce;
        const trace = parseTrace(traceRes.stdout);
        const evaluated = scenario.evaluateOutcome(raw);

        const timeline: TimelineResult = {
          scheduleId: schedule.id,
          scheduleName: schedule.name,
          description: schedule.description,
          releaseOrder: schedule.releaseOrder,
          forkSandboxId: fork.id,
          forkSandboxName: fork.name,
          forkMs,
          execMs,
          pid: raw.pid,
          inMemoryNonce: raw.inMemoryNonce,
          inheritedMemoryMatch: raw.pid === readyData.pid,
          trace,
          dbTables: evaluated.dbTables,
          artifacts: evaluated.artifacts,
          invariant: evaluated.invariant,
        };

        emit({ type: "timeline_complete", timeline });
        return timeline;
      })
    );

    const commonNonce = rawTimelines[0]?.inMemoryNonce || "unknown";
    const timelines = rawTimelines.map((t) => ({
      ...t,
      inheritedMemoryMatch: t.pid === readyData.pid && t.inMemoryNonce === commonNonce,
    }));

    const frozenState: FrozenVmState = {
      ...preliminaryFrozenState,
      inMemoryNonce: commonNonce,
    };

    const passed = timelines.filter((t) => t.invariant.passed).length;
    const failed = timelines.length - passed;
    const allMemoryMatched = timelines.every((t) => t.inheritedMemoryMatch);

    const failingSchedules = timelines
      .filter((t) => !t.invariant.passed)
      .map((t) => ({
        id: t.scheduleId,
        name: t.scheduleName,
        description: t.description,
        releaseOrder: t.releaseOrder,
      }));

    const regressionTestCode = scenario.generateRegressionTest(
      failingSchedules.length > 0 ? failingSchedules : schedules
    );

    const run: ExperimentRun = {
      runId,
      createdAt: new Date().toISOString(),
      scenarioId: options.scenarioId,
      scenarioTitle: scenario.title,
      variant: options.variant,
      region,
      baseSandboxId: base.id,
      baseSandboxName: base.name,
      checkpointId,
      baseCreateMs,
      pauseMs,
      parallelForkMs,
      totalMs: elapsed(),
      frozenState,
      timelines,
      summary: {
        total: timelines.length,
        passed,
        failed,
        allMemoryMatched,
      },
      regressionTestCode,
    };

    if (options.persistToDisk !== false) {
      emit({
        type: "status",
        phase: "archiving",
        message: "Archiving trace & regression test to Archil Disk (interleave-archive)…",
        elapsedMs: elapsed(),
      });
      try {
        const archived = await archiveRunToDisk(run, client);
        run.archiveDiskId = archived.diskId;
        run.archiveKey = archived.key;
      } catch (err) {
        console.warn("Failed to archive run to Archil Disk:", err);
      }
    }

    emit({ type: "run_complete", run });
    return run;
  } finally {
    // Delete child forks first and await completion, then delete paused base sandbox
    const [baseSb, ...forkSbs] = createdSandboxes;
    await Promise.allSettled(
      forkSbs.map(async (sb) => {
        try {
          await sb.delete();
        } catch {
          // Best-effort cleanup
        }
      })
    );
    if (baseSb) {
      try {
        await baseSb.delete();
      } catch {
        // Best-effort cleanup
      }
    }
  }
}

async function diagnoseFailure(
  scenarioId: ScenarioId,
  buggyRun: ExperimentRun
): Promise<AgentDiagnosis> {
  const scenario = getScenario(scenarioId);
  const failing = buggyRun.timelines.filter((t) => !t.invariant.passed);
  const failingNames = failing.map((t) => t.scheduleName);

  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey) {
    try {
      const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
      const model = process.env.INTERLEAVE_MODEL || "gpt-4o-mini";
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You are Race-Hunter, a concurrency debugging agent. Return JSON with keys: summary (1 sentence), rootCause (2 crisp sentences referencing the exact trace), patchSummary (1-2 sentences describing the atomic SQL fix).",
            },
            {
              role: "user",
              content: JSON.stringify({
                scenario: scenario.title,
                buggyCode: scenario.buggyCode,
                failingTimelines: failing.map((f) => ({
                  schedule: f.scheduleName,
                  releaseOrder: f.releaseOrder,
                  invariant: f.invariant,
                  trace: f.trace.map((e) => e.label),
                })),
              }),
            },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content) as {
            summary?: string;
            rootCause?: string;
            patchSummary?: string;
          };
          if (parsed.summary && parsed.rootCause && parsed.patchSummary) {
            return {
              mode: "llm",
              model,
              summary: parsed.summary,
              rootCause: parsed.rootCause,
              failingSchedules: failingNames,
              patchSummary: parsed.patchSummary,
            };
          }
        }
      }
    } catch {
      // Fall back cleanly to deterministic heuristic analyzer
    }
  }

  return {
    mode: "heuristic",
    summary: scenario.heuristicDiagnosis.summary,
    rootCause: scenario.heuristicDiagnosis.rootCause,
    failingSchedules: failingNames,
    patchSummary: scenario.heuristicDiagnosis.patchSummary,
  };
}

export async function runRaceHunterAgent(
  scenarioId: ScenarioId,
  onEvent?: (event: StreamEvent) => void
): Promise<AgentCampaignResult> {
  const emit = (e: StreamEvent) => onEvent?.(e);
  const scenario = getScenario(scenarioId);

  emit({
    type: "agent_stage",
    stage: "hunting",
    message: `Race-Hunter Agent: forking ${scenario.title} across ${scenario.defaultSchedules.length} live schedules on Archil…`,
  });

  const buggyRun = await runMultiverseExperiment(
    { scenarioId, variant: "buggy", persistToDisk: true },
    onEvent
  );

  emit({
    type: "agent_stage",
    stage: "diagnosing",
    message: `Caught ${buggyRun.summary.failed}/${buggyRun.summary.total} failing schedules. Inspecting trace & SQLite divergence…`,
  });

  const diagnosis = await diagnoseFailure(scenarioId, buggyRun);

  emit({
    type: "agent_stage",
    stage: "patching",
    message: "Applying atomic SQLite guard and replaying every failing interleaving on fresh Archil forks…",
    diagnosis,
  });

  emit({
    type: "agent_stage",
    stage: "verifying",
    message: "Replaying identical schedules against patched code…",
    diagnosis,
  });

  const fixedRun = await runMultiverseExperiment(
    {
      scenarioId,
      variant: "fixed",
      schedules: scenario.defaultSchedules,
      persistToDisk: true,
    },
    onEvent
  );

  const campaignId = `campaign-${scenarioId}-${Date.now().toString(36)}`;
  const campaign: AgentCampaignResult = {
    campaignId,
    scenarioId,
    buggyRun,
    diagnosis,
    fixedRun,
    archiveDiskId: fixedRun.archiveDiskId,
    archiveKey: fixedRun.archiveKey,
  };

  emit({
    type: "agent_stage",
    stage: "complete",
    message: `Verified fix: ${buggyRun.summary.passed}/${buggyRun.summary.total} → ${fixedRun.summary.passed}/${fixedRun.summary.total} timelines passing.`,
    diagnosis,
  });
  emit({ type: "agent_complete", campaign });
  return campaign;
}

export async function cleanupOrphanedSandboxes(): Promise<{
  deleted: string[];
  failed: string[];
}> {
  const client = createArchilClient();
  const sandboxes = await client.sandboxes.list({ namePrefix: "interleave-" });
  // Delete forks before base sandboxes
  const sorted = [...sandboxes].sort((a, b) => {
    const aBase = a.name.includes("-base-") ? 1 : 0;
    const bBase = b.name.includes("-base-") ? 1 : 0;
    return aBase - bBase;
  });

  const deleted: string[] = [];
  const failed: string[] = [];
  for (const sb of sorted) {
    try {
      await sb.delete();
      deleted.push(`${sb.name} (${sb.id})`);
    } catch {
      failed.push(`${sb.name} (${sb.id})`);
    }
  }
  return { deleted, failed };
}
