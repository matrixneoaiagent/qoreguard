import { describe, expect, it } from "vitest";
import { keccak256, toBytes, type Address } from "viem";
import { checkPolicy, utcDay } from "../src/policyEngine";
import { LocalPolicyClient, PolicyBlockedError } from "../src/localPolicyClient";
import { POLICY_ADDRESS, NOW, snapshot } from "./helpers";
import type { SpendRequest } from "../src/types";

const TO = "0x00000000000000000000000000000000000000C3" as Address;

function request(overrides: Partial<SpendRequest> = {}): SpendRequest {
  return {
    to: TO,
    amountWei: 10n ** 17n,
    taskId: "invoice-1",
    taskIdHash: keccak256(toBytes("invoice-1")),
    instructionHash: keccak256(toBytes("instruction-1")),
    ...overrides
  };
}

function allowedSnapshot(overrides = {}) {
  return snapshot({
    allowed: { [TO.toLowerCase()]: true },
    ...overrides
  });
}

describe("local policy mirror", () => {
  it("allows a spend inside every limit", () => {
    const decision = checkPolicy(allowedSnapshot(), request());
    expect(decision.ok).toBe(true);
    expect(decision.code).toBe("OK");
  });

  it("refuses killed, paused and expired policies", () => {
    expect(checkPolicy(allowedSnapshot({ killed: true }), request()).code).toBe("KILLED");
    expect(checkPolicy(allowedSnapshot({ paused: true }), request()).code).toBe("PAUSED");
    expect(checkPolicy(allowedSnapshot({ expiresAt: NOW }), request()).code).toBe("EXPIRED");
  });

  it("refuses a recipient outside the allowlist", () => {
    expect(checkPolicy(allowedSnapshot({ allowed: {} }), request()).code).toBe("RECIPIENT_NOT_ALLOWED");
  });

  it("refuses zero amount, zero task and zero instruction", () => {
    expect(checkPolicy(allowedSnapshot(), request({ amountWei: 0n })).code).toBe("ZERO_AMOUNT");
    expect(checkPolicy(allowedSnapshot(), request({ taskId: "  " })).code).toBe("INVALID_TASK");
    expect(checkPolicy(allowedSnapshot(), request({ instructionHash: `0x${"0".repeat(64)}` })).code).toBe(
      "INVALID_INSTRUCTION"
    );
  });

  it("refuses an over-cap amount before the daily check", () => {
    const decision = checkPolicy(allowedSnapshot(), request({ amountWei: 10n ** 18n + 1n }));
    expect(decision.code).toBe("PER_TX_CAP");
  });

  it("refuses the daily value cap, the transaction count and a low balance", () => {
    const daily = checkPolicy(
      allowedSnapshot({ spentToday: 25n * 10n ** 17n, dailyCap: 3n * 10n ** 18n }),
      request({ amountWei: 6n * 10n ** 17n })
    );
    expect(daily.code).toBe("DAILY_CAP");

    const count = checkPolicy(allowedSnapshot({ txsToday: 5, maxTxsPerDay: 5 }), request());
    expect(count.code).toBe("DAILY_TX_LIMIT");

    const balance = checkPolicy(allowedSnapshot({ balanceWei: 1n }), request());
    expect(balance.code).toBe("INSUFFICIENT_BALANCE");
  });

  it("refuses a replayed instruction hash", () => {
    const req = request();
    const decision = checkPolicy(
      allowedSnapshot({ usedInstructions: { [req.instructionHash.toLowerCase()]: true } }),
      req
    );
    expect(decision.code).toBe("INSTRUCTION_REUSED");
  });

  it("rolls the counters at the UTC day boundary", () => {
    const req = request();
    const before = checkPolicy(
      allowedSnapshot({
        dayStart: utcDay(NOW) - 1,
        spentToday: 3n * 10n ** 18n,
        txsToday: 5
      }),
      req
    );
    expect(before.ok).toBe(true);
  });

  it("keeps LocalPolicyClient and checkPolicy in lockstep", async () => {
    const policy = new LocalPolicyClient({
      chainId: "qorechain-diana",
      policyAddress: POLICY_ADDRESS,
      owner: "0x00000000000000000000000000000000000000A1",
      agent: "0x00000000000000000000000000000000000000B2",
      perTxCap: 10n ** 18n,
      dailyCap: 3n * 10n ** 18n,
      maxTxsPerDay: 5,
      expiresAt: NOW + 86_400,
      balanceWei: 10n * 10n ** 18n,
      chainTimestamp: NOW
    });
    await policy.setAllowedRecipient(TO, true);
    const req = request();
    const decision = await policy.checkSpend(req, "0x");
    expect(decision.ok).toBe(true);

    const receipt = await policy.spend(req, "0x");
    expect(receipt.status).toBe("success");
    expect(receipt.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(policy.balanceWei).toBe(99n * 10n ** 17n);
    expect(policy.spentToday).toBe(10n ** 17n);

    await expect(policy.spend(req, "0x")).rejects.toBeInstanceOf(PolicyBlockedError);
    await expect(policy.spend(req, "0x")).rejects.toMatchObject({ code: "INSTRUCTION_REUSED" });

    await policy.pause();
    const paused = await policy.checkSpend(request({ instructionHash: keccak256(toBytes("new")) }), "0x");
    expect(paused.code).toBe("PAUSED");
  });
});
