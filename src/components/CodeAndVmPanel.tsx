"use client";

import { useState } from "react";
import type {
  AgentDiagnosis,
  CodeVariant,
  ExperimentRun,
  FrozenVmState,
  ScenarioMetadata,
} from "@/lib/interleave/types";
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  FileDiff,
  GitBranch,
  PauseCircle,
  Sparkles,
  Terminal,
} from "lucide-react";

interface CodeAndVmPanelProps {
  scenario: ScenarioMetadata;
  variant: CodeVariant;
  onVariantChange: (v: CodeVariant) => void;
  activeRun: ExperimentRun | null;
  liveFrozenState: FrozenVmState | null;
  liveBaseSandboxId: string | null;
  liveCheckpointId: string | null;
  livePauseMs: number | null;
  diagnosis: AgentDiagnosis | null;
  isRunning: boolean;
}

export function CodeAndVmPanel({
  scenario,
  variant,
  onVariantChange,
  activeRun,
  liveFrozenState,
  liveBaseSandboxId,
  liveCheckpointId,
  livePauseMs,
  diagnosis,
  isRunning,
}: CodeAndVmPanelProps) {
  const [tab, setTab] = useState<"source" | "diff" | "vm">("source");
  const [copiedNonce, setCopiedNonce] = useState(false);

  const code = variant === "buggy" ? scenario.buggyCode : scenario.fixedCode;
  const highlightLine =
    variant === "buggy" ? scenario.highlightLineBuggy : scenario.highlightLineFixed;

  const frozen = activeRun?.frozenState || liveFrozenState;
  const baseId = activeRun?.baseSandboxId || liveBaseSandboxId;
  const checkpointId = activeRun?.checkpointId || liveCheckpointId;
  const pauseMs = activeRun?.pauseMs ?? livePauseMs;

  const copyNonce = () => {
    if (!frozen?.inMemoryNonce || frozen.inMemoryNonce === "sealed-in-ram") return;
    navigator.clipboard.writeText(frozen.inMemoryNonce);
    setCopiedNonce(true);
    setTimeout(() => setCopiedNonce(false), 1600);
  };

  return (
    <aside className="flex flex-col rounded-2xl border border-white/[0.08] bg-[#0b0d12] overflow-hidden min-h-0">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-2.5 bg-[#0e1118]">
        <div className="flex items-center gap-1 shrink-0">
          {[
            { id: "source" as const, label: "Code", icon: Code2 },
            { id: "diff" as const, label: "Diff", icon: FileDiff },
            { id: "vm" as const, label: "VM", icon: Cpu },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-white/10 text-white"
                    : "text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center shrink-0 rounded-lg border border-white/10 bg-[#06070a] p-0.5 text-[11px] font-mono">
          <button
            disabled={isRunning}
            onClick={() => onVariantChange("buggy")}
            className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer disabled:opacity-50 ${
              variant === "buggy"
                ? "bg-rose-500/20 text-rose-300 font-semibold"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            buggy
          </button>
          <button
            disabled={isRunning}
            onClick={() => onVariantChange("fixed")}
            className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer disabled:opacity-50 ${
              variant === "fixed"
                ? "bg-emerald-500/20 text-emerald-300 font-semibold"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            fixed
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {tab === "source" && (
          <>
            <div className="rounded-xl border border-white/[0.07] bg-[#07090d] overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[11px] font-mono text-slate-400">
                <span>{scenario.id}.ts</span>
                <span
                  className={
                    variant === "buggy" ? "text-rose-400" : "text-emerald-400"
                  }
                >
                  {variant === "buggy" ? "check-then-act race" : "atomic SQL guard"}
                </span>
              </div>
              <pre className="p-2.5 overflow-x-auto text-[10.5px] leading-[1.6] font-mono">
                {code.split("\n").map((line, i) => {
                  const lineNum = i + 1;
                  const isHighlight = lineNum === highlightLine;
                  return (
                    <div
                      key={i}
                      className={`flex gap-3 px-1.5 -mx-1.5 rounded ${
                        isHighlight
                          ? "bg-indigo-500/15 border-l-2 border-indigo-400 text-white"
                          : "text-slate-300"
                      }`}
                    >
                      <span className="w-4 shrink-0 select-none text-right text-slate-600 tabular-nums">
                        {lineNum}
                      </span>
                      <span className="whitespace-pre">{line}</span>
                    </div>
                  );
                })}
              </pre>
            </div>

            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-emerald-400 mb-1.5">
                <Terminal className="h-3.5 w-3.5" />
                <span>bun test (ordinary tests)</span>
              </div>
              <div className="space-y-1 font-mono text-[11px] text-slate-300">
                {scenario.unitTestOutput.map((line, idx) => (
                  <div
                    key={idx}
                    className={
                      idx === scenario.unitTestOutput.length - 1
                        ? "text-emerald-300 font-medium pt-1 border-t border-emerald-500/15"
                        : "text-slate-300"
                    }
                  >
                    {line}
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.05] p-3">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-indigo-300">
                  <PauseCircle className="h-3.5 w-3.5" />
                  <span>MID-FLIGHT FREEZE POINT</span>
                </div>
                {frozen && (
                  <span className="font-mono text-[10px] text-indigo-300/90 tabular-nums">
                    PID {frozen.pid}
                  </span>
                )}
              </div>
              <div className="space-y-1.5 font-mono text-[11px]">
                {(frozen?.memoryVars || scenario.frozenMemoryPreview).map((v) => (
                  <div
                    key={v.key}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-slate-400 truncate">{v.key}</span>
                    <span
                      className="shrink-0 font-medium"
                      style={{
                        color:
                          v.actor === "alice"
                            ? "#38BDF8"
                            : v.actor === "bob"
                            ? "#F59E0B"
                            : "#E2E8F0",
                      }}
                    >
                      {v.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {tab === "diff" && (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.07] bg-[#07090d] overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[11px] font-mono text-slate-400">
                <span className="flex items-center gap-1.5">
                  <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                  atomic-guard.patch
                </span>
                <span className="text-emerald-400">3 lines changed</span>
              </div>
              <pre className="p-3 overflow-x-auto text-[11.5px] leading-[1.65] font-mono">
                {scenario.diffLines.map((line, i) => (
                  <div
                    key={i}
                    className={`px-2 -mx-2 rounded-sm ${
                      line.type === "del"
                        ? "bg-rose-500/15 text-rose-300"
                        : line.type === "add"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "text-slate-400"
                    }`}
                  >
                    {line.text}
                  </div>
                ))}
              </pre>
            </div>

            {diagnosis ? (
              <div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.05] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    Race-Hunter Diagnosis
                  </span>
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] text-amber-200">
                    {diagnosis.mode === "llm" ? diagnosis.model : "trace analyzer"}
                  </span>
                </div>
                <p className="text-xs font-medium text-white leading-relaxed">
                  {diagnosis.summary}
                </p>
                <p className="text-[11.5px] text-slate-300 leading-relaxed">
                  {diagnosis.rootCause}
                </p>
                <div className="pt-2 border-t border-amber-400/15 text-[11.5px] text-emerald-300 leading-relaxed">
                  <span className="font-mono font-semibold text-emerald-400">Fix: </span>
                  {diagnosis.patchSummary}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-slate-400 leading-relaxed">
                Run <span className="text-white font-medium">Race-Hunter Agent</span> to
                automatically discover failing schedules, synthesize a root-cause report,
                apply this atomic SQLite patch, and prove 3/3 schedules pass on fresh Archil
                forks.
              </div>
            )}
          </div>
        )}

        {tab === "vm" && (
          <div className="space-y-3">
            <div className="rounded-xl border border-indigo-500/25 bg-[#090c14] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-indigo-300 uppercase tracking-wider">
                  Archil Firecracker Proof
                </span>
                {activeRun?.summary.allMemoryMatched && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    RAM CLONED
                  </span>
                )}
              </div>

              <div className="space-y-2 font-mono text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Base Sandbox</span>
                  <span className="text-slate-200 truncate">
                    {baseId ? baseId.slice(0, 18) + "…" : "pending run"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Checkpoint</span>
                  <span className="text-indigo-300 truncate">
                    {checkpointId ? checkpointId.slice(-20) : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Pause Latency</span>
                  <span className="text-white tabular-nums">
                    {pauseMs !== null ? `${pauseMs.toLocaleString()} ms` : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Parallel Fork</span>
                  <span className="text-sky-300 tabular-nums">
                    {activeRun ? `${activeRun.parallelForkMs.toLocaleString()} ms` : "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Inherited PID</span>
                  <span className="text-white tabular-nums">
                    {frozen ? frozen.pid : "—"}
                  </span>
                </div>
              </div>

              <div className="pt-2.5 border-t border-white/10">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono text-[10px] text-slate-400 uppercase tracking-wider">
                    In-Memory RAM Nonce (Never on Disk Before Fork)
                  </span>
                  {frozen?.inMemoryNonce && frozen.inMemoryNonce !== "sealed-in-ram" && (
                    <button
                      onClick={copyNonce}
                      className="inline-flex items-center gap-1 text-[10px] font-mono text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      {copiedNonce ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedNonce ? "copied" : "copy"}
                    </button>
                  )}
                </div>
                <div className="rounded-lg bg-black/50 border border-white/[0.08] px-2.5 py-2 font-mono text-[11px] text-sky-300 break-all">
                  {frozen?.inMemoryNonce || "Run experiment to capture live RAM nonce"}
                </div>
                <p className="mt-2 text-[11px] text-slate-400 leading-relaxed">
                  Generated via <code className="text-slate-200">crypto.randomUUID()</code>{" "}
                  inside the running Bun process before <code className="text-slate-200">sandbox.pause()</code>.
                  Every forked Firecracker VM reports this exact same nonce and PID, proving
                  live CPU &amp; memory cloning rather than cold reboots.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
