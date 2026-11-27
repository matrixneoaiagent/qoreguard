import {
  bytesToHex,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  keccak256,
  toBytes,
  type Address,
  type Hex
} from "viem";
import {
  classicalKeyFromPrivate,
  pqSign,
  pqVerify,
  signMessage,
  verifyMessage,
  type MessageSignature
} from "@qorechain/qoresign";
import type { UnifiedAccount } from "@qorechain/sdk";
import type {
  HybridMessageSignature,
  InstructionPayload,
  SignedInstruction
} from "./types";

export const INSTRUCTION_SCHEMA = "qoreguard/instruction/v1" as const;
export const INSTRUCTION_DOMAIN = keccak256(toBytes("QoreGuard.Instruction.v1"));

/** Deterministic JSON: object keys sorted, no whitespace. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

export function normalizeInstruction(payload: InstructionPayload): InstructionPayload {
  const amount = BigInt(payload.amountWei);
  if (amount < 0n) throw new Error("amountWei must be non-negative");
  return {
    schema: INSTRUCTION_SCHEMA,
    chainId: payload.chainId,
    policy: getAddress(payload.policy),
    agent: getAddress(payload.agent),
    taskId: payload.taskId,
    recipient: getAddress(payload.recipient),
    amountWei: amount.toString(),
    purpose: payload.purpose,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt
  };
}

export function canonicalInstruction(payload: InstructionPayload): string {
  return stableStringify(normalizeInstruction(payload));
}

export function hashInstruction(payload: InstructionPayload): Hex {
  return keccak256(toBytes(canonicalInstruction(payload)));
}

export function hashTaskId(taskId: string): Hex {
  return keccak256(toBytes(taskId));
}

/**
 * The compact digest the policy contract rebuilds and verifies with the
 * `pqcVerify` precompile. It binds the EVM chain id, the policy contract, the
 * current agent, recipient, amount, task and the full canonical instruction.
 */
export function computeInstructionDigest(args: {
  evmChainId: number;
  policy: Address;
  agent: Address;
  to: Address;
  amountWei: bigint;
  taskIdHash: Hex;
  instructionHash: Hex;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" }
      ],
      [
        INSTRUCTION_DOMAIN,
        BigInt(args.evmChainId),
        args.policy,
        args.agent,
        args.to,
        args.amountWei,
        args.taskIdHash,
        args.instructionHash
      ]
    )
  );
}

export interface OwnerChannelOptions {
  /** Cosmos chain id, e.g. qorechain-diana. */
  chainId: string;
  /** EVM chain id, e.g. 9800. */
  evmChainId: number;
  owner: UnifiedAccount;
  policy: Address;
  agent: Address;
}

export interface InstructionInput {
  taskId: string;
  recipient: Address;
  amountWei: bigint;
  purpose: string;
  expiresInSeconds?: number;
  issuedAt?: Date;
}

export class OwnerChannel {
  readonly chainId: string;
  readonly evmChainId: number;
  readonly owner: UnifiedAccount;
  readonly policy: Address;
  readonly agent: Address;
  private readonly classicalKey: ReturnType<typeof classicalKeyFromPrivate>;

  constructor(opts: OwnerChannelOptions) {
    this.chainId = opts.chainId;
    this.evmChainId = opts.evmChainId;
    this.owner = opts.owner;
    this.policy = getAddress(opts.policy);
    this.agent = getAddress(opts.agent);
    this.classicalKey = classicalKeyFromPrivate(hexToBytes(opts.owner.privateKey as Hex), "eth_secp256k1");
  }

  /** Owner-side: build and hybrid-sign one human-readable instruction. */
  issue(input: InstructionInput): SignedInstruction {
    const issuedAt = input.issuedAt ?? new Date();
    const ttl = input.expiresInSeconds ?? 3600;
    const payload = normalizeInstruction({
      schema: INSTRUCTION_SCHEMA,
      chainId: this.chainId,
      policy: this.policy,
      agent: this.agent,
      taskId: input.taskId,
      recipient: input.recipient,
      amountWei: input.amountWei.toString(),
      purpose: input.purpose,
      issuedAt: issuedAt.toISOString(),
      expiresAt: new Date(issuedAt.getTime() + ttl * 1000).toISOString()
    });

    const canonical = canonicalInstruction(payload);
    const signature = signMessage({
      chainId: this.chainId,
      signer: this.owner.cosmos,
      data: canonical,
      classicalKey: this.classicalKey,
      pqKey: this.owner.pqc
    });

    const instructionHash = hashInstruction(payload);
    const digest = computeInstructionDigest({
      evmChainId: this.evmChainId,
      policy: payload.policy,
      agent: payload.agent,
      to: payload.recipient,
      amountWei: BigInt(payload.amountWei),
      taskIdHash: hashTaskId(payload.taskId),
      instructionHash
    });
    const onChainPqSignature = Buffer.from(pqSign(this.owner.pqc.secretKey, hexToBytes(digest))).toString(
      "base64"
    );

    return {
      payload,
      signer: this.owner.cosmos,
      signature: signature as MessageSignature as HybridMessageSignature,
      onChainPqSignature
    };
  }

  /** Owner-side helper for tests: the classical key that signs the message. */
  classicalPublicKey(): Uint8Array {
    return this.classicalKey.publicKey;
  }
}

export type MessageCode =
  | "OK"
  | "UNSIGNED"
  | "MALFORMED"
  | "WRONG_SIGNER"
  | "WRONG_POLICY"
  | "WRONG_AGENT"
  | "WRONG_CHAIN"
  | "MESSAGE_SIGNATURE_INVALID"
  | "CLASSICAL_ONLY"
  | "ONCHAIN_PQ_SIGNATURE_INVALID"
  | "MALFORMED_TIME"
  | "NOT_YET_VALID"
  | "EXPIRED"
  | "TTL_TOO_LONG";

