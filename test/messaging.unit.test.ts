import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { OwnerChannel, stableStringify, verifyInstruction } from "../src/messaging";
import { POLICY_ADDRESS, CHAIN_ID, EVM_CHAIN_ID, testAccounts } from "./helpers";

async function fixture() {
  const { owner, agent, attacker } = await testAccounts();
  const channel = new OwnerChannel({
    chainId: CHAIN_ID,
    evmChainId: EVM_CHAIN_ID,
    owner,
    policy: POLICY_ADDRESS,
    agent: agent.evm as `0x${string}`
  });
  const verifyOpts = {
    chainId: CHAIN_ID,
    evmChainId: EVM_CHAIN_ID,
    policy: POLICY_ADDRESS,
    agent: agent.evm as `0x${string}`,
    owner: owner.cosmos,
    ownerPqPublicKey: owner.pqc.publicKey
  };
  return { owner, agent, attacker, channel, verifyOpts };
}

describe("authenticated owner messaging", () => {
  it("accepts a hybrid-signed instruction for this exact policy and agent", async () => {
    const { agent, channel, verifyOpts } = await fixture();
    const envelope = channel.issue({
      taskId: "invoice-1",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "test payment"
    });
    const verified = verifyInstruction(envelope, verifyOpts);
    expect(verified.ok).toBe(true);
    expect(verified.code).toBe("OK");
    expect(verified.instructionHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(verified.instructionDigest).toMatch(/^0x[0-9a-f]{64}$/);
    expect(envelope.signature.signatureType).toBe("ml-dsa-87-hybrid");
    expect(envelope.signature.pq?.signature).toBeTruthy();
    expect(envelope.onChainPqSignature.length).toBeGreaterThan(100);
  });

  it("refuses an unsigned free-text task", async () => {
    const { verifyOpts } = await fixture();
    const verified = verifyInstruction(undefined, verifyOpts);
    expect(verified.ok).toBe(false);
    expect(verified.code).toBe("UNSIGNED");
  });

  it("refuses an instruction signed by a different key", async () => {
    const { attacker, agent, verifyOpts } = await fixture();
    const attackerChannel = new OwnerChannel({
      chainId: CHAIN_ID,
      evmChainId: EVM_CHAIN_ID,
      owner: attacker,
      policy: POLICY_ADDRESS,
      agent: agent.evm as `0x${string}`
    });
    const envelope = attackerChannel.issue({
      taskId: "forged",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "forged"
    });
    const verified = verifyInstruction(envelope, verifyOpts);
    expect(verified.ok).toBe(false);
    expect(verified.code).toBe("WRONG_SIGNER");
  });

  it("detects a tampered amount, recipient or task", async () => {
    const { agent, channel, verifyOpts } = await fixture();
    const envelope = channel.issue({
      taskId: "invoice-1",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "test payment"
    });
    const tampered = {
      ...envelope,
      payload: { ...envelope.payload, amountWei: "999999999999999999999" }
    };
    const verified = verifyInstruction(tampered, verifyOpts);
    expect(verified.ok).toBe(false);
    expect(verified.code).toBe("MESSAGE_SIGNATURE_INVALID");
  });

  it("detects a modified compact on-chain PQ signature", async () => {
    const { agent, channel, verifyOpts } = await fixture();
    const envelope = channel.issue({
      taskId: "invoice-1",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "test payment"
    });
    const bytes = Buffer.from(envelope.onChainPqSignature, "base64");
    bytes[10] = bytes[10]! ^ 0xff;
    const verified = verifyInstruction(
      { ...envelope, onChainPqSignature: bytes.toString("base64") },
      verifyOpts
    );
    expect(verified.ok).toBe(false);
    expect(verified.code).toBe("ONCHAIN_PQ_SIGNATURE_INVALID");
  });

  it("refuses a classical-only signature", async () => {
    const { agent, channel, verifyOpts } = await fixture();
    const envelope = channel.issue({
      taskId: "invoice-1",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "test payment"
    });
    const { pq: _pq, ...classical } = envelope.signature;
    const verified = verifyInstruction({ ...envelope, signature: classical as never }, verifyOpts);
    expect(verified.ok).toBe(false);
    expect(verified.code).toBe("CLASSICAL_ONLY");
  });

  it("binds the instruction to policy, agent and chain", async () => {
    const { agent, channel, verifyOpts } = await fixture();
    const envelope = channel.issue({
      taskId: "invoice-1",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "test payment"
    });
    expect(verifyInstruction(envelope, { ...verifyOpts, policy: getAddress("0x0000000000000000000000000000000000002002") }).code).toBe(
      "WRONG_POLICY"
    );
    expect(verifyInstruction(envelope, { ...verifyOpts, agent: getAddress("0x0000000000000000000000000000000000003003") }).code).toBe(
      "WRONG_AGENT"
    );
    expect(verifyInstruction(envelope, { ...verifyOpts, chainId: "qorechain-other" }).code).toBe("WRONG_CHAIN");
  });

  it("expires instructions and caps their lifetime", async () => {
    const { agent, channel, verifyOpts } = await fixture();
    const expired = channel.issue({
      taskId: "expired",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "expired",
      issuedAt: new Date(Date.now() - 7200_000),
      expiresInSeconds: 60
    });
    expect(verifyInstruction(expired, verifyOpts).code).toBe("EXPIRED");

    const longLived = channel.issue({
      taskId: "too-long",
      recipient: agent.evm as `0x${string}`,
      amountWei: 500n,
      purpose: "too long",
      expiresInSeconds: 90_000
    });
    expect(verifyInstruction(longLived, verifyOpts).code).toBe("TTL_TOO_LONG");
  });

  it("canonicalises JSON deterministically", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
});
