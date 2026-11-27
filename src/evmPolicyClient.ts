import {
  BaseError,
  ContractFunctionRevertedError,
  decodeEventLog,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient
} from "viem";
import { QOREGUARD_POLICY_ABI } from "./policyAbi";
import { checkPolicy } from "./policyEngine";
import type {
  PolicyClient,
  PolicyCode,
  PolicyDecision,
  PolicySnapshot,
  SpendRequest,
  TxReceipt
} from "./types";

const EXPLORER_BASE = "https://explore.qore.network";

export interface EvmPolicyClientOptions {
  publicClient: PublicClient;
  walletClient: WalletClient;
  policyAddress: Address;
  chainId: string;
  mode: "local" | "testnet";
}

/**
 * viem-backed client for QoreGuardPolicy. Reads are ordinary `eth_call`s; EVM
 * writes are classically signed by the agent/owner EVM key, exactly as on
 * QoreChain, where the post-quantum authorization travels in the scoped EVM
 * window opened from the Native lane.
 */
export class EvmPolicyClient implements PolicyClient {
  readonly kind = "evm" as const;
  readonly mode: "local" | "testnet";
  readonly chainId: string;
  readonly policyAddress: Address;

  private readonly publicClient: PublicClient;
  private readonly walletClient: WalletClient;
  private readonly account: Address;
  private cachedGasPrice?: bigint;

  constructor(opts: EvmPolicyClientOptions) {
    if (!opts.walletClient.account) throw new Error("EvmPolicyClient needs a wallet account");
    this.publicClient = opts.publicClient;
    this.walletClient = opts.walletClient;
    this.account = opts.walletClient.account.address;
    this.policyAddress = opts.policyAddress;
    this.chainId = opts.chainId;
    this.mode = opts.mode;
  }

  async getSnapshot(recipients: Address[], instructionHashes: Hex[] = []): Promise<PolicySnapshot> {
    const read = <T>(functionName: string, args: readonly unknown[] = []) =>
      this.publicClient.readContract({
        address: this.policyAddress,
        abi: QOREGUARD_POLICY_ABI,
        functionName,
        args
      } as never) as Promise<T>;

    const [
      owner,
      agent,
      paused,
      killed,
      expiresAt,
      perTxCap,
      dailyCap,
      maxTxsPerDay,
      dayStart,
      spentToday,
      txsToday,
      spendCount,
      balanceWei,
      block,
      ...allowFlags
    ] = await Promise.all([
      read<Address>("owner"),
      read<Address>("agent"),
      read<boolean>("paused"),
      read<boolean>("killed"),
      read<bigint>("expiresAt"),
      read<bigint>("perTxCap"),
      read<bigint>("dailyCap"),
      read<number>("maxTxsPerDay"),
      read<bigint>("dayStart"),
      read<bigint>("spentToday"),
      read<number>("txsToday"),
      read<bigint>("spendCount"),
      read<bigint>("balance"),
      this.publicClient.getBlock({ blockTag: "latest" }),
      ...recipients.map((recipient) =>
        read<boolean>("allowedRecipient", [recipient]).catch(() => false)
      ),
      ...instructionHashes.map((hash) =>
        read<boolean>("instructionUsed", [hash]).catch(() => false)
      )
    ]);

    const allowed: Record<string, boolean> = {};
    recipients.forEach((recipient, index) => {
      allowed[recipient.toLowerCase()] = Boolean(allowFlags[index]);
    });

    const usedInstructions: Record<string, boolean> = {};
    const flagOffset = recipients.length;
    instructionHashes.forEach((hash, index) => {
      usedInstructions[hash.toLowerCase()] = Boolean(allowFlags[flagOffset + index]);
    });

    return {
      chainId: this.chainId,
      policyAddress: this.policyAddress,
      owner,
      agent,
      paused,
      killed,
      expiresAt: Number(expiresAt),
      perTxCap,
      dailyCap,
      maxTxsPerDay: Number(maxTxsPerDay),
      dayStart: Number(dayStart),
      spentToday,
      txsToday: Number(txsToday),
      balanceWei,
      spendCount: Number(spendCount),
      allowed,
      usedInstructions,
      chainTimestamp: Number(block.timestamp)
    };
  }

