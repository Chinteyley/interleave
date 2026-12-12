import { NextResponse } from "next/server";
import { cleanupOrphanedSandboxes } from "@/lib/interleave/archil-runner";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const res = await cleanupOrphanedSandboxes();
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Cleanup failed" },
      { status: 500 }
    );
  }
}
