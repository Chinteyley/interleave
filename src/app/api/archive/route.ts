import { NextResponse } from "next/server";
import { getArchivedRun, listArchivedRuns } from "@/lib/interleave/archil-runner";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const runId = searchParams.get("runId");

  try {
    if (runId) {
      const run = await getArchivedRun(runId);
      if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
      return NextResponse.json({ run });
    }
    const result = await listArchivedRuns();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load archive" },
      { status: 500 }
    );
  }
}