  async checkSpend(req: SpendRequest, ownerPqSignature: Hex): Promise<PolicyDecision> {
    const [ok, reason] = (await this.publicClient.readContract({
      address: this.policyAddress,
      abi: QOREGUARD_POLICY_ABI,
      functionName: "checkSpend",
      args: [req.to, req.amountWei, req.taskIdHash, req.instructionHash, ownerPqSignature]
    } as never)) as unknown as [boolean, string];

    return {
      ok,
      code: toPolicyCode(reason),
      detail: reason,
      source: "chain"
    };
  }

  async simulateSpend(req: SpendRequest, ownerPqSignature: Hex): Promise<PolicyDecision> {
    try {
      await this.publicClient.simulateContract({
        address: this.policyAddress,
        abi: QOREGUARD_POLICY_ABI,
        functionName: "spend",
        args: [req.to, req.amountWei, req.taskIdHash, req.instructionHash, ownerPqSignature],
        account: this.account
      } as never);
      return { ok: true, code: "OK", detail: "on-chain simulation passed", source: "chain" };
    } catch (error) {
      const reason = extractRevertReason(error);
      return {
        ok: false,
        code: toPolicyCode(reason),
        detail: reason,
        source: "chain"
      };
    }
  }

  async spend(req: SpendRequest, ownerPqSignature: Hex): Promise<TxReceipt> {
    return this.write("spend", [
      req.to,
      req.amountWei,
      req.taskIdHash,
      req.instructionHash,
      ownerPqSignature
    ], "spend");
  }

  async pause(): Promise<TxReceipt> {
    return this.write("pause", [], "pause");
  }

  async resume(): Promise<TxReceipt> {
    return this.write("resume", [], "resume");
  }

  async kill(): Promise<TxReceipt> {
    return this.write("kill", [], "kill");
  }

  async setAllowedRecipient(recipient: Address, allowed: boolean): Promise<TxReceipt> {
    return this.write("setAllowedRecipient", [recipient, allowed], allowed ? "allow_recipient" : "remove_recipient");
  }

  async setPolicy(
    newAgent: Address,
    newExpiresAt: number,
    newPerTxCap: bigint,
    newDailyCap: bigint,
    newMaxTxsPerDay: number
  ): Promise<TxReceipt> {
    return this.write(
      "setPolicy",
      [newAgent, BigInt(newExpiresAt), newPerTxCap, newDailyCap, newMaxTxsPerDay],
      "set_policy"
    );
  }