export interface VerifiedInstruction {
  ok: boolean;
  code: MessageCode;
  detail: string;
  payload?: InstructionPayload;
  canonical?: string;
  instructionHash?: Hex;
  instructionDigest?: Hex;
  taskIdHash?: Hex;
}

export interface VerifyInstructionOptions {
  chainId: string;
  evmChainId: number;
  policy: Address;
  agent: Address;
  owner: string;
  /** The owner's currently registered ML-DSA-87 public key. */
  ownerPqPublicKey: Uint8Array;
  now?: Date;
  maxTtlSeconds?: number;
  clockSkewSeconds?: number;
}

/**
 * Agent-side: validate a signed owner instruction. It refuses anything that is
 * not a valid hybrid signature by the expected owner over this exact policy,
 * agent, chain and payload. Free text never reaches this function.
 */
export function verifyInstruction(
  envelope: SignedInstruction | undefined,
  opts: VerifyInstructionOptions
): VerifiedInstruction {
  const fail = (code: MessageCode, detail: string): VerifiedInstruction => ({ ok: false, code, detail });

  if (!envelope) return fail("UNSIGNED", "no signed owner instruction was supplied");
  if (
    !envelope.payload ||
    !envelope.signature ||
    !envelope.signer ||
    !envelope.onChainPqSignature ||
    typeof envelope.signature !== "object"
  ) {
    return fail("MALFORMED", "the instruction envelope is incomplete");
  }
  if (envelope.signature.signatureType !== "ml-dsa-87-hybrid") {
    return fail("CLASSICAL_ONLY", "the instruction has no ML-DSA-87 layer");
  }
  if (!envelope.signature.pq) {
    return fail("CLASSICAL_ONLY", "the instruction's post-quantum signature is missing");
  }
  if (envelope.signer !== opts.owner) {
    return fail("WRONG_SIGNER", `signed by ${envelope.signer}, expected owner ${opts.owner}`);
  }

  let payload: InstructionPayload;
  let canonical: string;
  try {
    payload = normalizeInstruction(envelope.payload);
    canonical = canonicalInstruction(payload);
  } catch (error) {
    return fail("MALFORMED", error instanceof Error ? error.message : "unreadable instruction");
  }

  if (payload.chainId !== opts.chainId) {
    return fail("WRONG_CHAIN", `instruction is for ${payload.chainId}, agent runs on ${opts.chainId}`);
  }
  if (payload.policy !== getAddress(opts.policy)) {
    return fail("WRONG_POLICY", `instruction is for policy ${payload.policy}`);
  }
  if (payload.agent !== getAddress(opts.agent)) {
    return fail("WRONG_AGENT", `instruction is for agent ${payload.agent}`);
  }

  try {
    verifyMessage({
      chainId: opts.chainId,
      signer: opts.owner,
      data: canonical,
      signature: envelope.signature as MessageSignature,
      pqPublicKey: opts.ownerPqPublicKey,
      requirePq: true
    });
  } catch (error) {
    const detail =
      error && typeof error === "object" && "code" in error
        ? String((error as { code: unknown }).code)
        : error instanceof Error
          ? error.message
          : "signature verification failed";
    return fail("MESSAGE_SIGNATURE_INVALID", detail);
  }

  const instructionHash = hashInstruction(payload);
  const taskIdHash = hashTaskId(payload.taskId);
  const digest = computeInstructionDigest({
    evmChainId: opts.evmChainId,
    policy: payload.policy,
    agent: payload.agent,
    to: payload.recipient,
    amountWei: BigInt(payload.amountWei),
    taskIdHash,
    instructionHash
  });

  let onChainSignature: Uint8Array;
  try {
    onChainSignature = Uint8Array.from(Buffer.from(envelope.onChainPqSignature, "base64"));
  } catch {
    return fail("MALFORMED", "onChainPqSignature is not valid base64");
  }
  if (!pqVerify(opts.ownerPqPublicKey, hexToBytes(digest), onChainSignature)) {
    return fail(
      "ONCHAIN_PQ_SIGNATURE_INVALID",
      "the compact on-chain ML-DSA-87 signature does not verify for this exact spend"
    );
  }

  const now = opts.now ?? new Date();
  const issued = Date.parse(payload.issuedAt);
  const expires = Date.parse(payload.expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires)) {
    return fail("MALFORMED_TIME", "issuedAt/expiresAt must be ISO-8601 timestamps");
  }
  const skew = (opts.clockSkewSeconds ?? 60) * 1000;
  const maxTtl = (opts.maxTtlSeconds ?? 86_400) * 1000;
  if (issued > now.getTime() + skew) {
    return fail("NOT_YET_VALID", "the instruction was issued in the future");
  }
  if (expires <= now.getTime()) {
    return fail("EXPIRED", `the instruction expired at ${payload.expiresAt}`);
  }
  if (expires - issued > maxTtl) {
    return fail("TTL_TOO_LONG", `instruction lifetime ${(expires - issued) / 1000}s exceeds ${maxTtl / 1000}s`);
  }

  return {
    ok: true,
    code: "OK",
    detail: "hybrid owner signature and exact spend binding verified",
    payload,
    canonical,
    instructionHash,
    instructionDigest: digest,
    taskIdHash
  };
}

export function ownerPqPublicKeyHex(key: Uint8Array): Hex {
  return bytesToHex(key);
}

export function base64ToHex(value: string): Hex {
  return bytesToHex(Uint8Array.from(Buffer.from(value, "base64")));
}
