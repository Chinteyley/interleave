"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentDiagnosis,
  ArchivedRunMeta,
  CodeVariant,
  ExperimentRun,
  FrozenVmState,
  ScenarioId,
  ScenarioMetadata,
  ScheduleDefinition,
  StreamEvent,
  TimelineResult,
} from "@/lib/interleave/types";
import { CodeAndVmPanel } from "./CodeAndVmPanel";
import { MultiverseGraph } from "./MultiverseGraph";
import { InspectorPanel } from "./InspectorPanel";
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  GitFork,
  HardDrive,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

interface InterleaveWorkbenchProps {
  scenarios: ScenarioMetadata[];
  initialConfigured: boolean;
  initialRegion: string;
  initialRun?: ExperimentRun | null;
  initialArchiveDiskId?: string | null;
  initialArchivedRuns?: ArchivedRunMeta[];
}

interface LiveForkStub {
  scheduleId: string;
  scheduleName: string;
  sandboxId: string;
  sandboxName: string;
  forkMs: number;
}

export function InterleaveWorkbench({
  scenarios,
  initialConfigured,
  initialRegion,
  initialRun = null,
  initialArchiveDiskId = null,
  initialArchivedRuns = [],
}: InterleaveWorkbenchProps) {
  const [scenarioId, setScenarioId] = useState<ScenarioId>(initialRun?.scenarioId || "ticket-drop");
  const [variant, setVariant] = useState<CodeVariant>(initialRun?.variant || "buggy");

  const [activeRun, setActiveRun] = useState<ExperimentRun | null>(initialRun);
  const [beforeRun, setBeforeRun] = useState<ExperimentRun | null>(
    initialRun?.variant === "buggy" ? initialRun : null
  );
  const [afterRun, setAfterRun] = useState<ExperimentRun | null>(
    initialRun?.variant === "fixed" ? initialRun : null
  );
  const [diagnosis, setDiagnosis] = useState<AgentDiagnosis | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [runningMode, setRunningMode] = useState<"explore" | "replay" | "agent" | null>(null);
  const [livePhase, setLivePhase] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState<string | null>(null);
  const [liveBaseSandboxId, setLiveBaseSandboxId] = useState<string | null>(null);
  const [liveCheckpointId, setLiveCheckpointId] = useState<string | null>(null);
  const [liveCreateMs, setLiveCreateMs] = useState<number | null>(null);
  const [livePauseMs, setLivePauseMs] = useState<number | null>(null);
  const [liveFrozenState, setLiveFrozenState] = useState<FrozenVmState | null>(null);
  const [liveForks, setLiveForks] = useState<LiveForkStub[]>([]);
  const [liveTimelines, setLiveTimelines] = useState<TimelineResult[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(() => {
    if (!initialRun) return null;
    const firstFail = initialRun.timelines.find((t) => !t.invariant.passed);
    return (firstFail || initialRun.timelines[0])?.scheduleId || null;
  });
  const [showArchive, setShowArchive] = useState(false);
  const [archiveDiskId, setArchiveDiskId] = useState<string | null>(initialArchiveDiskId);
  const [archivedRuns, setArchivedRuns] = useState<ArchivedRunMeta[]>(initialArchivedRuns);
  const [showExportModal, setShowExportModal] = useState(false);
  const [copiedTest, setCopiedTest] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const scenario = useMemo(
    () => scenarios.find((s) => s.id === scenarioId) || scenarios[0],
    [scenarios, scenarioId]
  );

  const refreshArchive = useCallback(async (autoLoadForScenario?: ScenarioId) => {
    try {
      const res = await fetch("/api/archive", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { diskId: string | null; runs: ArchivedRunMeta[] };
      setArchiveDiskId(data.diskId);
      setArchivedRuns(data.runs || []);

      if (autoLoadForScenario && data.runs?.length) {
        const latestMatch = data.runs.find((r) => r.scenarioId === autoLoadForScenario);
        if (latestMatch) {
          const runRes = await fetch(`/api/archive?runId=${encodeURIComponent(latestMatch.runId)}`);
          if (runRes.ok) {
            const { run } = (await runRes.json()) as { run: ExperimentRun };
            setActiveRun(run);
            setVariant(run.variant);
            if (run.variant === "buggy") setBeforeRun(run);
            if (run.variant === "fixed") setAfterRun(run);
            const firstFail = run.timelines.find((t) => !t.invariant.passed);
            setSelectedScheduleId((firstFail || run.timelines[0])?.scheduleId || null);
          }
        }
      }
    } catch {
      // Non-fatal if archive isn't initialized yet
    }
  }, []);

  useEffect(() => {
    if (!initialRun) {
      refreshArchive("ticket-drop");
    }
  }, [initialRun, refreshArchive]);

  const resetLiveState = () => {
    setErrorMsg(null);
    setLivePhase("creating");
    setLiveMessage("Connecting to Archil control plane…");
    setLiveBaseSandboxId(null);
    setLiveCheckpointId(null);
    setLiveCreateMs(null);
    setLivePauseMs(null);
    setLiveFrozenState(null);
    setLiveForks([]);
    setLiveTimelines([]);
  };

  const handleStreamEvent = useCallback(
    (evt: StreamEvent, mode: "explore" | "replay" | "agent") => {
      switch (evt.type) {
        case "status":
          setLivePhase(evt.phase);
          setLiveMessage(evt.message);
          break;
        case "sandbox_created":
          setLiveBaseSandboxId(evt.sandboxId);
          setLiveCreateMs(evt.createMs);
          break;
        case "sandbox_paused":
          setLiveCheckpointId(evt.checkpointId);
          setLivePauseMs(evt.pauseMs);
          setLiveFrozenState(evt.frozenState);
          break;
        case "forks_ready":
          setLiveForks(evt.forks);
          break;
        case "timeline_complete":
          setLiveTimelines((prev) => {
            const next = [...prev.filter((t) => t.scheduleId !== evt.timeline.scheduleId), evt.timeline];
            return next;
          });
          setSelectedScheduleId((prev) => {
            if (!evt.timeline.invariant.passed) return evt.timeline.scheduleId;
            return prev || evt.timeline.scheduleId;
          });
          break;
        case "run_complete": {
          setActiveRun(evt.run);
          setVariant(evt.run.variant);
          setLiveMessage(null);
          setLivePhase(null);
          if (evt.run.variant === "buggy") {
            setBeforeRun(evt.run);
          } else {
            setAfterRun(evt.run);
          }
          const firstFail = evt.run.timelines.find((t) => !t.invariant.passed);
          setSelectedScheduleId((prev) => {
            if (firstFail) return firstFail.scheduleId;
            if (prev && evt.run.timelines.some((t) => t.scheduleId === prev)) return prev;
            return evt.run.timelines[0]?.scheduleId || null;
          });
          if (mode !== "agent") {
            refreshArchive();
          }
          break;
        }
        case "agent_stage":
          setLivePhase(evt.stage);
          setLiveMessage(evt.message);
          if (evt.diagnosis) setDiagnosis(evt.diagnosis);
          if (evt.stage === "verifying") {
            // Clear fork display before replaying patched code
            setLiveForks([]);
            setLiveTimelines([]);
            setLiveBaseSandboxId(null);
            setLivePauseMs(null);
            setLiveFrozenState(null);
            setVariant("fixed");
          }
          break;
        case "agent_complete":
          setBeforeRun(evt.campaign.buggyRun);
          setAfterRun(evt.campaign.fixedRun);
          setDiagnosis(evt.campaign.diagnosis);
          setActiveRun(evt.campaign.fixedRun);
          setVariant("fixed");
          setLiveMessage(null);
          setLivePhase(null);
          refreshArchive();
          break;
        case "error":
          setErrorMsg(evt.message);
          break;
      }
    },
    [refreshArchive]
  );

  const consumeSse = async (
    url: string,
    body: Record<string, unknown>,
    mode: "explore" | "replay" | "agent"
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setRunningMode(mode);
    setActiveRun(null);
    resetLiveState();

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => "Request failed");
        throw new Error(errText || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";

        for (const chunk of chunks) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;
          const payload = line.slice(6).trim();
          if (!payload) continue;
          const evt = JSON.parse(payload) as StreamEvent;
          handleStreamEvent(evt, mode);
        }
      }
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Failed to run experiment");
      }
    } finally {
      setIsRunning(false);
      setRunningMode(null);
    }
  };

  const handleExplore = (targetVariant: CodeVariant = variant) => {
    if (targetVariant === "buggy") {
      setAfterRun(null);
      setDiagnosis(null);
    }
    setVariant(targetVariant);
    consumeSse(
      "/api/run",
      { scenarioId, variant: targetVariant },
      targetVariant === "fixed" ? "replay" : "explore"
    );
  };

  const handleRunCustom = (customSchedule: ScheduleDefinition) => {
    consumeSse(
      "/api/run",
      { scenarioId, variant, schedules: [customSchedule] },
      "explore"
    );
  };

  const handleAgent = () => {
    setBeforeRun(null);
    setAfterRun(null);
    setDiagnosis(null);
    setVariant("buggy");
    consumeSse("/api/agent", { scenarioId }, "agent");
  };

  const handleSwitchScenario = (nextId: ScenarioId) => {
    if (isRunning) return;
    setScenarioId(nextId);
    setVariant("buggy");
    setActiveRun(null);
    setBeforeRun(null);
    setAfterRun(null);
    setDiagnosis(null);
    setSelectedScheduleId(null);
    setLiveForks([]);
    setLiveTimelines([]);
    setLiveBaseSandboxId(null);
    setLiveFrozenState(null);
    setLivePauseMs(null);
    setErrorMsg(null);
    refreshArchive(nextId);
  };

  const loadArchivedRun = async (runId: string) => {
    try {
      const res = await fetch(`/api/archive?runId=${encodeURIComponent(runId)}`);
      if (!res.ok) return;
      const { run } = (await res.json()) as { run: ExperimentRun };
      setScenarioId(run.scenarioId);
      setVariant(run.variant);
      setActiveRun(run);
      if (run.variant === "buggy") setBeforeRun(run);
      if (run.variant === "fixed") setAfterRun(run);
      const firstFail = run.timelines.find((t) => !t.invariant.passed);
      setSelectedScheduleId((firstFail || run.timelines[0])?.scheduleId || null);
      setShowArchive(false);
    } catch {
      // ignore
    }
  };

  const selectedTimeline: TimelineResult | null = useMemo(() => {
    const list = activeRun ? activeRun.timelines : liveTimelines;
    if (!list.length) return null;
    if (selectedScheduleId) {
      const found = list.find((t) => t.scheduleId === selectedScheduleId);
      if (found) return found;
    }
    return list.find((t) => !t.invariant.passed) || list[0];
  }, [activeRun, liveTimelines, selectedScheduleId]);

  const regressionCode =
    activeRun?.regressionTestCode ||
    beforeRun?.regressionTestCode ||
    "// Run a multiverse experiment to generate a replayable regression test.";

  const copyTest = () => {
    navigator.clipboard.writeText(regressionCode);
    setCopiedTest(true);
    setTimeout(() => setCopiedTest(false), 1800);
  };

  const downloadTest = () => {
    const blob = new Blob([regressionCode], { type: "text/typescript" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${scenarioId}.regression.test.ts`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const showComparisonBanner =
    beforeRun &&
    afterRun &&
    beforeRun.scenarioId === scenarioId &&
    afterRun.scenarioId === scenarioId;

  return (
    <div className="min-h-screen flex flex-col bg-[#06070a] text-[#f4f6fa]">
      {/* Top Precision Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#06070a]/90 backdrop-blur-md">
        <div className="mx-auto max-w-[1600px] px-4 h-14 flex items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/25 via-sky-500/20 to-emerald-500/20 border border-white/15 shadow-inner">
                <GitFork className="h-4 w-4 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold tracking-tight text-white">
                    Interleave
                  </span>
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        initialConfigured ? "bg-emerald-400" : "bg-rose-400"
                      }`}
                    />
                    Archil · {initialRegion}
                  </span>
                </div>
                <p className="hidden md:block text-[11px] text-slate-400 leading-none mt-0.5">
                  Find the timeline where your code breaks
                </p>
              </div>
            </div>
          </div>

          {/* Scenario Switcher */}
          <nav className="hidden lg:flex items-center rounded-xl border border-white/[0.08] bg-[#0c0e14] p-1">
            {scenarios.map((s) => {
              const active = s.id === scenarioId;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => handleSwitchScenario(s.id)}
                  className={`rounded-lg px-3 py-1 text-xs font-medium transition-all cursor-pointer disabled:opacity-50 ${
                    active
                      ? "bg-white text-[#06070a] font-semibold shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {s.shortTitle}
                </button>
              );
            })}
          </nav>

          {/* Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowArchive(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden sm:inline">Disk Archive</span>
              {archivedRuns.length > 0 && (
                <span className="rounded-md bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-slate-200 tabular-nums">
                  {archivedRuns.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowExportModal(true)}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <FileCode2 className="h-3.5 w-3.5 text-slate-400" />
              Export Test
            </button>

            <button
              type="button"
              disabled={isRunning || !initialConfigured}
              onClick={handleAgent}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-400/10 hover:bg-amber-400/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors cursor-pointer"
            >
              {isRunning && runningMode === "agent" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Bot className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">Race-Hunter Agent</span>
              <span className="md:hidden">Agent</span>
            </button>

            <button
              type="button"
              disabled={isRunning || !initialConfigured}
              onClick={() => handleExplore(variant)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-slate-200 disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-[#06070a] transition-colors cursor-pointer shadow-sm"
            >
              {isRunning && runningMode !== "agent" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              Fork &amp; Explore
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 flex flex-col gap-3.5 p-4">
        {/* Mobile scenario switcher */}
        <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-1">
          {scenarios.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={isRunning}
              onClick={() => handleSwitchScenario(s.id)}
              className={`shrink-0 rounded-lg border px-3 py-1 text-xs font-medium cursor-pointer ${
                s.id === scenarioId
                  ? "border-white bg-white text-[#06070a] font-semibold"
                  : "border-white/10 bg-[#0b0d12] text-slate-400"
              }`}
            >
              {s.shortTitle}
            </button>
          ))}
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Hero Proof & Before/After Telemetry Bar */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0b0d12] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 md:gap-5">
            {/* Ordinary tests status */}
            <div className="flex items-center gap-2">
              <span className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 font-mono text-[11px] font-semibold text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Unit tests: 2/2 green
              </span>
            </div>

            <ArrowRight className="hidden sm:block h-3.5 w-3.5 text-slate-600" />

            {/* Live Archil telemetry */}
            <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
              <div>
                <span className="text-slate-500 text-[10px] uppercase block">Pause VM</span>
                <span className="text-white font-semibold tabular-nums">
                  {activeRun
                    ? `${activeRun.pauseMs.toLocaleString()} ms`
                    : livePauseMs !== null
                    ? `${livePauseMs.toLocaleString()} ms`
                    : "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[10px] uppercase block">Parallel Forks</span>
                <span className="text-sky-300 font-semibold tabular-nums">
                  {activeRun
                    ? `${activeRun.timelines.length} VMs · ${activeRun.parallelForkMs.toLocaleString()} ms`
                    : liveForks.length > 0
                    ? `${liveForks.length} VMs live`
                    : "3 VMs ready"}
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-[10px] uppercase block">RAM Proof</span>
                <span className="text-indigo-300 font-semibold tabular-nums">
                  {activeRun
                    ? activeRun.summary.allMemoryMatched
                      ? `PID ${activeRun.frozenState.pid} · MATCH ✓`
                      : "MISMATCH"
                    : liveFrozenState
                    ? `PID ${liveFrozenState.pid}`
                    : "live memory"}
                </span>
              </div>
            </div>
          </div>

          {/* Right side: Verdict + instant Fix & Replay OR Before/After Proof */}
          <div className="flex flex-wrap items-center gap-2.5">
            {showComparisonBanner ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  <span className="text-rose-300 font-semibold">
                    Before: {beforeRun.summary.passed}/{beforeRun.summary.total}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-emerald-300 font-bold">
                    After: {afterRun.summary.passed}/{afterRun.summary.total} passed
                  </span>
                </div>
                <div className="inline-flex items-center rounded-lg border border-white/10 bg-[#06070a] p-0.5 text-[11px] font-mono">
                  <button
                    onClick={() => {
                      setActiveRun(beforeRun);
                      setVariant("buggy");
                      const f = beforeRun.timelines.find((t) => !t.invariant.passed);
                      setSelectedScheduleId((f || beforeRun.timelines[0])?.scheduleId || null);
                    }}
                    className={`rounded-md px-2 py-1 cursor-pointer ${
                      activeRun?.runId === beforeRun.runId
                        ? "bg-rose-500/25 text-rose-200 font-semibold"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    View Buggy
                  </button>
                  <button
                    onClick={() => {
                      setActiveRun(afterRun);
                      setVariant("fixed");
                      setSelectedScheduleId(afterRun.timelines[1]?.scheduleId || afterRun.timelines[0]?.scheduleId || null);
                    }}
                    className={`rounded-md px-2 py-1 cursor-pointer ${
                      activeRun?.runId === afterRun.runId
                        ? "bg-emerald-500/25 text-emerald-200 font-semibold"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    View Fixed
                  </button>
                </div>
              </div>
            ) : activeRun && activeRun.summary.failed > 0 ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 font-mono text-xs font-bold text-rose-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {activeRun.summary.failed} of {activeRun.summary.total} timelines broke
                </span>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => handleExplore("fixed")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-3.5 py-1.5 text-xs font-bold text-[#04130d] transition-colors cursor-pointer shadow-[0_0_20px_rgba(16,185,129,0.28)]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Apply Atomic Fix &amp; Replay
                </button>
              </div>
            ) : activeRun ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-mono text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {activeRun.summary.passed} of {activeRun.summary.total} timelines passed
                </span>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => handleExplore("buggy")}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-2.5 py-1.5 text-xs text-slate-300 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Re-run Buggy
                </button>
              </div>
            ) : (
              <span className="font-mono text-xs text-slate-400">
                Invariant: <span className="text-slate-200">{scenario.invariantRule}</span>
              </span>
            )}
          </div>
        </div>

        {/* 3-Panel Instrument Workspace */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[365px_1fr_385px] gap-3.5 lg:h-[calc(100vh-146px)] min-h-[580px]">
          <CodeAndVmPanel
            scenario={scenario}
            variant={variant}
            onVariantChange={setVariant}
            activeRun={activeRun}
            liveFrozenState={liveFrozenState}
            liveBaseSandboxId={liveBaseSandboxId}
            liveCheckpointId={liveCheckpointId}
            livePauseMs={livePauseMs}
            diagnosis={diagnosis}
            isRunning={isRunning}
          />

          <MultiverseGraph
            scenario={scenario}
            activeRun={activeRun}
            livePhase={livePhase}
            liveMessage={liveMessage}
            liveBaseSandboxId={liveBaseSandboxId}
            liveCreateMs={liveCreateMs}
            livePauseMs={livePauseMs}
            liveFrozenState={liveFrozenState}
            liveForks={liveForks}
            liveTimelines={liveTimelines}
            selectedScheduleId={selectedTimeline?.scheduleId || selectedScheduleId}
            onSelectSchedule={setSelectedScheduleId}
            onRunCustomSchedule={handleRunCustom}
            isRunning={isRunning}
          />

          <InspectorPanel
            scenario={scenario}
            activeRun={activeRun}
            timeline={selectedTimeline}
          />
        </div>
      </main>

      {/* Slide-over Archil Disk Archive Drawer */}
      {showArchive && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-md bg-[#0b0d12] border-l border-white/10 flex flex-col h-full">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-indigo-300" />
                  Archil Disk Archive
                </h3>
                <p className="font-mono text-[11px] text-slate-400 mt-0.5">
                  {archiveDiskId
                    ? `Disk ${archiveDiskId} (interleave-archive)`
                    : "Runs persist automatically to Archil Disk"}
                </p>
              </div>
              <button
                onClick={() => setShowArchive(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {archivedRuns.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-400">
                  No runs archived on Archil Disk yet.
                </div>
              ) : (
                archivedRuns.map((item) => (
                  <button
                    key={item.runId}
                    onClick={() => loadArchivedRun(item.runId)}
                    className={`w-full text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
                      activeRun?.runId === item.runId
                        ? "border-indigo-400/60 bg-indigo-500/10"
                        : "border-white/[0.08] bg-[#0e1118] hover:border-white/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        {item.scenarioTitle}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          item.failed > 0
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-emerald-500/20 text-emerald-300"
                        }`}
                      >
                        {item.passed}/{item.total} pass
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[10.5px] text-slate-400">
                      <span>
                        {item.variant} · {(item.totalMs / 1000).toFixed(1)}s
                      </span>
                      <span>{new Date(item.createdAt).toLocaleTimeString()}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Export Regression Test Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-white/12 bg-[#0b0d12] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-sky-400" />
                <span className="text-sm font-bold text-white">
                  {scenarioId}.regression.test.ts
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={copyTest}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] px-2.5 py-1 text-xs font-medium text-white cursor-pointer"
                >
                  {copiedTest ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedTest ? "Copied" : "Copy"}
                </button>
                <button
                  onClick={downloadTest}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-slate-200 px-2.5 py-1 text-xs font-semibold text-[#06070a] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
                <button
                  onClick={() => setShowExportModal(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <pre className="p-5 overflow-x-auto max-h-[65vh] bg-[#06080c] font-mono text-xs leading-relaxed text-slate-200">
              {regressionCode}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
