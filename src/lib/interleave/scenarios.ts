import type {
  ActorId,
  CodeVariant,
  InvariantCheck,
  ScenarioArtifact,
  ScenarioId,
  ScenarioMetadata,
  ScheduleDefinition,
} from "./types";

export interface ScenarioSpec extends ScenarioMetadata {
  buildWorkerScript: (variant: CodeVariant) => string;
  evaluateOutcome: (raw: RawWorkerResult) => {
    artifacts: ScenarioArtifact[];
    dbTables: Record<string, Record<string, unknown>[]>;
    invariant: InvariantCheck;
  };
  generateRegressionTest: (failingSchedules: ScheduleDefinition[]) => string;
  heuristicDiagnosis: {
    summary: string;
    rootCause: string;
    patchSummary: string;
  };
}

export interface RawWorkerResult {
  pid: number;
  inMemoryNonce: string;
  variant: CodeVariant;
  results: Array<Record<string, unknown>>;
  tables: Record<string, Record<string, unknown>[]>;
}

const DEFAULT_SCHEDULES: Record<ScenarioId, ScheduleDefinition[]> = {
  "ticket-drop": [
    {
      id: "safe-serial",
      name: "Alice finishes first",
      description: "Alice reserves Seat 12 before Bob checks availability.",
      releaseOrder: ["alice-write", "bob-read", "bob-write"],
    },
    {
      id: "race-both-read-alice-first",
      name: "Both read · Alice writes first",
      description: "Bob reads Seat 12 while Alice still holds available=true in RAM.",
      releaseOrder: ["bob-read", "alice-write", "bob-write"],
    },
    {
      id: "race-both-read-bob-first",
      name: "Both read · Bob writes first",
      description: "Bob reads and books Seat 12 before Alice wakes up and overwrites it.",
      releaseOrder: ["bob-read", "bob-write", "alice-write"],
    },
  ],
  "wallet-transfer": [
    {
      id: "safe-serial",
      name: "Alice withdraws first",
      description: "Alice debits $80 first; Bob sees $20 remaining and is declined.",
      releaseOrder: ["alice-write", "bob-read", "bob-write"],
    },
    {
      id: "race-both-read-alice-first",
      name: "Both read $100 · Alice writes first",
      description: "Bob reads $100 before Alice's debit commits; both dispense $80.",
      releaseOrder: ["bob-read", "alice-write", "bob-write"],
    },
    {
      id: "race-both-read-bob-first",
      name: "Both read $100 · Bob writes first",
      description: "Bob debits $80 first; Alice overwrites balance from stale RAM.",
      releaseOrder: ["bob-read", "bob-write", "alice-write"],
    },
  ],
  "promo-code": [
    {
      id: "safe-serial",
      name: "Alice redeems first",
      description: "Alice consumes HOLIDAY100 (1/1); Bob sees exhausted coupon.",
      releaseOrder: ["alice-write", "bob-read", "bob-write"],
    },
    {
      id: "race-both-read-alice-first",
      name: "Both read 0/1 · Alice writes first",
      description: "Bob validates HOLIDAY100 before Alice's redemption commits.",
      releaseOrder: ["bob-read", "alice-write", "bob-write"],
    },
    {
      id: "race-both-read-bob-first",
      name: "Both read 0/1 · Bob writes first",
      description: "Bob redeems while Alice holds uses=0 in RAM; $200 granted.",
      releaseOrder: ["bob-read", "bob-write", "alice-write"],
    },
  ],
};

