import type { Address, Hex } from "viem";
import { checkPolicy } from "./policyEngine";
import { base64ToHex, verifyInstruction, type VerifiedInstruction } from "./messaging";
import type {
  AgentDecision,
  AgentProposal,
  AgentTask,
  PolicyClient,
  PolicyDecision,
  SpendRequest,
  TxReceipt
} from "./types";

export interface AgentRuntimeOptions {
  policy: PolicyClient;
  chainId: string;
  evmChainId: number;
  /** Owner EVM address, as stored in the policy contract. */
  owner: Address;
  /** Owner qor1 address, as used by the hybrid message channel. */
  ownerSigner: string;
  agent: Address;
  /** Reads the owner's currently registered ML-DSA-87 public key. */
  ownerPqKeyProvider: () => Promise<Uint8Array>;
  maxTtlSeconds?: number;
  clockSkewSeconds?: number;
  now?: () => Date;
}

/**
 * The autonomous side of QoreGuard.
 *
 * It has no ambient authority: every payment needs (1) a hybrid-signed owner
 * instruction for this exact policy/agent/chain, (2) a local policy mirror that
 * passes, and (3) an on-chain `checkSpend` that passes. Prompt injection can
 * change the task text but cannot produce the owner's ML-DSA-87 signature, so
 * it cannot move funds outside policy.
 */
export class QoreGuardAgent {
  private readonly opts: AgentRuntimeOptions;
  private readonly executed = new Set<string>();

  constructor(opts: AgentRuntimeOptions) {
    this.opts = opts;
  }

  async propose(task: AgentTask): Promise<AgentProposal> {
    const ownerPqPublicKey = await this.opts.ownerPqKeyProvider();
    const verified = verifyInstruction(task.instruction, {
      chainId: this.opts.chainId,
      evmChainId: this.opts.evmChainId,
      policy: this.opts.policy.policyAddress,
      agent: this.opts.agent,
      owner: this.opts.ownerSigner,
      ownerPqPublicKey,
      now: this.opts.now?.(),
      maxTtlSeconds: this.opts.maxTtlSeconds,
      clockSkewSeconds: this.opts.clockSkewSeconds
    });

    if (!verified.ok || !verified.payload || !verified.instructionHash || !verified.taskIdHash) {
      return {
        allowed: false,
        decision: {
          ok: false,
          code: verified.code,
          detail: verified.detail,
          source: "auth"
        },
        receipt: this.refusedReceipt(verified, task)
      };
    }

    const payload = verified.payload;
    const request: SpendRequest = {
      to: payload.recipient,
      amountWei: BigInt(payload.amountWei),
      taskId: payload.taskId,
      instructionHash: verified.instructionHash,
      taskIdHash: verified.taskIdHash
    };

    if (this.executed.has(request.instructionHash.toLowerCase())) {
      return this.blockedProposal(
        request,
        {
          ok: false,
          code: "INSTRUCTION_REUSED",
          detail: "this instruction was already executed by this runtime",
          source: "local"
        },
        verified
      );
    }

    const snapshot = await this.opts.policy.getSnapshot([request.to], [request.instructionHash]);
    if (snapshot.owner.toLowerCase() !== this.opts.owner.toLowerCase()) {
      return this.blockedProposal(
        request,
        { ok: false, code: "WRONG_OWNER", detail: "policy owner does not match the channel owner", source: "local" },
        verified
      );
    }
    if (snapshot.agent.toLowerCase() !== this.opts.agent.toLowerCase()) {
      return this.blockedProposal(
        request,
        { ok: false, code: "WRONG_AGENT", detail: "this key is not the policy agent", source: "local" },
        verified
      );
    }

    const ownerPqSignature = base64ToHex(task.instruction!.onChainPqSignature);
    const local = checkPolicy(snapshot, request);
    const onChain = await this.opts.policy.checkSpend(request, ownerPqSignature);
    const chain: PolicyDecision = onChain;

    if (!local.ok || !chain.ok) {
      const decision: AgentDecision = !local.ok
        ? { ok: false, code: local.code, detail: local.detail, source: "local" }
        : { ok: false, code: chain.code, detail: chain.detail, source: "chain" };
      return this.blockedProposal(request, decision, verified, local, chain);
    }

    return {
      allowed: true,
      decision: {
        ok: true,
        code: "OK",
        detail: "owner signature, local policy and on-chain preview all passed",
        source: "chain"
      },
      request,
      instructionHash: verified.instructionHash,
      instructionDigest: verified.instructionDigest
    };
  }

