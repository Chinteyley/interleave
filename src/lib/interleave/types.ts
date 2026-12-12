export type ScenarioId = "ticket-drop" | "wallet-transfer" | "promo-code";
export type CodeVariant = "buggy" | "fixed";
export type ActorId = "alice" | "bob";

export interface GateDefinition {
  gate: string;
  actor: ActorId;
  kind: "read" | "write";
  label: string;
  shortLabel: string;
}

export interface ScheduleDefinition {
  id: string;
  name: string;
  description: string;
  /** Ordered gate names released AFTER the frozen checkpoint */
  releaseOrder: string[];
}

export interface TraceEvent {
  seq: number;
  ts: number;
  pid: number;
  inMemoryNonce: string;
  actor?: ActorId;
  type:
    | "gate_waiting"
    | "gate_released"
    | "read"
    | "write"
    | "artifact_issued"
    | "rejected"
    | "done";
  gate?: string;
  label: string;
  detail?: Record<string, unknown>;
}

export interface ScenarioArtifact {
  id: string;
  kind: "ticket" | "withdrawal" | "voucher";
  actor: ActorId;
  title: string;
  subtitle: string;
  valueLabel: string;
  status: "confirmed" | "rejected";
  issuedAt?: string;
  meta: Record<string, string>;
}

export interface InvariantCheck {
  passed: boolean;
  rule: string;
  expected: string;
  actual: string;
  headline: string;
  subheadline: string;
}

export interface TimelineResult {
  scheduleId: string;
  scheduleName: string;
  description: string;
  releaseOrder: string[];
  forkSandboxId: string;
  forkSandboxName: string;
  forkMs: number;
  execMs: number;
  pid: number;
  inMemoryNonce: string;
  inheritedMemoryMatch: boolean;
  trace: TraceEvent[];
  dbTables: Record<string, Record<string, unknown>[]>;
  artifacts: ScenarioArtifact[];
  invariant: InvariantCheck;
}

export interface FrozenVmState {
  pid: number;
  inMemoryNonce: string;
  memoryVars: Array<{ key: string; value: string; actor?: ActorId }>;
  dbSummary: string;
  waitingGates: string[];
}

export interface AgentDiagnosis {
  mode: "heuristic" | "llm";
  model?: string;
  summary: string;
  rootCause: string;
  failingSchedules: string[];
  patchSummary: string;
}

export interface ExperimentRun {
  runId: string;
  createdAt: string;
  scenarioId: ScenarioId;
  scenarioTitle: string;
  variant: CodeVariant;
  region: string;
  baseSandboxId: string;
  baseSandboxName: string;
  checkpointId: string;
  baseCreateMs: number;
  pauseMs: number;
  parallelForkMs: number;
  totalMs: number;
  frozenState: FrozenVmState;
  timelines: TimelineResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    allMemoryMatched: boolean;
  };
  archiveDiskId?: string;
  archiveKey?: string;
  regressionTestCode: string;
}

export interface AgentCampaignResult {
  campaignId: string;
  scenarioId: ScenarioId;
  buggyRun: ExperimentRun;
  diagnosis: AgentDiagnosis;
  fixedRun: ExperimentRun;
  archiveDiskId?: string;
  archiveKey?: string;
}

export interface ArchivedRunMeta {
  runId: string;
  key: string;
  scenarioId: ScenarioId;
  scenarioTitle: string;
  variant: CodeVariant;
  createdAt: string;
  passed: number;
  failed: number;
  total: number;
  totalMs: number;
  diskId: string;
}

export type StreamEvent =
  | { type: "status"; phase: string; message: string; elapsedMs: number }
  | {
      type: "sandbox_created";
      sandboxId: string;
      sandboxName: string;
      createMs: number;
    }
  | {
      type: "sandbox_paused";
      sandboxId: string;
      checkpointId: string;
      pauseMs: number;
      frozenState: FrozenVmState;
    }
  | {
      type: "forks_ready";
      parallelForkMs: number;
      forks: Array<{
        scheduleId: string;
        scheduleName: string;
        sandboxId: string;
        sandboxName: string;
        forkMs: number;
      }>;
    }
  | {
      type: "timeline_complete";
      timeline: TimelineResult;
    }
  | {
      type: "run_complete";
      run: ExperimentRun;
    }
  | {
      type: "agent_stage";
      stage: "hunting" | "diagnosing" | "patching" | "verifying" | "complete";
      message: string;
      diagnosis?: AgentDiagnosis;
    }
  | {
      type: "agent_complete";
      campaign: AgentCampaignResult;
    }
  | {
      type: "error";
      message: string;
    };

export interface ScenarioMetadata {
  id: ScenarioId;
  title: string;
  shortTitle: string;
  tagline: string;
  resourceLabel: string;
  invariantRule: string;
  actors: Record<ActorId, { name: string; role: string; color: string }>;
  unitTestOutput: string[];
  buggyCode: string;
  fixedCode: string;
  diffLines: Array<{ type: "ctx" | "del" | "add"; text: string }>;
  highlightLineBuggy: number;
  highlightLineFixed: number;
  frozenMemoryPreview: Array<{ key: string; value: string; actor?: ActorId }>;
  frozenDbPreview: string;
  gates: GateDefinition[];
  defaultSchedules: ScheduleDefinition[];
}
