"use client";

import type { ExperimentRun, ScenarioMetadata, TimelineResult } from "@/lib/interleave/types";
import { ArtifactCard } from "./ArtifactCard";
import {
  AlertOctagon,
  CheckCircle2,
  Database,
  HardDrive,
  ListOrdered,
  ShieldCheck,
} from "lucide-react";

interface InspectorPanelProps {
  scenario: ScenarioMetadata;
  activeRun: ExperimentRun | null;
  timeline: TimelineResult | null;
}

export function InspectorPanel({
  scenario,
  activeRun,
  timeline,
}: InspectorPanelProps) {
  if (!timeline) {
    return (
      <aside className="flex flex-col rounded-2xl border border-white/[0.08] bg-[#0b0d12] overflow-hidden min-h-0">
        <div className="border-b border-white/[0.08] px-4 py-2.5 bg-[#0e1118]">
          <h2 className="text-xs font-semibold text-white">Live Proof &amp; SQLite State</h2>
          <p className="text-[11px] text-slate-400 font-mono">
            Select a forked timeline or click Fork &amp; Explore
          </p>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-indigo-300">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="space-y-1 max-w-[260px]">
            <p className="text-sm font-semibold text-white">Real Firecracker Proof</p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Every timeline runs inside its own forked Archil microVM. Click{" "}
              <span className="text-white font-medium">Fork &amp; Explore</span> to inspect
              real issued artifacts, SQLite rows, and inherited RAM nonces.
            </p>
          </div>
        </div>
      </aside>
    );
  }

  const passed = timeline.invariant.passed;
  const confirmedCount = timeline.artifacts.filter((a) => a.status === "confirmed").length;
  const isDuplicateViolation = !passed && confirmedCount > 1;
  const firstTs = timeline.trace[0]?.ts ?? 0;

  return (
    <aside className="flex flex-col rounded-2xl border border-white/[0.08] bg-[#0b0d12] overflow-hidden min-h-0">
      {/* Dramatic Verdict Header */}
      <div
        className={`border-b px-4 py-3.5 ${
          passed
            ? "border-emerald-500/25 bg-emerald-500/[0.07]"
            : "border-rose-500/35 bg-rose-500/[0.10]"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider ${
              passed ? "text-emerald-300" : "text-rose-300"
            }`}
          >
            {passed ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertOctagon className="h-3.5 w-3.5" />
            )}
            {passed ? "Invariant Held" : "Invariant Violated"}
          </span>
          <span className="font-mono text-[10.5px] text-slate-400">
            fork:…{timeline.forkSandboxId.slice(-8)}
          </span>
        </div>

        <h3 className="mt-1.5 text-base font-bold tracking-tight text-white">
          {timeline.invariant.headline}
        </h3>
        <p className="mt-0.5 text-xs text-slate-300 leading-relaxed">
          {timeline.invariant.subheadline}
        </p>

        <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg bg-black/40 border border-white/[0.08] p-2 font-mono text-[10.5px]">
          <div>
            <div className="text-slate-500 text-[9.5px] uppercase">Expected</div>
            <div className="text-slate-200 mt-0.5">{timeline.invariant.expected}</div>
          </div>
          <div>
            <div className="text-slate-500 text-[9.5px] uppercase">Observed</div>
            <div
              className={`mt-0.5 font-semibold ${
                passed ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              {timeline.invariant.actual}
            </div>
          </div>
        </div>
      </div>

      {/* Scrollable proof sections */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* Visual Artifacts */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              Issued Artifacts ({confirmedCount} Confirmed)
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              PID {timeline.pid}
            </span>
          </div>
          <div className="space-y-2.5">
            {timeline.artifacts.map((art) => (
              <ArtifactCard
                key={art.id}
                artifact={art}
                isDuplicateViolation={isDuplicateViolation}
              />
            ))}
          </div>
        </div>

        {/* Ordered Execution Trace */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
            <ListOrdered className="h-3.5 w-3.5" />
            <span>Exact Execution Sequence</span>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#07090d] divide-y divide-white/[0.05]">
            {timeline.trace
              .filter((e) => e.type !== "gate_waiting" && e.type !== "gate_released")
              .map((evt, idx) => {
                const color =
                  evt.actor === "alice"
                    ? "#38BDF8"
                    : evt.actor === "bob"
                    ? "#F59E0B"
                    : "#94A3B8";
                const deltaMs = firstTs ? Math.max(0, evt.ts - firstTs) : 0;
                return (
                  <div
                    key={`${evt.seq}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-[11.5px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] text-slate-600 w-4 tabular-nums">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span
                        className={`truncate ${
                          evt.type === "artifact_issued"
                            ? "text-white font-medium"
                            : evt.type === "rejected"
                            ? "text-slate-400"
                            : "text-slate-300"
                        }`}
                      >
                        {evt.label}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                      +{deltaMs}ms
                    </span>
                  </div>
                );
              })}
          </div>
        </div>

        {/* Live SQLite Tables */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
            <Database className="h-3.5 w-3.5" />
            <span>SQLite Snapshot (/app/state.sqlite)</span>
          </div>
          <div className="space-y-2.5">
            {Object.entries(timeline.dbTables).map(([tableName, rows]) => {
              const cols = rows.length > 0 ? Object.keys(rows[0]).slice(0, 4) : [];
              return (
                <div
                  key={tableName}
                  className="rounded-xl border border-white/[0.07] bg-[#07090d] overflow-hidden"
                >
                  <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 font-mono text-[10.5px]">
                    <span className="text-slate-200 font-semibold">{tableName}</span>
                    <span className="text-slate-500">
                      {rows.length} row{rows.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  {rows.length === 0 ? (
                    <div className="px-3 py-2 font-mono text-[11px] text-slate-500">
                      (empty)
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left font-mono text-[10.5px]">
                        <thead>
                          <tr className="border-b border-white/[0.05] text-slate-500">
                            {cols.map((c) => (
                              <th key={c} className="px-2.5 py-1 font-medium">
                                {c}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04]">
                          {rows.map((row, rIdx) => (
                            <tr key={rIdx} className="text-slate-200">
                              {cols.map((c) => (
                                <td key={c} className="px-2.5 py-1.5 truncate max-w-[120px]">
                                  {row[c] === null ? "NULL" : String(row[c])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Archil Disk Persistence Proof */}
        {activeRun?.archiveDiskId && (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="h-3.5 w-3.5 text-indigo-300 shrink-0" />
              <div className="min-w-0">
                <div className="font-mono text-[10px] text-slate-400">
                  Persisted on Archil Disk
                </div>
                <div className="font-mono text-[11px] text-slate-200 truncate">
                  {activeRun.archiveDiskId} · {activeRun.archiveKey}
                </div>
              </div>
            </div>
            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 shrink-0">
              saved
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
