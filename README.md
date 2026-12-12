# Interleave

**Find the timeline where your code breaks.**

> **Demo Video (52s):** [Watch on YouTube](https://youtu.be/06kxg9y18ZM) · **Built for:** [Archil Holiday Hackathon](https://archil.com/holiday-hackathon) (`#ArchilHolidayHack`)

Interleave is a multiverse concurrency debugger and autonomous Race-Hunter agent built on [Archil](https://archil.com) for the **Archil Holiday Hackathon**.

Instead of hammering a flaky concurrency test 10,000 times and hoping two requests overlap, Interleave runs your application up to a mid-flight checkpoint, **pauses the live Archil Firecracker microVM (CPU, RAM, open SQLite handle, and suspended Promises intact)**, and **forks it in parallel** into multiple independent running timelines. Each fork releases waiting operations in a different order until an invariant breaks, diagnoses the root cause, applies the atomic fix, replays every failing schedule to prove `3/3` pass, and exports a standalone regression test.

![Interleave catching a double-booking race condition across 3 live Archil Firecracker forks](docs/images/01-buggy-caught.png)

---

## Why Archil makes this possible

Most test runners and container platforms force you to rebuild dependencies, seed a fresh database, and try to recreate timing races from scratch. Interleave relies directly on four Archil primitives:

1. **Live Firecracker Sandbox Pause (`sandbox.pause`)** — Captures a running `oven/bun:1-slim` microVM mid-operation, freezing live JavaScript heap variables (like `seat.available = true` or `balance_usd = 100`), OS PID, and SQLite state in ~1.8s.
2. **Parallel Live-Memory Forks (`sandbox.fork`)** — Clones that single paused checkpoint into 3+ independent running Firecracker microVMs in ~2.0–2.8s total. Every child VM resumes with the **exact same OS PID and in-memory `crypto.randomUUID()` nonce** (generated before pause and never written to disk before fork), mathematically proving live CPU + RAM inheritance rather than cold reboots.
3. **Isolated Per-Timeline Execution (`sandbox.exec`)** — Steps deterministic file-based synchronization gates inside each forked VM so safe and overlapping interleavings play out concurrently against isolated SQLite databases and artifact directories.
4. **Durable Archil Disk Archive (`disks.create` / `putObject` / `getObject`)** — Automatically persists every multiverse run, trace, SQLite snapshot, and exported regression test onto an Archil Disk (`interleave-archive`) so experiments survive restarts and can be inspected from the UI or CLI.

### Measured Real Archil Timings (`aws-us-east-1`)

| Stage | Measured Latency | What Happens |
| --- | ---: | --- |
| Base Firecracker VM boot (`oven/bun:1-slim`) | ~1.4 – 3.3 s | Boots isolated Linux microVM and starts live app via `sandbox.run()` |
| Mid-flight `sandbox.pause()` | ~1.8 s | Freezes CPU, RAM, PID, open SQLite connection, and suspended Promises |
| 3x parallel `sandbox.fork()` | ~2.0 – 2.8 s | Clones paused VM into 3 independent live microVMs with identical RAM nonce |
| Gate stepping + SQLite verification | ~1.7 – 2.2 s | Releases operations in distinct orders and checks invariants across all 3 forks |
| **Full end-to-end multiverse run** | **~10 – 13 s** | Including Archil Disk archival and automatic sandbox cleanup |

---

## Before & After: Proven Fixed on Replay

Once a race condition is exposed, click **Apply Atomic Fix & Replay** (or run the autonomous **Race-Hunter Agent**). Interleave applies the atomic SQLite guard and replays the exact failing schedules against fresh Archil forks:

![Interleave verifying the atomic fix across all 3 timelines](docs/images/03-fixed-proven.png)

### Built-in Scenarios

| Scenario | Resource & Invariant | Ordinary Unit Tests | What Interleave Catches |
| --- | --- | --- | --- |
| **VIP Ticket Drop** (`ticket-drop`) | 1 remaining seat (`Section A · Seat 12`), 2 buyers | `2/2 green` | **2 confirmed tickets issued for Seat 12** (`TKT-ALICE-*` + `TKT-BOB-*`) |
| **Vault Double-Spend** (`wallet-transfer`) | `$100` vault, two concurrent `$80` withdrawals | `2/2 green` | **`$160` dispensed from `$100`** while lost update leaves ledger at `$20` |
| **Holiday Promo Race** (`promo-code`) | Single-use `HOLIDAY100` voucher (`max_uses = 1`) | `2/2 green` | **`$200` granted from a `$100` single-use code** (`uses = 2/1`) |

![Interleave exposing a $160 double-spend from a $100 vault](docs/images/02-wallet-double-spend.png)

---

## Architecture

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                   Interleave Web UI / CLI / Race-Hunter Agent             │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │  disk SDK (TypeScript)
                                ▼
               ┌────────────────────────────────┐
               │   Base Archil Firecracker VM   │  oven/bun:1-slim + SQLite
               │   Alice reads state into RAM   │  PID 653 · RAM Nonce sealed
               └────────────────┬───────────────┘
                                │  sandbox.pause() (~1.8s)
                                ▼
                    [ Frozen Live Checkpoint ]
             ┌──────────────────┼──────────────────┐
             │ sandbox.fork()   │ sandbox.fork()   │ sandbox.fork()  (~2.1s parallel)
             ▼                  ▼                  ▼
      ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
      │   Fork T1   │    │   Fork T2   │    │   Fork T3   │   All 3 inherit identical
      │ A → B read  │    │ B read → A  │    │ B read → B  │   PID & in-memory nonce!
      │  ✓ VALID    │    │  ✗ BROKEN   │    │  ✗ BROKEN   │
      └──────┬──────┘    └──────┬──────┘    └──────┬──────┘
             └──────────────────┼──────────────────┘
                                ▼
               ┌────────────────────────────────┐
               │  Archil Disk: interleave-archive│  runs/*.json & tests/*.test.ts
               └────────────────────────────────┘
```

### Instrumenting Your Own Code (`gate()`)

Interleave ships a zero-dependency `gate()` helper (`src/lib/interleave/gate.ts`). In normal production or unit test runs (`INTERLEAVE_ENABLED !== "1"`), it is a no-op. Inside an Interleave Archil sandbox, it suspends the async path so the controller can freeze and fork alternative schedules:

```ts
import { gate } from "./src/lib/interleave/gate";

export async function checkoutSeat(seatId: string, buyer: string) {
  await gate(`${buyer}-read`);
  const seat = db.query("SELECT * FROM seats WHERE id = ?").get(seatId);
  const available = seat.buyer === null;

  await gate(`${buyer}-write`); // Interleave pauses & forks live RAM here
  if (!available) return { status: "sold_out" };
  ...
}
```

---

## Quickstart

### Prerequisites

- [Bun](https://bun.sh) (`>= 1.2`)
- An Archil API key from [console.archil.com/api-keys](https://console.archil.com/api-keys) in a compute-enabled AWS region (`aws-us-east-1`, `aws-us-west-2`, or `aws-eu-west-1`)

> **No LLM API key required.** Interleave and the Race-Hunter Agent work 100% out of the box with only `ARCHIL_API_KEY`. Optionally set `OPENAI_API_KEY` (and `OPENAI_BASE_URL` / `INTERLEAVE_MODEL`) to enable LLM-synthesized root-cause narratives.

### 1. Install & Configure

```bash
git clone https://github.com/Chinteyley/interleave.git
cd interleave
bun install
cp .env.example .env.local
# Add your ARCHIL_API_KEY to .env.local
```

### 2. Run the Web Multiverse Debugger

```bash
bun run dev
# Open http://localhost:3000
```

Click **Fork & Explore** to run a live 3-way Firecracker fork on Archil, click **Apply Atomic Fix & Replay** to verify the fix, or launch **Race-Hunter Agent** to automate the entire hunt → diagnose → patch → verify loop.

### 3. Run from the CLI

```bash
# Fork buggy code across 3 live Archil Firecracker VMs and export a regression test
bun run interleave run ticket-drop --export

# Replay failing schedules against the atomic SQLite fix
bun run interleave verify ticket-drop

# Run the full autonomous Race-Hunter Agent end-to-end
bun run interleave agent wallet-transfer

# Inspect archived runs persisted on your Archil Disk
bun run interleave archive

# Clean up any stray interleave-* sandboxes
bun run interleave cleanup
```

### 4. Run Unit Tests & Typecheck

```bash
bun test
bun run typecheck
```

---

## Built for the Archil Holiday Hackathon

- **Stack**: TypeScript, Next.js 16 (App Router), React 19, Tailwind CSS v4, Bun (`bun:sqlite`), Archil `disk` SDK (`^1.20.0`).
- **License**: MIT