function buildTicketWorker(variant: CodeVariant): string {
  return `
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

mkdirSync("/app/gates", { recursive: true });
mkdirSync("/app/events", { recursive: true });
mkdirSync("/app/artifacts", { recursive: true });

// Lives ONLY in process RAM before fork — never written to disk until after fork resumes!
const inMemoryNonce = crypto.randomUUID();
const pid = process.pid;
const variant = ${JSON.stringify(variant)};
let seq = 0;

const db = new Database("/app/state.sqlite");
db.run(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS seats (
    id TEXT PRIMARY KEY,
    section TEXT NOT NULL,
    seat_number INTEGER NOT NULL,
    price_usd INTEGER NOT NULL,
    buyer TEXT
  );
  CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY,
    seat_id TEXT NOT NULL,
    buyer TEXT NOT NULL,
    price_usd INTEGER NOT NULL,
    issued_at TEXT NOT NULL
  );
  DELETE FROM seats;
  DELETE FROM tickets;
  INSERT INTO seats (id, section, seat_number, price_usd, buyer)
  VALUES ('seat-12', 'Section A', 12, 240, NULL);
\`);

function emit(evt: Record<string, unknown>) {
  seq += 1;
  const line = JSON.stringify({ seq, ts: Date.now(), pid, inMemoryNonce, ...evt });
  writeFileSync("/app/events/trace.jsonl", line + "\\n", { flag: "a" });
}

function markDone(gate: string) {
  writeFileSync(\`/app/events/done-\${gate}\`, "1");
}

async function waitGate(gate: string, actor: string, label: string) {
  emit({ type: "gate_waiting", actor, gate, label });
  const path = \`/app/gates/\${gate}\`;
  while (!existsSync(path)) {
    await Bun.sleep(15);
  }
  emit({ type: "gate_released", actor, gate, label });
}

async function checkoutSeat(buyer: "alice" | "bob") {
  await waitGate(\`\${buyer}-read\`, buyer, \`\${buyer === "alice" ? "Alice" : "Bob"} checks Seat 12\`);

  const row = db.query("SELECT id, section, seat_number, price_usd, buyer FROM seats WHERE id = 'seat-12'").get() as {
    id: string; section: string; seat_number: number; price_usd: number; buyer: string | null;
  };
  const availableInRam = row.buyer === null;
  emit({
    type: "read",
    actor: buyer,
    gate: \`\${buyer}-read\`,
    label: availableInRam
      ? \`\${buyer === "alice" ? "Alice" : "Bob"} reads available = true\`
      : \`\${buyer === "alice" ? "Alice" : "Bob"} reads buyer = \${row.buyer}\`,
    detail: { availableInRam, observedBuyer: row.buyer },
  });
  markDone(\`\${buyer}-read\`);

  await waitGate(\`\${buyer}-write\`, buyer, \`\${buyer === "alice" ? "Alice" : "Bob"} reserves Seat 12\`);

  if (variant === "buggy") {
    if (availableInRam) {
      db.query("UPDATE seats SET buyer = ? WHERE id = 'seat-12'").run(buyer);
      const code = Math.random().toString(36).slice(2, 6).toUpperCase();
      const ticketId = \`TKT-\${buyer.toUpperCase()}-\${code}\`;
      const issuedAt = new Date().toISOString();
      db.query("INSERT INTO tickets (id, seat_id, buyer, price_usd, issued_at) VALUES (?, 'seat-12', ?, 240, ?)").run(
        ticketId, buyer, issuedAt
      );
      writeFileSync(\`/app/artifacts/\${ticketId}.json\`, JSON.stringify({ ticketId, seat: "Section A · Seat 12", buyer, priceUsd: 240, issuedAt }, null, 2));
      emit({
        type: "artifact_issued",
        actor: buyer,
        gate: \`\${buyer}-write\`,
        label: \`\${buyer === "alice" ? "Alice" : "Bob"} issued \${ticketId}\`,
        detail: { ticketId, seatId: "seat-12" },
      });
      markDone(\`\${buyer}-write\`);
      return { actor: buyer, status: "confirmed", ticketId, priceUsd: 240, issuedAt };
    } else {
      emit({
        type: "rejected",
        actor: buyer,
        gate: \`\${buyer}-write\`,
        label: \`\${buyer === "alice" ? "Alice" : "Bob"} rejected (sold out)\`,
      });
      markDone(\`\${buyer}-write\`);
      return { actor: buyer, status: "rejected", reason: "Seat already sold" };
    }
  } else {
    // Atomic conditional update: the database decides ownership in one indivisible statement
    const claimed = db.query(
      "UPDATE seats SET buyer = ? WHERE id = 'seat-12' AND buyer IS NULL RETURNING id"
    ).get(buyer) as { id: string } | null;

    if (claimed) {
      const code = Math.random().toString(36).slice(2, 6).toUpperCase();
      const ticketId = \`TKT-\${buyer.toUpperCase()}-\${code}\`;
      const issuedAt = new Date().toISOString();
      db.query("INSERT INTO tickets (id, seat_id, buyer, price_usd, issued_at) VALUES (?, 'seat-12', ?, 240, ?)").run(
        ticketId, buyer, issuedAt
      );
      writeFileSync(\`/app/artifacts/\${ticketId}.json\`, JSON.stringify({ ticketId, seat: "Section A · Seat 12", buyer, priceUsd: 240, issuedAt }, null, 2));
      emit({
        type: "artifact_issued",
        actor: buyer,
        gate: \`\${buyer}-write\`,
        label: \`\${buyer === "alice" ? "Alice" : "Bob"} claimed Seat 12 (\${ticketId})\`,
        detail: { ticketId, seatId: "seat-12" },
      });
      markDone(\`\${buyer}-write\`);
      return { actor: buyer, status: "confirmed", ticketId, priceUsd: 240, issuedAt };
    } else {
      emit({
        type: "rejected",
        actor: buyer,
        gate: \`\${buyer}-write\`,
        label: \`\${buyer === "alice" ? "Alice" : "Bob"} blocked by atomic guard\`,
      });
      markDone(\`\${buyer}-write\`);
      return { actor: buyer, status: "rejected", reason: "Atomic guard: seat already claimed" };
    }
  }
}

// Advance Alice past her read so she holds availableInRam=true IN LIVE RAM at the freeze point!
writeFileSync("/app/gates/alice-read", "1");

const aliceP = checkoutSeat("alice");
const bobP = checkoutSeat("bob");

while (true) {
  if (existsSync("/app/events/done-alice-read")) {
    const trace = await Bun.file("/app/events/trace.jsonl").text();
    if (trace.includes('"gate":"alice-write"') && trace.includes('"gate":"bob-read"')) {
      writeFileSync(
        "/app/ready",
        JSON.stringify({
          pid,
          memoryVars: [
            { key: "alice.availableInRam", value: "true", actor: "alice" },
            { key: "bob.state", value: "waiting before SELECT", actor: "bob" },
            { key: "sqlite.seats[seat-12].buyer", value: "NULL (1 available)" },
            { key: "sqlite.tickets.count", value: "0" },
          ],
          dbSummary: "1 seat available · 0 tickets issued",
          waitingGates: ["alice-write", "bob-read"],
        })
      );
      break;
    }
  }
  await Bun.sleep(15);
}

const results = await Promise.all([aliceP, bobP]);
const seats = db.query("SELECT * FROM seats").all();
const tickets = db.query("SELECT * FROM tickets ORDER BY issued_at ASC").all();
emit({ type: "done", label: \`Completed (\${tickets.length} ticket\${tickets.length === 1 ? "" : "s"} issued)\` });

writeFileSync(
  "/app/result.json",
  JSON.stringify({ pid, inMemoryNonce, variant, results, tables: { seats, tickets } }, null, 2)
);
`;
}

