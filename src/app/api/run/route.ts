import { z } from "zod";
import { runMultiverseExperiment } from "@/lib/interleave/archil-runner";
import type { ScenarioId, StreamEvent } from "@/lib/interleave/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const RunRequestSchema = z.object({
  scenarioId: z.enum(["ticket-drop", "wallet-transfer", "promo-code"]),
  variant: z.enum(["buggy", "fixed"]).default("buggy"),
  schedules: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        name: z.string().min(1).max(120),
        description: z.string().max(240).default("Custom schedule"),
        releaseOrder: z.array(z.enum(["alice-write", "bob-read", "bob-write"])).length(3),
      })
    )
    .max(5)
    .optional(),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400 });
  }

  const parsed = RunRequestSchema.safeParse(body);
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
        await runMultiverseExperiment(
          {
            scenarioId: parsed.data.scenarioId as ScenarioId,
            variant: parsed.data.variant,
            schedules: parsed.data.schedules,
            persistToDisk: true,
          },
          send
        );
      } catch (err) {
        send({
          type: "error",
          message: err instanceof Error ? err.message : "Experiment failed",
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
