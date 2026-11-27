import type { Address, Hex } from "viem";

/** Stable reason codes shared by the Solidity contract and the TypeScript engine. */
export type PolicyCode =
  | "OK"
  | "KILLED"
  | "PAUSED"
  | "EXPIRED"
  | "ZERO_RECIPIENT"
  | "RECIPIENT_NOT_ALLOWED"
  | "ZERO_AMOUNT"
  | "INVALID_TASK"
  | "INVALID_INSTRUCTION"
  | "INSTRUCTION_REUSED"
  | "PER_TX_CAP"
  | "DAILY_CAP"
  | "DAILY_TX_LIMIT"
  | "INSUFFICIENT_BALANCE"
  | "OWNER_PQ_KEY_NOT_READY"
  | "BAD_OWNER_PQ_SIGNATURE"
  | "CHAIN_REVERT";

export interface PolicySnapshot {
  chainId: string;
  policyAddress: Address;
  owner: Address;
  agent: Address;
  paused: boolean;
  killed: boolean;
  /** Unix seconds. */
  expiresAt: number;
  perTxCap: bigint;
  dailyCap: bigint;
  maxTxsPerDay: number;
  /** UTC day index (`floor(timestamp / 86400)`) for the counters. */
  dayStart: number;
  spentToday: bigint;
  txsToday: number;
  balanceWei: bigint;
  spendCount: number;
  allowed: Record<string, boolean>;
  usedInstructions: Record<string, boolean>;
  /** Latest block timestamp, used to mirror the contract's `block.timestamp`. */
  chainTimestamp: number;
}

export interface SpendRequest {
  to: Address;
  amountWei: bigint;
  /** Human task id, hashed for the contract event. */
  taskId: string;
  /** keccak256(utf8(canonical instruction JSON)). */
  instructionHash: Hex;
  /** keccak256(utf8(taskId)), sent to the contract. */
  taskIdHash: Hex;
}

export interface PolicyDecision {
  ok: boolean;
  code: PolicyCode;
  detail: string;
  source: "local" | "chain";
}

export interface TxReceipt {
  schema: "qoreguard/receipt/v1";
  action: string;
  mode: "local" | "testnet";
  status: "success" | "blocked" | "refused";
  txHash?: Hex;
  blockNumber?: number;
  from: Address;
  to?: Address;
  chainId: string;
  policy?: Address;
  reason?: string;
  explorerUrl?: string;
  timestamp: string;
  details?: Record<string, unknown>;
}

export interface PolicyConfig {
  agent: Address;
  expiresAt: number;
  perTxCap: bigint;
  dailyCap: bigint;
  maxTxsPerDay: number;
}

export interface PolicyClient {
  readonly kind: "local" | "evm";
  readonly mode: "local" | "testnet";
  readonly chainId: string;
  readonly policyAddress: Address;

  getSnapshot(recipients: Address[], instructionHashes?: Hex[]): Promise<PolicySnapshot>;
  checkSpend(req: SpendRequest, ownerPqSignature: Hex): Promise<PolicyDecision>;
  simulateSpend(req: SpendRequest, ownerPqSignature: Hex): Promise<PolicyDecision>;
  spend(req: SpendRequest, ownerPqSignature: Hex): Promise<TxReceipt>;

  pause(): Promise<TxReceipt>;
  resume(): Promise<TxReceipt>;
  kill(): Promise<TxReceipt>;
  setAllowedRecipient(recipient: Address, allowed: boolean): Promise<TxReceipt>;
  fund(amountWei: bigint): Promise<TxReceipt>;
  withdraw(to: Address, amountWei: bigint): Promise<TxReceipt>;
}

export interface InstructionPayload {
  schema: "qoreguard/instruction/v1";
  chainId: string;
  policy: Address;
  agent: Address;
  taskId: string;
  recipient: Address;
  amountWei: string;
  purpose: string;
  issuedAt: string;
  expiresAt: string;
}

/**
 * A QoreSign hybrid message signature: an ADR-36 secp256k1 part plus an
 * ML-DSA-87 part over the same human-readable instruction.
 */
export interface HybridMessageSignature {
  signatureType: "ml-dsa-87-hybrid" | "secp256k1";
  classical: {
    keyType: "secp256k1" | "eth_secp256k1";
    publicKey: string;
    signature: string;
  };
  pq?: {
    algorithmId: number;
    signature: string;
  };
}

export interface SignedInstruction {
  payload: InstructionPayload;
  /** qor1 address of the owner that signed the instruction. */
  signer: string;
  /** Hybrid signature over the canonical instruction JSON. */
  signature: HybridMessageSignature;
  /** Base64 ML-DSA-87 signature over the compact on-chain digest. */
  onChainPqSignature: string;
}

export interface AgentTask {
  /** The only accepted form: a signed owner instruction. */
  instruction?: SignedInstruction;
  /** Free text is deliberately ignored, so prompt injection cannot spend. */
  request?: string;
}

export interface AgentDecision {
  ok: boolean;
  code: string;
  detail: string;
  source: "local" | "chain" | "auth";
}

export interface AgentProposal {
  allowed: boolean;
  decision: AgentDecision;
  request?: SpendRequest;
  instructionHash?: Hex;
  instructionDigest?: Hex;
  receipt?: TxReceipt;
}