function buildWalletWorker(variant: CodeVariant): string {
  return `
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

mkdirSync("/app/gates", { recursive: true });
mkdirSync("/app/events", { recursive: true });
mkdirSync("/app/artifacts", { recursive: true });

const inMemoryNonce = crypto.randomUUID();
const pid = process.pid;
const variant = ${JSON.stringify(variant)};
let seq = 0;

const db = new Database("/app/state.sqlite");
db.run(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    balance_usd INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS withdrawals (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    initiator TEXT NOT NULL,
    amount_usd INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  DELETE FROM accounts;
  DELETE FROM withdrawals;
  INSERT INTO accounts (id, owner, balance_usd) VALUES ('acct-main', 'Treasury Vault', 100);
\`);

function emit(evt: Record<string, unknown>) {
  seq += 1;
  const line = JSON.stringify({ seq, ts: Date.now(), pid, inMemoryNonce, ...evt });
  writeFileSync("/app/events/trace.jsonl", line + "\\n", { flag: "a" });
}

function markDone(gate: string) {
  writeFileSync(\`/app/events/done-\${gate}\`, "1");
}

async function waitGate(gate: string, actor: string, label: string) {
  emit({ type: "gate_waiting", actor, gate, label });
  const path = \`/app/gates/\${gate}\`;
  while (!existsSync(path)) {
    await Bun.sleep(15);
  }
  emit({ type: "gate_released", actor, gate, label });
}

async function withdraw(actor: "alice" | "bob", amount: number) {
  const actorName = actor === "alice" ? "Alice" : "Bob";
  await waitGate(\`\${actor}-read\`, actor, \`\${actorName} reads vault balance\`);

  const acct = db.query("SELECT id, balance_usd FROM accounts WHERE id = 'acct-main'").get() as {
    id: string; balance_usd: number;
  };
  const balanceInRam = acct.balance_usd;
  emit({
    type: "read",
    actor,
    gate: \`\${actor}-read\`,
    label: \`\${actorName} reads balance = $\${balanceInRam}\`,
    detail: { balanceInRam, requested: amount },
  });
  markDone(\`\${actor}-read\`);

  await waitGate(\`\${actor}-write\`, actor, \`\${actorName} debits $\${amount}\`);

  if (variant === "buggy") {
    if (balanceInRam >= amount) {
      const nextBalance = balanceInRam - amount;
      db.query("UPDATE accounts SET balance_usd = ? WHERE id = 'acct-main'").run(nextBalance);
      const txId = \`WDR-\${actor.toUpperCase()}-\${Math.random().toString(36).slice(2, 6).toUpperCase()}\`;
      const createdAt = new Date().toISOString();
      db.query(
        "INSERT INTO withdrawals (id, account_id, initiator, amount_usd, balance_after, created_at) VALUES (?, 'acct-main', ?, ?, ?, ?)"
      ).run(txId, actor, amount, nextBalance, createdAt);
      emit({
        type: "artifact_issued",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} withdrew $\${amount} (sets balance $\${nextBalance})\`,
        detail: { txId, amount, nextBalance },
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "confirmed", txId, amount, balanceAfter: nextBalance, createdAt };
    } else {
      emit({
        type: "rejected",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} declined (balance $\${balanceInRam} < $\${amount})\`,
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "rejected", reason: "Insufficient funds" };
    }
  } else {
    const updated = db.query(
      "UPDATE accounts SET balance_usd = balance_usd - ? WHERE id = 'acct-main' AND balance_usd >= ? RETURNING balance_usd"
    ).get(amount, amount) as { balance_usd: number } | null;

    if (updated) {
      const txId = \`WDR-\${actor.toUpperCase()}-\${Math.random().toString(36).slice(2, 6).toUpperCase()}\`;
      const createdAt = new Date().toISOString();
      db.query(
        "INSERT INTO withdrawals (id, account_id, initiator, amount_usd, balance_after, created_at) VALUES (?, 'acct-main', ?, ?, ?, ?)"
      ).run(txId, actor, amount, updated.balance_usd, createdAt);
      emit({
        type: "artifact_issued",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} withdrew $\${amount} (balance $\${updated.balance_usd})\`,
        detail: { txId, amount, nextBalance: updated.balance_usd },
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "confirmed", txId, amount, balanceAfter: updated.balance_usd, createdAt };
    } else {
      emit({
        type: "rejected",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} blocked by atomic balance guard\`,
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "rejected", reason: "Atomic guard: insufficient balance" };
    }
  }
}

writeFileSync("/app/gates/alice-read", "1");

const aliceP = withdraw("alice", 80);
const bobP = withdraw("bob", 80);

while (true) {
  if (existsSync("/app/events/done-alice-read")) {
    const trace = await Bun.file("/app/events/trace.jsonl").text();
    if (trace.includes('"gate":"alice-write"') && trace.includes('"gate":"bob-read"')) {
      writeFileSync(
        "/app/ready",
        JSON.stringify({
          pid,
          memoryVars: [
            { key: "alice.balanceInRam", value: "$100 (sufficient for $80)", actor: "alice" },
            { key: "bob.state", value: "waiting before SELECT ($80 req)", actor: "bob" },
            { key: "sqlite.accounts.balance_usd", value: "$100" },
            { key: "sqlite.withdrawals.sum", value: "$0" },
          ],
          dbSummary: "$100.00 balance · 0 withdrawals",
          waitingGates: ["alice-write", "bob-read"],
        })
      );
      break;
    }
  }
  await Bun.sleep(15);
}

const results = await Promise.all([aliceP, bobP]);
const accounts = db.query("SELECT * FROM accounts").all();
const withdrawals = db.query("SELECT * FROM withdrawals ORDER BY created_at ASC").all() as Array<{ amount_usd: number }>;
const totalDispensed = withdrawals.reduce((sum, w) => sum + w.amount_usd, 0);
emit({ type: "done", label: \`Completed ($\${totalDispensed} dispensed)\` });

writeFileSync(
  "/app/result.json",
  JSON.stringify({ pid, inMemoryNonce, variant, results, tables: { accounts, withdrawals } }, null, 2)
);
`;
}