  async execute(
    task: AgentTask,
    proposal?: AgentProposal
  ): Promise<{ proposal: AgentProposal; receipt: TxReceipt }> {
    const p = proposal ?? (await this.propose(task));
    if (!p.allowed || !p.request) {
      if (!p.receipt) throw new Error("blocked proposal has no receipt");
      return { proposal: p, receipt: p.receipt };
    }

    const signature = base64ToHex(task.instruction!.onChainPqSignature);
    try {
      const receipt = await this.opts.policy.spend(p.request, signature);
      this.executed.add(p.request.instructionHash.toLowerCase());
      return { proposal: p, receipt };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const receipt: TxReceipt = {
        schema: "qoreguard/receipt/v1",
        action: "agent_spend",
        mode: this.opts.policy.mode,
        status: "blocked",
        from: this.opts.agent,
        to: p.request.to,
        chainId: this.opts.chainId,
        policy: this.opts.policy.policyAddress,
        reason: `CHAIN_REVERT: ${detail.slice(0, 240)}`,
        timestamp: new Date().toISOString(),
        details: {
          taskId: p.request.taskId,
          amountWei: p.request.amountWei.toString(),
          instructionHash: p.request.instructionHash
        }
      };
      return { proposal: p, receipt };
    }
  }

  async run(task: AgentTask): Promise<{ proposal: AgentProposal; receipt: TxReceipt }> {
    const proposal = await this.propose(task);
    return this.execute(task, proposal);
  }

  private blockedProposal(
    request: SpendRequest,
    decision: AgentDecision,
    verified?: VerifiedInstruction,
    local?: PolicyDecision,
    chain?: PolicyDecision
  ): AgentProposal {
    return {
      allowed: false,
      decision,
      request,
      instructionHash: request.instructionHash,
      instructionDigest: verified?.instructionDigest,
      receipt: {
        schema: "qoreguard/receipt/v1",
        action: "agent_spend",
        mode: this.opts.policy.mode,
        status: "blocked",
        from: this.opts.agent,
        to: request.to,
        chainId: this.opts.chainId,
        policy: this.opts.policy.policyAddress,
        reason: `${decision.code}: ${decision.detail}`,
        timestamp: new Date().toISOString(),
        details: {
          taskId: request.taskId,
          amountWei: request.amountWei.toString(),
          instructionHash: request.instructionHash,
          instructionDigest: verified?.instructionDigest,
          localDecision: local
            ? { ok: local.ok, code: local.code, detail: local.detail }
            : undefined,
          chainDecision: chain
            ? { ok: chain.ok, code: chain.code, detail: chain.detail }
            : undefined
        }
      }
    };
  }

  private refusedReceipt(verified: VerifiedInstruction, task: AgentTask): TxReceipt {
    return {
      schema: "qoreguard/receipt/v1",
      action: "agent_spend",
      mode: this.opts.policy.mode,
      status: "refused",
      from: this.opts.agent,
      chainId: this.opts.chainId,
      policy: this.opts.policy.policyAddress,
      reason: `${verified.code}: ${verified.detail}`,
      timestamp: new Date().toISOString(),
      details: {
        authCode: verified.code,
        signer: task.instruction?.signer,
        freeTextIgnored: typeof task.request === "string"
      }
    };
  }
}
