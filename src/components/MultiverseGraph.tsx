"use client";

import { useState } from "react";
import type {
  ExperimentRun,
  FrozenVmState,
  ScenarioMetadata,
  ScheduleDefinition,
  TimelineResult,
} from "@/lib/interleave/types";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  GitFork,
  Loader2,
  Pause,
  Play,
  Sliders,
} from "lucide-react";

interface LiveForkStub {
  scheduleId: string;
  scheduleName: string;
  sandboxId: string;
  sandboxName: string;
  forkMs: number;
}

interface MultiverseGraphProps {
  scenario: ScenarioMetadata;
  activeRun: ExperimentRun | null;
  livePhase: string | null;
  liveMessage: string | null;
  liveBaseSandboxId: string | null;
  liveCreateMs: number | null;
  livePauseMs: number | null;
  liveFrozenState: FrozenVmState | null;
  liveForks: LiveForkStub[];
  liveTimelines: TimelineResult[];
  selectedScheduleId: string | null;
  onSelectSchedule: (id: string) => void;
  onRunCustomSchedule: (schedule: ScheduleDefinition) => void;
  isRunning: boolean;
}

const GATE_LABELS: Record<string, { actor: "alice" | "bob"; short: string }> = {
  "alice-read": { actor: "alice", short: "A read" },
  "alice-write": { actor: "alice", short: "A write" },
  "bob-read": { actor: "bob", short: "B read" },
  "bob-write": { actor: "bob", short: "B write" },
};

const VALID_CUSTOM_PERMUTATIONS: Array<{ label: string; order: string[] }> = [
  { label: "A write → B read → B write (Serial)", order: ["alice-write", "bob-read", "bob-write"] },
  { label: "B read → A write → B write (Overlap A)", order: ["bob-read", "alice-write", "bob-write"] },
  { label: "B read → B write → A write (Overlap B)", order: ["bob-read", "bob-write", "alice-write"] },
];