function buildPromoWorker(variant: CodeVariant): string {
  return `
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

mkdirSync("/app/gates", { recursive: true });
mkdirSync("/app/events", { recursive: true });
mkdirSync("/app/artifacts", { recursive: true });

const inMemoryNonce = crypto.randomUUID();
const pid = process.pid;
const variant = ${JSON.stringify(variant)};
let seq = 0;

const db = new Database("/app/state.sqlite");
db.run(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY,
    credit_usd INTEGER NOT NULL,
    uses INTEGER NOT NULL,
    max_uses INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS redemptions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    user_id TEXT NOT NULL,
    credit_usd INTEGER NOT NULL,
    redeemed_at TEXT NOT NULL
  );
  DELETE FROM coupons;
  DELETE FROM redemptions;
  INSERT INTO coupons (code, credit_usd, uses, max_uses) VALUES ('HOLIDAY100', 100, 0, 1);
\`);

function emit(evt: Record<string, unknown>) {
  seq += 1;
  const line = JSON.stringify({ seq, ts: Date.now(), pid, inMemoryNonce, ...evt });
  writeFileSync("/app/events/trace.jsonl", line + "\\n", { flag: "a" });
}

function markDone(gate: string) {
  writeFileSync(\`/app/events/done-\${gate}\`, "1");
}

async function waitGate(gate: string, actor: string, label: string) {
  emit({ type: "gate_waiting", actor, gate, label });
  const path = \`/app/gates/\${gate}\`;
  while (!existsSync(path)) {
    await Bun.sleep(15);
  }
  emit({ type: "gate_released", actor, gate, label });
}

async function redeemCoupon(actor: "alice" | "bob") {
  const actorName = actor === "alice" ? "Alice" : "Bob";
  await waitGate(\`\${actor}-read\`, actor, \`\${actorName} checks HOLIDAY100\`);

  const coupon = db.query("SELECT code, credit_usd, uses, max_uses FROM coupons WHERE code = 'HOLIDAY100'").get() as {
    code: string; credit_usd: number; uses: number; max_uses: number;
  };
  const usesInRam = coupon.uses;
  const eligibleInRam = usesInRam < coupon.max_uses;
  emit({
    type: "read",
    actor,
    gate: \`\${actor}-read\`,
    label: \`\${actorName} reads uses = \${usesInRam}/\${coupon.max_uses}\`,
    detail: { usesInRam, maxUses: coupon.max_uses, eligibleInRam },
  });
  markDone(\`\${actor}-read\`);

  await waitGate(\`\${actor}-write\`, actor, \`\${actorName} redeems HOLIDAY100\`);

  if (variant === "buggy") {
    if (eligibleInRam) {
      db.query("UPDATE coupons SET uses = uses + 1 WHERE code = 'HOLIDAY100'").run();
      const rdId = \`CRD-\${actor.toUpperCase()}-\${Math.random().toString(36).slice(2, 6).toUpperCase()}\`;
      const redeemedAt = new Date().toISOString();
      db.query(
        "INSERT INTO redemptions (id, code, user_id, credit_usd, redeemed_at) VALUES (?, 'HOLIDAY100', ?, 100, ?)"
      ).run(rdId, actor, redeemedAt);
      emit({
        type: "artifact_issued",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} credited $100 (\${rdId})\`,
        detail: { rdId, creditUsd: 100 },
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "confirmed", rdId, creditUsd: 100, redeemedAt };
    } else {
      emit({
        type: "rejected",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} rejected (already used)\`,
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "rejected", reason: "Coupon limit reached" };
    }
  } else {
    const claimed = db.query(
      "UPDATE coupons SET uses = uses + 1 WHERE code = 'HOLIDAY100' AND uses < max_uses RETURNING uses"
    ).get() as { uses: number } | null;

    if (claimed) {
      const rdId = \`CRD-\${actor.toUpperCase()}-\${Math.random().toString(36).slice(2, 6).toUpperCase()}\`;
      const redeemedAt = new Date().toISOString();
      db.query(
        "INSERT INTO redemptions (id, code, user_id, credit_usd, redeemed_at) VALUES (?, 'HOLIDAY100', ?, 100, ?)"
      ).run(rdId, actor, redeemedAt);
      emit({
        type: "artifact_issued",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} claimed HOLIDAY100 (\${rdId})\`,
        detail: { rdId, creditUsd: 100 },
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "confirmed", rdId, creditUsd: 100, redeemedAt };
    } else {
      emit({
        type: "rejected",
        actor,
        gate: \`\${actor}-write\`,
        label: \`\${actorName} blocked by atomic use guard\`,
      });
      markDone(\`\${actor}-write\`);
      return { actor, status: "rejected", reason: "Atomic guard: coupon exhausted" };
    }
  }
}

writeFileSync("/app/gates/alice-read", "1");

const aliceP = redeemCoupon("alice");
const bobP = redeemCoupon("bob");

while (true) {
  if (existsSync("/app/events/done-alice-read")) {
    const trace = await Bun.file("/app/events/trace.jsonl").text();
    if (trace.includes('"gate":"alice-write"') && trace.includes('"gate":"bob-read"')) {
      writeFileSync(
        "/app/ready",
        JSON.stringify({
          pid,
          memoryVars: [
            { key: "alice.usesInRam", value: "0 / 1 (eligible = true)", actor: "alice" },
            { key: "bob.state", value: "waiting before SELECT", actor: "bob" },
            { key: "sqlite.coupons[HOLIDAY100].uses", value: "0 / 1" },
            { key: "sqlite.redemptions.sum", value: "$0" },
          ],
          dbSummary: "HOLIDAY100 (0/1 uses) · $0 credited",
          waitingGates: ["alice-write", "bob-read"],
        })
      );
      break;
    }
  }
  await Bun.sleep(15);
}

const results = await Promise.all([aliceP, bobP]);
const coupons = db.query("SELECT * FROM coupons").all();
const redemptions = db.query("SELECT * FROM redemptions ORDER BY redeemed_at ASC").all();
emit({ type: "done", label: \`Completed (\${redemptions.length} redemption\${redemptions.length === 1 ? "" : "s"})\` });

writeFileSync(
  "/app/result.json",
  JSON.stringify({ pid, inMemoryNonce, variant, results, tables: { coupons, redemptions } }, null, 2)
);
`;
}

