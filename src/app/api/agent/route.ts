import { z } from "zod";
import { runRaceHunterAgent } from "@/lib/interleave/archil-runner";
import type { ScenarioId, StreamEvent } from "@/lib/interleave/types";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const AgentRequestSchema = z.object({
  scenarioId: z.enum(["ticket-drop", "wallet-transfer", "promo-code"]),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400 });
  }

  const parsed = AgentRequestSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: parsed.error.flatten() }), { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (evt: StreamEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
      };

      try {
        await runRaceHunterAgent(parsed.data.scenarioId as ScenarioId, send);
      } catch (err) {
        send({
          type: "error",
          message: err instanceof Error ? err.message : "Race-Hunter Agent failed",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
