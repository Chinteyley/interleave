import { describe, expect, test } from "bun:test";
import { SCENARIOS } from "../src/lib/interleave/scenarios";

describe("Interleave scenarios & invariant checks", () => {
  test("ticket-drop catches duplicate Seat 12 tickets and passes single ticket", () => {
    const spec = SCENARIOS["ticket-drop"];
    const broken = spec.evaluateOutcome({
      pid: 653,
      inMemoryNonce: "nonce-1",
      variant: "buggy",
      results: [
        { actor: "alice", status: "confirmed", ticketId: "TKT-ALICE-1" },
        { actor: "bob", status: "confirmed", ticketId: "TKT-BOB-2" },
      ],
      tables: {
        seats: [{ id: "seat-12", buyer: "bob" }],
        tickets: [
          { id: "TKT-ALICE-1", seat_id: "seat-12", buyer: "alice" },
          { id: "TKT-BOB-2", seat_id: "seat-12", buyer: "bob" },
        ],
      },
    });
    expect(broken.invariant.passed).toBe(false);
    expect(broken.invariant.headline).toContain("2 Confirmed Buyers");

    const safe = spec.evaluateOutcome({
      pid: 653,
      inMemoryNonce: "nonce-1",
      variant: "fixed",
      results: [
        { actor: "alice", status: "confirmed", ticketId: "TKT-ALICE-1" },
        { actor: "bob", status: "rejected", reason: "Atomic guard" },
      ],
      tables: {
        seats: [{ id: "seat-12", buyer: "alice" }],
        tickets: [{ id: "TKT-ALICE-1", seat_id: "seat-12", buyer: "alice" }],
      },
    });
    expect(safe.invariant.passed).toBe(true);
  });

  test("wallet-transfer catches $160 dispensed from $100 vault", () => {
    const spec = SCENARIOS["wallet-transfer"];
    const broken = spec.evaluateOutcome({
      pid: 700,
      inMemoryNonce: "nonce-2",
      variant: "buggy",
      results: [
        { actor: "alice", status: "confirmed", txId: "W1", amount: 80, balanceAfter: 20 },
        { actor: "bob", status: "confirmed", txId: "W2", amount: 80, balanceAfter: 20 },
      ],
      tables: {
        accounts: [{ id: "acct-main", balance_usd: 20 }],
        withdrawals: [
          { id: "W1", amount_usd: 80 },
          { id: "W2", amount_usd: 80 },
        ],
      },
    });
    expect(broken.invariant.passed).toBe(false);
  });

  test("promo-code catches HOLIDAY100 redeemed twice", () => {
    const spec = SCENARIOS["promo-code"];
    const broken = spec.evaluateOutcome({
      pid: 701,
      inMemoryNonce: "nonce-3",
      variant: "buggy",
      results: [
        { actor: "alice", status: "confirmed", rdId: "C1", creditUsd: 100 },
        { actor: "bob", status: "confirmed", rdId: "C2", creditUsd: 100 },
      ],
      tables: {
        coupons: [{ code: "HOLIDAY100", uses: 2, max_uses: 1 }],
        redemptions: [
          { id: "C1", credit_usd: 100 },
          { id: "C2", credit_usd: 100 },
        ],
      },
    });
    expect(broken.invariant.passed).toBe(false);
  });
});
