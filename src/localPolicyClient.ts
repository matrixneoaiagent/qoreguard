import { getAddress, keccak256, toBytes, type Address, type Hex } from "viem";
import { checkPolicy, utcDay } from "./policyEngine";
import type {
  PolicyClient,
  PolicyCode,
  PolicyDecision,
  PolicySnapshot,
  SpendRequest,
  TxReceipt
} from "./types";

export class PolicyBlockedError extends Error {
  readonly code: PolicyCode;
  constructor(code: PolicyCode, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

export interface LocalPolicyOptions {
  chainId: string;
  policyAddress: Address;
  owner: Address;
  agent: Address;
  perTxCap: bigint;
  dailyCap: bigint;
  maxTxsPerDay: number;
  expiresAt: number;
  balanceWei: bigint;
  chainTimestamp: number;
}

/**
 * A deterministic in-memory implementation used by unit tests. It shares the
 * exact `checkPolicy` function with the agent's preflight, so a test table can
 * also be replayed against the Solidity contract.
 */
export class LocalPolicyClient implements PolicyClient {
  readonly kind = "local" as const;
  readonly mode = "local" as const;
  readonly chainId: string;
  readonly policyAddress: Address;
  owner: Address;
  agent: Address;
  paused = false;
  killed = false;
  expiresAt: number;
  perTxCap: bigint;
  dailyCap: bigint;
  maxTxsPerDay: number;
  dayStart: number;
  spentToday = 0n;
  txsToday = 0;
  balanceWei: bigint;
  spendCount = 0;
  totalSpent = 0n;
  chainTimestamp: number;
  private readonly allowed = new Map<string, boolean>();
  private readonly used = new Map<string, boolean>();
  private blockNumber = 1;

  constructor(opts: LocalPolicyOptions) {
    this.chainId = opts.chainId;
    this.policyAddress = getAddress(opts.policyAddress);
    this.owner = getAddress(opts.owner);
    this.agent = getAddress(opts.agent);
    this.perTxCap = opts.perTxCap;
    this.dailyCap = opts.dailyCap;
    this.maxTxsPerDay = opts.maxTxsPerDay;
    this.expiresAt = opts.expiresAt;
    this.balanceWei = opts.balanceWei;
    this.chainTimestamp = opts.chainTimestamp;
    this.dayStart = utcDay(opts.chainTimestamp);
  }

  async getSnapshot(recipients: Address[], instructionHashes: Hex[] = []): Promise<PolicySnapshot> {
    const allowed: Record<string, boolean> = {};
    for (const recipient of recipients) {
      allowed[recipient.toLowerCase()] = this.allowed.get(recipient.toLowerCase()) ?? false;
    }
    const usedInstructions: Record<string, boolean> = {};
    for (const hash of instructionHashes) {
      usedInstructions[hash.toLowerCase()] = this.used.get(hash.toLowerCase()) ?? false;
    }
    return {
      chainId: this.chainId,
      policyAddress: this.policyAddress,
      owner: this.owner,
      agent: this.agent,
      paused: this.paused,
      killed: this.killed,
      expiresAt: this.expiresAt,
      perTxCap: this.perTxCap,
      dailyCap: this.dailyCap,
      maxTxsPerDay: this.maxTxsPerDay,
      dayStart: this.dayStart,
      spentToday: this.spentToday,
      txsToday: this.txsToday,
      balanceWei: this.balanceWei,
      spendCount: this.spendCount,
      allowed,
      usedInstructions,
      chainTimestamp: this.chainTimestamp
    };
  }

  async checkSpend(req: SpendRequest, _ownerPqSignature?: Hex): Promise<PolicyDecision> {
    const snapshot = await this.getSnapshot([req.to], [req.instructionHash]);
    return checkPolicy(snapshot, req);
  }

  async simulateSpend(req: SpendRequest, _ownerPqSignature?: Hex): Promise<PolicyDecision> {
    return this.checkSpend(req);
  }

  async spend(req: SpendRequest, _ownerPqSignature: Hex = "0x"): Promise<TxReceipt> {
    const snapshot = await this.getSnapshot([req.to], [req.instructionHash]);
    const decision = checkPolicy(snapshot, req);
    if (!decision.ok) throw new PolicyBlockedError(decision.code, decision.detail);

    const today = utcDay(this.chainTimestamp);
    if (today !== this.dayStart) {
      this.dayStart = today;
      this.spentToday = 0n;
      this.txsToday = 0;
    }
    this.spentToday += req.amountWei;
    this.txsToday += 1;
    this.balanceWei -= req.amountWei;
    this.spendCount += 1;
    this.totalSpent += req.amountWei;
    this.used.set(req.instructionHash.toLowerCase(), true);
    this.blockNumber += 1;

    const txHash = keccak256(
      toBytes(`${this.policyAddress}:${this.spendCount}:${this.chainTimestamp}:${req.instructionHash}`)
    );
    return {
      schema: "qoreguard/receipt/v1",
      action: "spend",
      mode: "local",
      status: "success",
      txHash,
      blockNumber: this.blockNumber,
      from: this.agent,
      to: req.to,
      chainId: this.chainId,
      policy: this.policyAddress,
      timestamp: new Date(this.chainTimestamp * 1000).toISOString(),
      details: {
        taskId: req.taskId,
        amountWei: req.amountWei.toString(),
        instructionHash: req.instructionHash,
        spentTodayWei: this.spentToday.toString(),
        txCountToday: this.txsToday,
        spendCount: this.spendCount,
        pqcVerifiedOnChain: false
      }
    };
  }

  async pause(): Promise<TxReceipt> {
    this.paused = true;
    return this.ownerReceipt("pause");
  }

  async resume(): Promise<TxReceipt> {
    if (this.killed) throw new PolicyBlockedError("KILLED", "killed policies cannot resume");
    this.paused = false;
    return this.ownerReceipt("resume");
  }

  async kill(): Promise<TxReceipt> {
    this.killed = true;
    this.paused = true;
    return this.ownerReceipt("kill");
  }

  async setAllowedRecipient(recipient: Address, allowed: boolean): Promise<TxReceipt> {
    this.allowed.set(recipient.toLowerCase(), allowed);
    return this.ownerReceipt(allowed ? "allow_recipient" : "remove_recipient", { recipient });
  }

  async fund(amountWei: bigint): Promise<TxReceipt> {
    this.balanceWei += amountWei;
    return this.ownerReceipt("fund_policy", { amountWei: amountWei.toString() });
  }

  async withdraw(to: Address, amountWei: bigint): Promise<TxReceipt> {
    if (amountWei > this.balanceWei) throw new PolicyBlockedError("INSUFFICIENT_BALANCE", "withdraw exceeds balance");
    this.balanceWei -= amountWei;
    return this.ownerReceipt("withdraw", { to, amountWei: amountWei.toString() });
  }

  /** Test helper: advance the simulated chain clock and roll the daily counters lazily. */
  setTimestamp(timestamp: number): void {
    this.chainTimestamp = timestamp;
  }

  private ownerReceipt(action: string, details?: Record<string, unknown>): TxReceipt {
    this.blockNumber += 1;
    const txHash = keccak256(toBytes(`${this.policyAddress}:${action}:${this.blockNumber}`));
    return {
      schema: "qoreguard/receipt/v1",
      action,
      mode: "local",
      status: "success",
      txHash,
      blockNumber: this.blockNumber,
      from: this.owner,
      to: this.policyAddress,
      chainId: this.chainId,
      policy: this.policyAddress,
      timestamp: new Date(this.chainTimestamp * 1000).toISOString(),
      details
    };
  }
}