export const SCENARIOS: Record<ScenarioId, ScenarioSpec> = {
  "ticket-drop": {
    id: "ticket-drop",
    title: "VIP Ticket Drop",
    shortTitle: "Ticket Drop",
    tagline: "1 remaining concert seat. 2 simultaneous buyers.",
    resourceLabel: "Section A · Seat 12 · $240",
    invariantRule: "Issued tickets for seat-12 ≤ 1",
    actors: {
      alice: { name: "Alice", role: "Buyer A", color: "#38BDF8" },
      bob: { name: "Bob", role: "Buyer B", color: "#F59E0B" },
    },
    unitTestOutput: [
      "✓ reserves available seat and issues ticket (11ms)",
      "✓ rejects second buyer after seat is sold (4ms)",
      "2 pass · 0 fail — all unit tests green",
    ],
    buggyCode: `async function checkout(seatId: string, buyer: string) {
  await gate(\`\${buyer}-read\`);
  const seat = db
    .query("SELECT * FROM seats WHERE id = ?")
    .get(seatId);
  const available = seat.buyer === null; // RAM

  await gate(\`\${buyer}-write\`); // FREEZE & FORK
  if (!available) return { status: "sold_out" };

  db.query("UPDATE seats SET buyer = ? WHERE id = ?")
    .run(buyer, seatId);
  return issueTicket(seatId, buyer);
}`,
    fixedCode: `async function checkout(seatId: string, buyer: string) {
  await gate(\`\${buyer}-read\`);
  await gate(\`\${buyer}-write\`); // FREEZE & FORK

  // Atomic guard: DB decides ownership in 1 op
  const claimed = db.query(\`
    UPDATE seats SET buyer = ?
    WHERE id = ? AND buyer IS NULL
    RETURNING id
  \`).get(buyer, seatId);

  if (!claimed) return { status: "sold_out" };
  return issueTicket(seatId, buyer);
}`,
    diffLines: [
      { type: "ctx", text: "  await gate(`${buyer}-write`);" },
      { type: "del", text: "- if (!available) return { status: \"sold_out\" };" },
      { type: "del", text: "- db.query(\"UPDATE seats SET buyer = ? WHERE id = ?\").run(buyer, seatId);" },
      { type: "add", text: "+ const claimed = db.query(" },
      { type: "add", text: "+   \"UPDATE seats SET buyer = ? WHERE id = ? AND buyer IS NULL RETURNING id\"" },
      { type: "add", text: "+ ).get(buyer, seatId);" },
      { type: "add", text: "+ if (!claimed) return { status: \"sold_out\" };" },
    ],
    highlightLineBuggy: 8,
    highlightLineFixed: 3,
    frozenMemoryPreview: [
      { key: "alice.availableInRam", value: "true", actor: "alice" },
      { key: "bob.state", value: "waiting before SELECT", actor: "bob" },
      { key: "sqlite.seats[seat-12].buyer", value: "NULL (1 available)" },
      { key: "sqlite.tickets.count", value: "0" },
    ],
    frozenDbPreview: "1 seat available · 0 tickets issued",
    gates: [
      { gate: "alice-read", actor: "alice", kind: "read", label: "Alice checks availability", shortLabel: "A read" },
      { gate: "alice-write", actor: "alice", kind: "write", label: "Alice reserves seat", shortLabel: "A write" },
      { gate: "bob-read", actor: "bob", kind: "read", label: "Bob checks availability", shortLabel: "B read" },
      { gate: "bob-write", actor: "bob", kind: "write", label: "Bob reserves seat", shortLabel: "B write" },
    ],
    defaultSchedules: DEFAULT_SCHEDULES["ticket-drop"],
    buildWorkerScript: buildTicketWorker,
    evaluateOutcome: (raw) => {
      const tickets = (raw.tables.tickets || []) as Array<Record<string, unknown>>;
      const results = raw.results || [];
      const artifacts: ScenarioArtifact[] = results.map((r, idx) => {
        const actor = (r.actor === "bob" ? "bob" : "alice") as ActorId;
        const confirmed = r.status === "confirmed";
        return {
          id: String(r.ticketId || `REJ-${actor.toUpperCase()}-${idx}`),
          kind: "ticket",
          actor,
          title: "SECTION A · SEAT 12",
          subtitle: actor === "alice" ? "Alice Chen" : "Bob Rivera",
          valueLabel: confirmed ? "$240 PAID" : "SOLD OUT",
          status: confirmed ? "confirmed" : "rejected",
          issuedAt: r.issuedAt ? String(r.issuedAt) : undefined,
          meta: (confirmed
            ? { Ticket: String(r.ticketId), Gate: "VIP North", Seat: "A-12" }
            : { Reason: String(r.reason || "Seat unavailable") }) as Record<string, string>,
        };
      });

      const passed = tickets.length <= 1;
      return {
        artifacts,
        dbTables: raw.tables,
        invariant: {
          passed,
          rule: "COUNT(tickets WHERE seat_id = 'seat-12') ≤ 1",
          expected: "≤ 1 confirmed ticket",
          actual: `${tickets.length} confirmed ticket${tickets.length === 1 ? "" : "s"}`,
          headline: passed ? "1 Seat · 1 Confirmed Buyer" : `1 Seat · ${tickets.length} Confirmed Buyers`,
          subheadline: passed
            ? "Seat ownership remained exclusive across all operations."
            : "Both Alice and Bob hold valid confirmed tickets for Section A · Seat 12.",
        },
      };
    },
    generateRegressionTest: (failingSchedules) => `// Generated by Interleave (powered by Archil live Firecracker sandbox forks)
// Reproduces the exact failing concurrency schedule discovered in the multiverse run.
import { describe, expect, test } from "bun:test";
import { runMultiverseExperiment } from "./src/lib/interleave/archil-runner";

describe("regression: ticket-drop TOCTOU oversell", () => {
  test("never issues more than 1 ticket for Section A Seat 12", async () => {
    const run = await runMultiverseExperiment({
      scenarioId: "ticket-drop",
      variant: "fixed",
      schedules: ${JSON.stringify(failingSchedules, null, 6)},
    });

    for (const timeline of run.timelines) {
      expect(timeline.inheritedMemoryMatch).toBe(true);
      expect(timeline.invariant.passed).toBe(true);
      expect((timeline.dbTables.tickets || []).length).toBeLessThanOrEqual(1);
    }
  }, 60_000);
});
`,
    heuristicDiagnosis: {
      summary: "Time-of-check to time-of-use (TOCTOU) race between reading seat availability and updating ownership.",
      rootCause:
        "Alice caches `seat.buyer === null` in process RAM before pausing at `alice-write`. In the failing forks, Bob executes `SELECT` before Alice's `UPDATE` runs, so both coroutines hold `available = true` in RAM and both insert confirmed tickets for `seat-12`.",
      patchSummary:
        "Replace the separate check-then-update with a single atomic `UPDATE seats SET buyer = ? WHERE id = ? AND buyer IS NULL RETURNING id` statement so SQLite enforces mutual exclusion at write time.",
    },
  },

  "wallet-transfer": {
    id: "wallet-transfer",
    title: "Vault Double-Spend",
    shortTitle: "Wallet Spend",
    tagline: "$100 balance. Two simultaneous $80 withdrawals.",
    resourceLabel: "Treasury Vault · $100.00",
    invariantRule: "Total dispensed ≤ $100 and balance ≥ $0",
    actors: {
      alice: { name: "Alice", role: "Card $80", color: "#38BDF8" },
      bob: { name: "Bob", role: "Wire $80", color: "#F59E0B" },
    },
    unitTestOutput: [
      "✓ debits $80 from $100 account leaving $20 (8ms)",
      "✓ declines second $80 debit when balance is $20 (3ms)",
      "2 pass · 0 fail — all unit tests green",
    ],
    buggyCode: `export async function withdraw(accountId: string, actor: string, amount: number) {
  await gate(\`\${actor}-read\`);
  const { balance_usd } = db.query("SELECT balance_usd FROM accounts WHERE id = ?").get(accountId);

  await gate(\`\${actor}-write\`); // ← FREEZE & FORK HERE
  if (balance_usd < amount) return { status: "declined" };

  const next = balance_usd - amount; // ← stale RAM math!
  db.query("UPDATE accounts SET balance_usd = ? WHERE id = ?").run(next, accountId);
  return dispenseFunds(accountId, actor, amount, next);
}`,
    fixedCode: `export async function withdraw(accountId: string, actor: string, amount: number) {
  await gate(\`\${actor}-read\`);
  // Atomic guarded debit: check + subtract happen inside one SQL statement
  await gate(\`\${actor}-write\`);
  const updated = db.query(
    "UPDATE accounts SET balance_usd = balance_usd - ? WHERE id = ? AND balance_usd >= ? RETURNING balance_usd"
  ).get(amount, accountId, amount);

  if (!updated) return { status: "declined" };
  return dispenseFunds(accountId, actor, amount, updated.balance_usd);
}`,
    diffLines: [
      { type: "ctx", text: "  await gate(`${actor}-write`);" },
      { type: "del", text: "- if (balance_usd < amount) return { status: \"declined\" };" },
      { type: "del", text: "- db.query(\"UPDATE accounts SET balance_usd = ? WHERE id = ?\").run(balance_usd - amount, accountId);" },
      { type: "add", text: "+ const updated = db.query(" },
      { type: "add", text: "+   \"UPDATE accounts SET balance_usd = balance_usd - ? WHERE id = ? AND balance_usd >= ? RETURNING balance_usd\"" },
      { type: "add", text: "+ ).get(amount, accountId, amount);" },
      { type: "add", text: "+ if (!updated) return { status: \"declined\" };" },
    ],
    highlightLineBuggy: 5,
    highlightLineFixed: 5,
    frozenMemoryPreview: [
      { key: "alice.balanceInRam", value: "$100 (sufficient for $80)", actor: "alice" },
      { key: "bob.state", value: "waiting before SELECT ($80 req)", actor: "bob" },
      { key: "sqlite.accounts.balance_usd", value: "$100" },
      { key: "sqlite.withdrawals.sum", value: "$0" },
    ],
    frozenDbPreview: "$100.00 balance · 0 withdrawals",
    gates: [
      { gate: "alice-read", actor: "alice", kind: "read", label: "Alice reads balance", shortLabel: "A read" },
      { gate: "alice-write", actor: "alice", kind: "write", label: "Alice debits $80", shortLabel: "A write" },
      { gate: "bob-read", actor: "bob", kind: "read", label: "Bob reads balance", shortLabel: "B read" },
      { gate: "bob-write", actor: "bob", kind: "write", label: "Bob debits $80", shortLabel: "B write" },
    ],
    defaultSchedules: DEFAULT_SCHEDULES["wallet-transfer"],
    buildWorkerScript: buildWalletWorker,
    evaluateOutcome: (raw) => {
      const withdrawals = (raw.tables.withdrawals || []) as Array<Record<string, unknown>>;
      const accounts = (raw.tables.accounts || []) as Array<Record<string, unknown>>;
      const finalBalance = Number(accounts[0]?.balance_usd ?? 0);
      const totalDispensed = withdrawals.reduce((s, w) => s + Number(w.amount_usd || 0), 0);

      const artifacts: ScenarioArtifact[] = (raw.results || []).map((r, idx) => {
        const actor = (r.actor === "bob" ? "bob" : "alice") as ActorId;
        const confirmed = r.status === "confirmed";
        return {
          id: String(r.txId || `DEC-${actor.toUpperCase()}-${idx}`),
          kind: "withdrawal",
          actor,
          title: confirmed ? "WITHDRAWAL APPROVED" : "WITHDRAWAL DECLINED",
          subtitle: actor === "alice" ? "Alice · Card Auth" : "Bob · Instant Wire",
          valueLabel: confirmed ? "$80.00 SENT" : "DECLINED",
          status: confirmed ? "confirmed" : "rejected",
          issuedAt: r.createdAt ? String(r.createdAt) : undefined,
          meta: (confirmed
            ? { Receipt: String(r.txId), BalanceAfter: `$${r.balanceAfter}` }
            : { Reason: String(r.reason || "Insufficient funds") }) as Record<string, string>,
        };
      });

      const passed = totalDispensed <= 100 && finalBalance === 100 - totalDispensed;
      return {
        artifacts,
        dbTables: raw.tables,
        invariant: {
          passed,
          rule: "SUM(withdrawals) ≤ $100 AND balance = $100 - SUM(withdrawals)",
          expected: "≤ $100 dispensed · exact ledger balance",
          actual: `$${totalDispensed} dispensed · ledger reads $${finalBalance}`,
          headline: passed ? "$80 Dispensed · $20 Left" : `$${totalDispensed} Dispensed From $100 Vault`,
          subheadline: passed
            ? "Second withdrawal was cleanly blocked; ledger matches cash dispensed."
            : `Both $80 debits succeeded AND the lost update still reports $${finalBalance} remaining.`,
        },
      };
    },
    generateRegressionTest: (failingSchedules) => `// Generated by Interleave (powered by Archil live Firecracker sandbox forks)
import { describe, expect, test } from "bun:test";
import { runMultiverseExperiment } from "./src/lib/interleave/archil-runner";

describe("regression: wallet-transfer lost update double-spend", () => {
  test("never dispenses more than $100 from the vault", async () => {
    const run = await runMultiverseExperiment({
      scenarioId: "wallet-transfer",
      variant: "fixed",
      schedules: ${JSON.stringify(failingSchedules, null, 6)},
    });

    for (const timeline of run.timelines) {
      expect(timeline.inheritedMemoryMatch).toBe(true);
      expect(timeline.invariant.passed).toBe(true);
    }
  }, 60_000);
});
`,
    heuristicDiagnosis: {
      summary: "Classic lost-update race: both withdrawals compute `balance - 80` from the same stale `$100` balance cached in RAM.",
      rootCause:
        "Both Alice and Bob read `balance_usd = 100` before either writes. Each computes `100 - 80 = 20` in JS memory, approves `$80`, and writes `20` back — dispensing `$160` while hiding the overdraft in the ledger.",
      patchSummary:
        "Move the guard and arithmetic into SQLite with `UPDATE accounts SET balance_usd = balance_usd - ? WHERE id = ? AND balance_usd >= ? RETURNING balance_usd`.",
    },
  },

  "promo-code": {
    id: "promo-code",
    title: "Holiday Promo Race",
    shortTitle: "Holiday Promo",
    tagline: "1 single-use HOLIDAY100 voucher. 2 parallel checkouts.",
    resourceLabel: "Code: HOLIDAY100 · $100 · max 1 use",
    invariantRule: "Total redemptions for HOLIDAY100 ≤ 1 ($100 max)",
    actors: {
      alice: { name: "Alice", role: "Session A", color: "#38BDF8" },
      bob: { name: "Bob", role: "Session B", color: "#F59E0B" },
    },
    unitTestOutput: [
      "✓ grants $100 credit on first HOLIDAY100 redemption (6ms)",
      "✓ blocks second redemption once uses == max_uses (3ms)",
      "2 pass · 0 fail — all unit tests green",
    ],
    buggyCode: `export async function redeemCoupon(code: string, userId: string) {
  await gate(\`\${userId}-read\`);
  const coupon = db.query("SELECT * FROM coupons WHERE code = ?").get(code);
  const eligible = coupon.uses < coupon.max_uses; // ← cached in RAM!

  await gate(\`\${userId}-write\`); // ← FREEZE & FORK HERE
  if (!eligible) return { status: "exhausted" };

  db.query("UPDATE coupons SET uses = uses + 1 WHERE code = ?").run(code);
  return grantCredit(userId, code, coupon.credit_usd);
}`,
    fixedCode: `export async function redeemCoupon(code: string, userId: string) {
  await gate(\`\${userId}-read\`);
  // Atomic increment guarded by max_uses check in the WHERE clause
  await gate(\`\${userId}-write\`);
  const claimed = db.query(
    "UPDATE coupons SET uses = uses + 1 WHERE code = ? AND uses < max_uses RETURNING uses"
  ).get(code);

  if (!claimed) return { status: "exhausted" };
  return grantCredit(userId, code, 100);
}`,
    diffLines: [
      { type: "ctx", text: "  await gate(`${userId}-write`);" },
      { type: "del", text: "- if (!eligible) return { status: \"exhausted\" };" },
      { type: "del", text: "- db.query(\"UPDATE coupons SET uses = uses + 1 WHERE code = ?\").run(code);" },
      { type: "add", text: "+ const claimed = db.query(" },
      { type: "add", text: "+   \"UPDATE coupons SET uses = uses + 1 WHERE code = ? AND uses < max_uses RETURNING uses\"" },
      { type: "add", text: "+ ).get(code);" },
      { type: "add", text: "+ if (!claimed) return { status: \"exhausted\" };" },
    ],
    highlightLineBuggy: 6,
    highlightLineFixed: 5,
    frozenMemoryPreview: [
      { key: "alice.usesInRam", value: "0 / 1 (eligible = true)", actor: "alice" },
      { key: "bob.state", value: "waiting before SELECT", actor: "bob" },
      { key: "sqlite.coupons[HOLIDAY100].uses", value: "0 / 1" },
      { key: "sqlite.redemptions.sum", value: "$0" },
    ],
    frozenDbPreview: "HOLIDAY100 (0/1 uses) · $0 credited",
    gates: [
      { gate: "alice-read", actor: "alice", kind: "read", label: "Alice checks HOLIDAY100", shortLabel: "A read" },
      { gate: "alice-write", actor: "alice", kind: "write", label: "Alice redeems coupon", shortLabel: "A write" },
      { gate: "bob-read", actor: "bob", kind: "read", label: "Bob checks HOLIDAY100", shortLabel: "B read" },
      { gate: "bob-write", actor: "bob", kind: "write", label: "Bob redeems coupon", shortLabel: "B write" },
    ],
    defaultSchedules: DEFAULT_SCHEDULES["promo-code"],
    buildWorkerScript: buildPromoWorker,
    evaluateOutcome: (raw) => {
      const redemptions = (raw.tables.redemptions || []) as Array<Record<string, unknown>>;
      const totalCredited = redemptions.reduce((s, r) => s + Number(r.credit_usd || 0), 0);

      const artifacts: ScenarioArtifact[] = (raw.results || []).map((r, idx) => {
        const actor = (r.actor === "bob" ? "bob" : "alice") as ActorId;
        const confirmed = r.status === "confirmed";
        return {
          id: String(r.rdId || `EXH-${actor.toUpperCase()}-${idx}`),
          kind: "voucher",
          actor,
          title: "HOLIDAY100 VOUCHER",
          subtitle: actor === "alice" ? "Alice's Account" : "Bob's Account",
          valueLabel: confirmed ? "+$100 CREDIT" : "EXHAUSTED",
          status: confirmed ? "confirmed" : "rejected",
          issuedAt: r.redeemedAt ? String(r.redeemedAt) : undefined,
          meta: (confirmed
            ? { Grant: String(r.rdId), Code: "HOLIDAY100" }
            : { Reason: String(r.reason || "Coupon limit reached") }) as Record<string, string>,
        };
      });

      const passed = redemptions.length <= 1 && totalCredited <= 100;
      return {
        artifacts,
        dbTables: raw.tables,
        invariant: {
          passed,
          rule: "COUNT(redemptions WHERE code = 'HOLIDAY100') ≤ 1",
          expected: "≤ 1 redemption ($100 max)",
          actual: `${redemptions.length} redemptions ($${totalCredited} granted)`,
          headline: passed ? "1 Redemption · $100 Granted" : `2 Redemptions · $${totalCredited} Granted`,
          subheadline: passed
            ? "Single-use limit enforced cleanly under concurrent checkouts."
            : "Single-use HOLIDAY100 code was redeemed twice in parallel.",
        },
      };
    },
    generateRegressionTest: (failingSchedules) => `// Generated by Interleave (powered by Archil live Firecracker sandbox forks)
import { describe, expect, test } from "bun:test";
import { runMultiverseExperiment } from "./src/lib/interleave/archil-runner";

describe("regression: HOLIDAY100 coupon redemption race", () => {
  test("never allows a single-use coupon to be redeemed more than once", async () => {
    const run = await runMultiverseExperiment({
      scenarioId: "promo-code",
      variant: "fixed",
      schedules: ${JSON.stringify(failingSchedules, null, 6)},
    });

    for (const timeline of run.timelines) {
      expect(timeline.inheritedMemoryMatch).toBe(true);
      expect(timeline.invariant.passed).toBe(true);
    }
  }, 60_000);
});
`,
    heuristicDiagnosis: {
      summary: "Non-atomic promo code limit check allows parallel checkout sessions to redeem a single-use code multiple times.",
      rootCause:
        "Both sessions read `uses = 0 < max_uses (1)` before either executes `UPDATE coupons SET uses = uses + 1`. Because the `UPDATE` lacks `AND uses < max_uses`, both succeed and grant `$100`.",
      patchSummary:
        "Guard the increment with `UPDATE coupons SET uses = uses + 1 WHERE code = ? AND uses < max_uses RETURNING uses` and only credit the user when a row is returned.",
    },
  },
};

export const SCENARIO_LIST: ScenarioMetadata[] = Object.values(SCENARIOS).map(
  ({ buildWorkerScript: _a, evaluateOutcome: _b, generateRegressionTest: _c, heuristicDiagnosis: _d, ...meta }) => meta
);

export function getScenario(id: string): ScenarioSpec {
  if (id in SCENARIOS) return SCENARIOS[id as ScenarioId];
  throw new Error(`Unknown scenario: ${id}`);
}
