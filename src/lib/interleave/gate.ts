import { existsSync, mkdirSync, writeFileSync } from "node:fs";

/**
 * Drop-in synchronization point for Interleave multiverse debugging.
 *
 * In normal production or unit test runs (`INTERLEAVE_ENABLED !== "1"`),
 * `gate()` is a zero-cost no-op. Inside an Interleave Archil sandbox, it
 * suspends the async task on a named filesystem gate so the controller can
 * pause the live Firecracker microVM and fork alternative execution orders.
 */
export async function gate(name: string): Promise<void> {
  if (process.env.INTERLEAVE_ENABLED !== "1") return;

  const gateDir = process.env.INTERLEAVE_GATE_DIR || "/app/gates";
  const traceFile = process.env.INTERLEAVE_TRACE_FILE || "/app/events/trace.jsonl";
  mkdirSync(gateDir, { recursive: true });

  const emit = (type: string) => {
    try {
      writeFileSync(
        traceFile,
        JSON.stringify({ ts: Date.now(), pid: process.pid, type, gate: name }) + "\n",
        { flag: "a" }
      );
    } catch {
      // Ignore trace write errors in user-provided sandboxes
    }
  };

  const gatePath = `${gateDir}/${name}`;
  emit("gate_waiting");
  while (!existsSync(gatePath)) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  emit("gate_released");
}
