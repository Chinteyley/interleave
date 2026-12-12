import { SCENARIO_LIST } from "@/lib/interleave/scenarios";
import {
  getArchilConfig,
  getArchivedRun,
  listArchivedRuns,
} from "@/lib/interleave/archil-runner";
import { InterleaveWorkbench } from "@/components/InterleaveWorkbench";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { configured, region } = getArchilConfig();

  let initialArchiveDiskId: string | null = null;
  let initialArchivedRuns: Awaited<ReturnType<typeof listArchivedRuns>>["runs"] = [];
  let initialRun = null;

  if (configured) {
    try {
      const archive = await listArchivedRuns();
      initialArchiveDiskId = archive.diskId;
      initialArchivedRuns = archive.runs;
      const latestTicket =
        archive.runs.find((r) => r.scenarioId === "ticket-drop" && r.variant === "buggy") ||
        archive.runs.find((r) => r.scenarioId === "ticket-drop") ||
        archive.runs[0];
      if (latestTicket) {
        initialRun = await getArchivedRun(latestTicket.runId);
      }
    } catch {
      // Render cleanly if archive disk is unreachable
    }
  }

  return (
    <InterleaveWorkbench
      scenarios={SCENARIO_LIST}
      initialConfigured={configured}
      initialRegion={region}
      initialRun={initialRun}
      initialArchiveDiskId={initialArchiveDiskId}
      initialArchivedRuns={initialArchivedRuns}
    />
  );
}