export function MultiverseGraph({
  scenario,
  activeRun,
  livePhase,
  liveMessage,
  liveBaseSandboxId,
  liveCreateMs,
  livePauseMs,
  liveFrozenState,
  liveForks,
  liveTimelines,
  selectedScheduleId,
  onSelectSchedule,
  onRunCustomSchedule,
  isRunning,
}: MultiverseGraphProps) {
  const [showCustom, setShowCustom] = useState(false);
  const [customIdx, setCustomIdx] = useState(1);

  const timelines: TimelineResult[] = activeRun ? activeRun.timelines : liveTimelines;
  const schedules =
    timelines.length > 0
      ? timelines.map((t) => ({
          id: t.scheduleId,
          name: t.scheduleName,
          description: t.description,
          releaseOrder: t.releaseOrder,
        }))
      : liveForks.length > 0
      ? liveForks.map((f) => {
          const match = scenario.defaultSchedules.find((s) => s.id === f.scheduleId);
          return (
            match || {
              id: f.scheduleId,
              name: f.scheduleName,
              description: "Custom execution order",
              releaseOrder: ["bob-read", "alice-write", "bob-write"],
            }
          );
        })
      : scenario.defaultSchedules;

  const baseId = activeRun?.baseSandboxId || liveBaseSandboxId;
  const createMs = activeRun?.baseCreateMs ?? liveCreateMs;
  const pauseMs = activeRun?.pauseMs ?? livePauseMs;
  const frozen = activeRun?.frozenState || liveFrozenState;
  const hasPaused = Boolean(frozen || pauseMs !== null);
  const hasForked = Boolean(activeRun || liveForks.length > 0);

  const laneCount = Math.max(schedules.length, 1);

  return (
    <section className="flex flex-col rounded-2xl border border-white/[0.08] bg-[#090b10] overflow-hidden min-h-0">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-2.5 bg-[#0e1118]">
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
            <GitFork className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-xs font-semibold tracking-tight text-white">
              Live Multiverse Execution Graph
            </h2>
            <p className="text-[11px] text-slate-400 font-mono">
              {liveMessage
                ? liveMessage
                : activeRun
                ? `1 paused microVM → ${activeRun.timelines.length} live Firecracker forks in ${activeRun.parallelForkMs.toLocaleString()}ms`
                : scenario.tagline}
            </p>
          </div>
        </div>

        {/* Actor legend + custom trigger */}
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-3 text-[11px] font-mono text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-400" />
              {scenario.actors.alice.name}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              {scenario.actors.bob.name}
            </span>
          </div>

          <button
            onClick={() => setShowCustom((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              showCustom
                ? "border-indigo-400/50 bg-indigo-500/15 text-indigo-200"
                : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]"
            }`}
          >
            <Sliders className="h-3 w-3" />
            Custom Order
          </button>
        </div>
      </div>

      {/* Main SVG + Node Graph Canvas */}
      <div className="relative flex-1 overflow-y-auto dot-grid p-3.5 lg:p-4 flex flex-col justify-start gap-3">
        {/* Top stage: Base VM -> Freeze Point -> SVG Fan-out -> Parallel Live Forks */}
        <div className="grid grid-cols-1 xl:grid-cols-[195px_52px_1fr] items-center gap-3 xl:gap-0 pt-1">
          {/* Column 1: Origin Base Sandbox + Freeze Point */}
          <div className="flex flex-col gap-3">
            {/* Base Sandbox Node */}
            <div
              className={`rounded-xl border p-3 transition-all ${
                baseId
                  ? "border-sky-400/35 bg-[#0c111a]"
                  : "border-white/10 bg-[#0d1017]/90"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                  <Cpu className="h-3 w-3" />
                  Base MicroVM
                </span>
                {createMs !== null && (
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {createMs}ms
                  </span>
                )}
              </div>
              <p className="text-xs font-semibold text-white">{scenario.resourceLabel}</p>
              <p className="mt-1 font-mono text-[10.5px] text-slate-400 truncate">
                {baseId ? `sb:${baseId.slice(0, 12)}` : "oven/bun:1-slim · SQLite"}
              </p>
              <div className="mt-2 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 border border-sky-500/30 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                  A read
                </span>
                <ArrowRight className="h-3 w-3 text-slate-600" />
                <span className="font-mono text-[10px] text-slate-400">cached in RAM</span>
              </div>
            </div>

            {/* Vertical connector */}
            <div className="flex justify-center -my-1.5">
              <div className="h-5 w-px bg-gradient-to-b from-sky-400/50 to-indigo-400/80" />
            </div>

            {/* Frozen Checkpoint Node */}
            <div
              className={`relative rounded-xl border p-3 transition-all ${
                hasPaused
                  ? "border-indigo-400/60 bg-[#111226] shadow-[0_0_30px_rgba(129,140,248,0.18)]"
                  : isRunning && livePhase === "pausing"
                  ? "border-indigo-400/50 bg-[#101222] animate-freeze-ring"
                  : "border-indigo-500/25 bg-[#0c0e18]"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 mb-1.5">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-300">
                  <Pause className="h-3 w-3 fill-indigo-300" />
                  Freeze &amp; Fork
                </span>
                {pauseMs !== null ? (
                  <span className="font-mono text-[10px] text-indigo-200 tabular-nums">
                    {pauseMs}ms
                  </span>
                ) : isRunning && (livePhase === "pausing" || livePhase === "running_to_freeze") ? (
                  <Loader2 className="h-3 w-3 animate-spin text-indigo-300" />
                ) : null}
              </div>

              <div className="space-y-1 font-mono text-[10.5px]">
                <div className="flex justify-between text-slate-300">
                  <span className="text-slate-500">PID</span>
                  <span className="text-white tabular-nums">{frozen?.pid ?? "—"}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span className="text-slate-500">RAM</span>
                  <span className="text-indigo-200 truncate max-w-[115px]">
                    {frozen?.inMemoryNonce && frozen.inMemoryNonce !== "sealed-in-ram"
                      ? frozen.inMemoryNonce.slice(0, 8) + "…"
                      : hasPaused
                      ? "sealed"
                      : "live state"}
                  </span>
                </div>
              </div>

              <div className="mt-2 pt-1.5 border-t border-indigo-400/20 font-mono text-[10px] text-indigo-300/90">
                sandbox.pause() → fork ×{laneCount}
              </div>
            </div>
          </div>

          {/* Column 2: Animated SVG Cubic-Bezier Branch Connectors (desktop) */}
          <div className="hidden xl:flex items-center justify-center h-full min-h-[320px]">
            <svg
              viewBox="0 0 56 360"
              className="w-14 h-full overflow-visible"
              preserveAspectRatio="none"
            >
              {schedules.map((sched, i) => {
                const tl = timelines.find((t) => t.scheduleId === sched.id);
                const startY = 240;
                const targetY =
                  laneCount === 1
                    ? 180
                    : 54 + (i * 252) / Math.max(laneCount - 1, 1);
                const isSelected = selectedScheduleId === sched.id;

                let stroke = "rgba(129, 140, 248, 0.35)";
                if (tl) {
                  stroke = tl.invariant.passed ? "#10B981" : "#F43F5E";
                } else if (hasForked) {
                  stroke = "#818CF8";
                }

                return (
                  <g key={sched.id}>
                    <path
                      d={`M 0 ${startY} C 28 ${startY}, 28 ${targetY}, 56 ${targetY}`}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isSelected ? 2.75 : 1.75}
                      strokeOpacity={tl ? (isSelected ? 1 : 0.65) : 0.55}
                      className={!tl && isRunning && hasForked ? "animate-dash-flow" : ""}
                    />
                    <circle
                      cx={54}
                      cy={targetY}
                      r={isSelected ? 4 : 3}
                      fill={stroke}
                    />
                  </g>
                );
              })}
              <circle cx={2} cy={235} r={4} fill="#818CF8" />
            </svg>
          </div>

          {/* Column 3: Parallel Forked Live Timelines */}
          <div className="flex flex-col gap-2.5">
            {schedules.map((sched, idx) => {
              const tl = timelines.find((t) => t.scheduleId === sched.id);
              const stub = liveForks.find((f) => f.scheduleId === sched.id);
              const isSelected = selectedScheduleId === sched.id;
              const passed = tl?.invariant.passed;

              return (
                <button
                  key={sched.id}
                  type="button"
                  onClick={() => onSelectSchedule(sched.id)}
                  className={`group w-full text-left rounded-xl border p-3 transition-all cursor-pointer ${
                    tl
                      ? passed
                        ? isSelected
                          ? "border-emerald-400/70 bg-[#0b1613] shadow-[0_0_24px_rgba(16,185,129,0.14)]"
                          : "border-emerald-500/25 bg-[#0b1111] hover:border-emerald-400/50"
                        : isSelected
                        ? "border-rose-500/80 bg-[#170b10] shadow-[0_0_28px_rgba(244,63,94,0.18)]"
                        : "border-rose-500/35 bg-[#120b0f] hover:border-rose-400/60"
                      : isSelected
                      ? "border-indigo-400/50 bg-[#0f1220]"
                      : "border-white/[0.08] bg-[#0d1017] hover:border-white/20"
                  }`}
                >
                  {/* Top row: timeline name, fork sandbox metadata, status pill */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] font-bold text-slate-500 tabular-nums">
                        T{idx + 1}
                      </span>
                      <span className="text-xs font-semibold text-white truncate">
                        {sched.name}
                      </span>
                      {(tl || stub) && (
                        <span className="hidden sm:inline-flex items-center rounded-md bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          fork:…{(tl?.forkSandboxId || stub?.sandboxId || "").slice(-8)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {tl && tl.inheritedMemoryMatch && (
                        <span className="hidden md:inline-flex items-center gap-1 rounded-md bg-indigo-500/15 border border-indigo-500/25 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                          RAM ✓
                        </span>
                      )}
                      {tl ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide ${
                            passed
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : "bg-rose-500/20 text-rose-300 border border-rose-500/50"
                          }`}
                        >
                          {passed ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          {passed ? "VALID" : "BROKEN"}
                        </span>
                      ) : isRunning && stub ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 border border-indigo-400/30 px-2 py-0.5 font-mono text-[10px] text-indigo-200">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          running
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] text-slate-500">
                          ready
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Ordered gate pills showing exact execution interleaving */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center rounded-md bg-sky-500/10 border border-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-sky-300/75">
                      A read
                    </span>
                    <span className="font-mono text-[10px] text-indigo-400 font-bold px-0.5">
                      ⏸
                    </span>
                    {sched.releaseOrder.map((gate, gIdx) => {
                      const info = GATE_LABELS[gate] || { actor: "alice", short: gate };
                      const isAlice = info.actor === "alice";
                      return (
                        <div key={`${gate}-${gIdx}`} className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium ${
                              isAlice
                                ? "bg-sky-500/15 border-sky-400/35 text-sky-200"
                                : "bg-amber-500/15 border-amber-400/35 text-amber-200"
                            }`}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: isAlice ? "#38BDF8" : "#F59E0B" }}
                            />
                            {info.short}
                          </span>
                          {gIdx < sched.releaseOrder.length - 1 && (
                            <ArrowRight className="h-3 w-3 text-slate-600" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Outcome line */}
                  <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                    {tl ? (
                      <>
                        <span
                          className={`font-semibold ${
                            passed ? "text-emerald-300" : "text-rose-300"
                          }`}
                        >
                          {tl.invariant.headline}
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-400 tabular-nums shrink-0">
                          fork {tl.forkMs}ms · exec {tl.execMs}ms
                        </span>
                      </>
                    ) : (
                      <span className="text-[11.5px] text-slate-400">
                        {sched.description}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Collapsible Custom Schedule Forker */}
        {showCustom && (
          <div className="rounded-xl border border-indigo-400/30 bg-[#0d101b] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-white">
                Fork a Single Custom Execution Order on Archil
              </div>
              <div className="flex flex-wrap gap-1.5">
                {VALID_CUSTOM_PERMUTATIONS.map((perm, idx) => (
                  <button
                    key={perm.label}
                    type="button"
                    onClick={() => setCustomIdx(idx)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                      customIdx === idx
                        ? "border-indigo-400 bg-indigo-500/20 text-white"
                        : "border-white/10 bg-black/30 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {perm.label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                const chosen = VALID_CUSTOM_PERMUTATIONS[customIdx];
                onRunCustomSchedule({
                  id: `custom-${Date.now().toString(36)}`,
                  name: `Custom · ${chosen.order.join(" → ")}`,
                  description: chosen.label,
                  releaseOrder: chosen.order,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Fork Custom Timeline
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
