import { NextResponse } from "next/server";
import { getArchilConfig } from "@/lib/interleave/archil-runner";

export const dynamic = "force-dynamic";

export async function GET() {
  const { region, configured } = getArchilConfig();
  return NextResponse.json({
    ok: true,
    configured,
    region,
    llmEnabled: Boolean(process.env.OPENAI_API_KEY),
  });
}
