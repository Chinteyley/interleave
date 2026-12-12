"use client";

import type { ScenarioArtifact } from "@/lib/interleave/types";
import { CheckCircle2, CreditCard, Ticket, Tag, XCircle } from "lucide-react";

interface ArtifactCardProps {
  artifact: ScenarioArtifact;
  isDuplicateViolation?: boolean;
}

export function ArtifactCard({ artifact, isDuplicateViolation }: ArtifactCardProps) {
  const isAlice = artifact.actor === "alice";
  const confirmed = artifact.status === "confirmed";
  const actorColor = isAlice ? "#38BDF8" : "#F59E0B";

  const Icon =
    artifact.kind === "ticket"
      ? Ticket
      : artifact.kind === "withdrawal"
      ? CreditCard
      : Tag;

  return (
    <div
      className={`relative overflow-hidden rounded-xl border transition-all ${
        confirmed && isDuplicateViolation
          ? "border-rose-500/50 bg-[#140b10] shadow-[0_0_24px_rgba(244,63,94,0.14)]"
          : confirmed
          ? "border-white/12 bg-[#0f131b]"
          : "border-white/[0.06] bg-[#0a0c10] opacity-70"
      }`}
    >
      <div
        className="absolute inset-y-0 left-0 w-1"
        style={{ backgroundColor: confirmed ? actorColor : "rgba(148,163,184,0.35)" }}
      />

      {artifact.kind === "ticket" && (
        <>
          <div className="pointer-events-none absolute -left-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-[#0b0d12] border border-white/10" />
          <div className="pointer-events-none absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-[#0b0d12] border border-white/10" />
        </>
      )}

      <div className="pl-4 pr-3.5 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/[0.04]"
              style={{ color: confirmed ? actorColor : "#64748B" }}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: actorColor }}
                />
                <span className="truncate text-xs font-semibold tracking-tight text-white">
                  {artifact.subtitle}
                </span>
              </div>
              <p className="font-mono text-[11px] font-semibold tracking-wider text-slate-300 mt-0.5">
                {artifact.title}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${
              confirmed && isDuplicateViolation
                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                : confirmed
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "bg-slate-800/80 text-slate-400 border border-white/10"
            }`}
          >
            {confirmed ? (
              <CheckCircle2 className="h-3 w-3" />
            ) : (
              <XCircle className="h-3 w-3" />
            )}
            {artifact.valueLabel}
          </span>
        </div>

        <div className="mt-2.5 pt-2 border-t border-dashed border-white/10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {Object.entries(artifact.meta).map(([k, v]) => (
              <div key={k} className="text-[11px] font-mono">
                <span className="text-slate-500">{k}: </span>
                <span className={confirmed ? "text-slate-200" : "text-slate-400"}>{v}</span>
              </div>
            ))}
          </div>

          {confirmed && artifact.kind === "ticket" && (
            <div className="flex items-center gap-[2px] opacity-60" aria-hidden="true">
              {[3, 1, 2, 1, 3, 2, 1, 2, 3, 1, 2].map((w, idx) => (
                <span
                  key={idx}
                  className="inline-block h-3.5 bg-slate-200 rounded-[0.5px]"
                  style={{ width: `${w}px` }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
