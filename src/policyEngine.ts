import type { PolicyCode, PolicyDecision, PolicySnapshot, SpendRequest } from "./types";

export const SECONDS_PER_DAY = 86_400;

export function utcDay(timestampSeconds: number): number {
  return Math.floor(timestampSeconds / SECONDS_PER_DAY);
}

/**
 * The off-chain mirror of `QoreGuardPolicy.checkSpend`.
 *
 * The contract is the source of truth. This mirror exists so the agent can
 * refuse an out-of-policy payment before it signs or pays gas, and so the same
 * test table can be run against both implementations. Keep the order of checks
 * identical to `QoreGuardPolicy.checkSpend`.
 */
export function checkPolicy(
  snapshot: PolicySnapshot,
  req: SpendRequest,
  nowSeconds: number = snapshot.chainTimestamp
): PolicyDecision {
  const blocked = (code: PolicyCode, detail: string): PolicyDecision => ({
    ok: false,
    code,
    detail,
    source: "local"
  });

  if (snapshot.killed) return blocked("KILLED", "the owner permanently killed this policy");
  if (snapshot.paused) return blocked("PAUSED", "the owner paused this policy");
  if (nowSeconds >= snapshot.expiresAt) {
    return blocked("EXPIRED", `the policy expired at ${new Date(snapshot.expiresAt * 1000).toISOString()}`);
  }
  if (req.to === "0x0000000000000000000000000000000000000000") {
    return blocked("ZERO_RECIPIENT", "recipient is the zero address");
  }
  if (!snapshot.allowed[req.to.toLowerCase()]) {
    return blocked("RECIPIENT_NOT_ALLOWED", `${req.to} is not on the owner's allowlist`);
  }
  if (req.amountWei <= 0n) return blocked("ZERO_AMOUNT", "amount must be greater than zero");
  if (!req.taskId.trim()) return blocked("INVALID_TASK", "taskId is empty");
  if (/^0x0{64}$/.test(req.instructionHash)) {
    return blocked("INVALID_INSTRUCTION", "instruction hash is zero");
  }
  if (snapshot.usedInstructions[req.instructionHash.toLowerCase()]) {
    return blocked("INSTRUCTION_REUSED", "this exact owner instruction was already spent");
  }
  if (req.amountWei > snapshot.perTxCap) {
    return blocked(
      "PER_TX_CAP",
      `${req.amountWei} wei exceeds the per-transaction cap of ${snapshot.perTxCap} wei`
    );
  }

  const sameDay = utcDay(nowSeconds) === snapshot.dayStart;
  const spent = sameDay ? snapshot.spentToday : 0n;
  const txs = sameDay ? snapshot.txsToday : 0;
  const remaining = spent >= snapshot.dailyCap ? 0n : snapshot.dailyCap - spent;

  if (req.amountWei > remaining) {
    return blocked(
      "DAILY_CAP",
      `${req.amountWei} wei exceeds the ${remaining} wei left in today's cap of ${snapshot.dailyCap} wei`
    );
  }
  if (txs >= snapshot.maxTxsPerDay) {
    return blocked("DAILY_TX_LIMIT", `today already used ${txs} of ${snapshot.maxTxsPerDay} transactions`);
  }
  if (snapshot.balanceWei < req.amountWei) {
    return blocked(
      "INSUFFICIENT_BALANCE",
      `policy balance ${snapshot.balanceWei} wei is below the requested ${req.amountWei} wei`
    );
  }

  return { ok: true, code: "OK", detail: "all policy checks passed", source: "local" };
}

export function formatQor(wei: bigint, decimals = 4): string {
  const whole = wei / 10n ** 18n;
  const fraction = wei % 10n ** 18n;
  const frac = fraction.toString().padStart(18, "0").slice(0, decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}