  async fund(amountWei: bigint): Promise<TxReceipt> {
    const gasPrice = await this.gasPrice();
    const nonce = await this.publicClient.getTransactionCount({
      address: this.account,
      blockTag: "latest"
    });
    const hash = await this.walletClient.sendTransaction({
      account: this.walletClient.account!,
      chain: this.walletClient.chain,
      to: this.policyAddress,
      value: amountWei,
      gasPrice,
      nonce
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== "success") throw new Error(`fund reverted in ${hash}`);
    return {
      schema: "qoreguard/receipt/v1",
      action: "fund_policy",
      mode: this.mode,
      status: "success",
      txHash: hash,
      blockNumber: Number(receipt.blockNumber),
      from: this.account,
      to: this.policyAddress,
      chainId: this.chainId,
      policy: this.policyAddress,
      explorerUrl: this.mode === "testnet" ? `${EXPLORER_BASE}/tx/${hash}` : undefined,
      timestamp: new Date().toISOString(),
      details: { amountWei: amountWei.toString() }
    };
  }

  async withdraw(to: Address, amountWei: bigint): Promise<TxReceipt> {
    return this.write("withdraw", [to, amountWei], "withdraw");
  }

  /** Local-only helper: check the mirror without an RPC (used by unit tests). */
  checkLocal(snapshot: PolicySnapshot, req: SpendRequest): PolicyDecision {
    return checkPolicy(snapshot, req);
  }

  private async gasPrice(): Promise<bigint> {
    if (this.cachedGasPrice) return this.cachedGasPrice;
    const networkPrice = await this.publicClient.getGasPrice().catch(() => 1_000_000_000n);
    const padded = (networkPrice * 120n) / 100n;
    this.cachedGasPrice = padded > 0n ? padded : 1_000_000_000n;
    return this.cachedGasPrice;
  }

  private async write(functionName: string, args: readonly unknown[], action: string): Promise<TxReceipt> {
    const gasPrice = await this.gasPrice();
    const nonce = await this.publicClient.getTransactionCount({
      address: this.account,
      blockTag: "latest"
    });
    const hash = (await this.walletClient.writeContract({
      account: this.walletClient.account!,
      chain: this.walletClient.chain,
      address: this.policyAddress,
      abi: QOREGUARD_POLICY_ABI,
      functionName,
      args,
      gasPrice,
      nonce
    } as never)) as Hex;

    const receipt = await this.publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== "success") {
      throw new Error(`${action} reverted in ${hash}`);
    }

    let details: Record<string, unknown> | undefined;
    if (functionName === "spend") {
      details = decodeSpendEvent(receipt.logs);
    }

    return {
      schema: "qoreguard/receipt/v1",
      action,
      mode: this.mode,
      status: "success",
      txHash: hash,
      blockNumber: Number(receipt.blockNumber),
      from: this.account,
      to: this.policyAddress,
      chainId: this.chainId,
      policy: this.policyAddress,
      explorerUrl: this.mode === "testnet" ? `${EXPLORER_BASE}/tx/${hash}` : undefined,
      timestamp: new Date().toISOString(),
      details
    };
  }
}

function decodeSpendEvent(logs: readonly { data: Hex; topics: readonly Hex[] }[]): Record<string, unknown> | undefined {
  for (const log of logs) {
    try {
      const decoded = decodeEventLog({
        abi: QOREGUARD_POLICY_ABI,
        eventName: "SpendExecuted",
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]]
      });
      const args = decoded.args as unknown as Record<string, unknown>;
      return {
        taskId: String(args.taskId),
        instructionHash: String(args.instructionHash),
        recipient: String(args.to),
        amountWei: String(args.amount),
        spentTodayWei: String(args.spentToday),
        txCountToday: Number(args.txCountToday),
        spendCount: Number(args.spendCount),
        pqcVerifiedOnChain: Boolean(args.pqcVerifiedOnChain)
      };
    } catch {
      // Not the event we are looking for.
    }
  }
  return undefined;
}

function extractRevertReason(error: unknown): string {
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      if (revert.data?.errorName === "PolicyViolation" || revert.data?.errorName === "InvalidPolicy") {
        const arg = revert.data.args?.[0];
        if (typeof arg === "string") return arg;
      }
      if (revert.reason) return revert.reason;
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/(?:PolicyViolation|InvalidPolicy)\(\"([A-Z0-9_]+)\"\)/);
  if (match?.[1]) return match[1];
  return message.slice(0, 240);
}

function toPolicyCode(reason: string): PolicyCode {
  const known: PolicyCode[] = [
    "OK",
    "KILLED",
    "PAUSED",
    "EXPIRED",
    "ZERO_RECIPIENT",
    "RECIPIENT_NOT_ALLOWED",
    "ZERO_AMOUNT",
    "INVALID_TASK",
    "INVALID_INSTRUCTION",
    "INSTRUCTION_REUSED",
    "PER_TX_CAP",
    "DAILY_CAP",
    "DAILY_TX_LIMIT",
    "INSUFFICIENT_BALANCE",
    "OWNER_PQ_KEY_NOT_READY",
    "BAD_OWNER_PQ_SIGNATURE"
  ];
  return known.includes(reason as PolicyCode) ? (reason as PolicyCode) : "CHAIN_REVERT";
}
