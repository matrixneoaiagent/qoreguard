import { describe, expect, it } from "vitest";
import { hexToBytes } from "viem";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  openEvmWindowMsg,
  signProofOfPossession
} from "@qorechain/sdk";
import { verifyHybridTx } from "@qorechain/qoresign";
import { CHAIN_ID, testAccounts } from "./helpers";

const FEE = { amount: [{ denom: "uqor", amount: "40000" }], gas: "400000" };

describe("QoreChain hybrid signer (offline)", () => {
  it("signs a scoped EVM window with secp256k1 + ML-DSA-87 and verifies both", async () => {
    const { owner } = await testAccounts();
    const message = openEvmWindowMsg({
      sender: owner.cosmos,
      blocks: 600,
      maxTxs: 3,
      maxValue: "2000000",
      allowedTargets: ["0x0000000000000000000000000000000000001001"]
    });
    const signer = new EthNativeSigner(owner, {
      rest: "https://api-testnet.qore.host",
      signMode: "hybrid"
    });
    const signed = signer.sign({
      chainId: CHAIN_ID,
      accountNumber: 123n,
      sequence: 4n,
      messages: [message],
      fee: FEE,
      signBytesVersion: "v2"
    });
    expect(signed.txRawBytes.length).toBeGreaterThan(4000);

    const verified = verifyHybridTx({
      txBytes: signed.txRawBytes,
      chainId: CHAIN_ID,
      accountNumber: 123n,
      classicalKeyType: "eth_secp256k1",
      classicalPublicKey: hexToBytes(owner.publicKey as `0x${string}`),
      pqPublicKey: owner.pqc.publicKey
    });
    expect(verified.valid).toBe(true);
    expect(verified.classical).toBe(true);
    expect(verified.pq?.valid).toBe(true);
    expect(verified.pq?.signBytesVersion).toBe("v2");
  });

  it("builds a classical bootstrap registration carrying a proof of possession", async () => {
    const { owner } = await testAccounts();
    const proof = signProofOfPossession({
      chainId: CHAIN_ID,
      account: owner.cosmos,
      keypair: owner.pqc
    });
    expect(proof.length).toBe(4627);

    const message = buildRegisterPqcKeyMsg(owner.cosmos, {
      pqcKeypair: owner.pqc,
      ecdsaPubkey: hexToBytes(owner.publicKey as `0x${string}`),
      keyType: "hybrid",
      proofOfPossession: proof
    });
    const signer = new EthNativeSigner(owner, {
      rest: "https://api-testnet.qore.host",
      signMode: "classical"
    });
    const signed = signer.sign({
      chainId: CHAIN_ID,
      accountNumber: 123n,
      sequence: 4n,
      messages: [message],
      fee: { amount: [{ denom: "uqor", amount: "60000" }], gas: "600000" },
      signBytesVersion: "v2"
    });
    const verified = verifyHybridTx({
      txBytes: signed.txRawBytes,
      chainId: CHAIN_ID,
      accountNumber: 123n,
      classicalKeyType: "eth_secp256k1",
      classicalPublicKey: hexToBytes(owner.publicKey as `0x${string}`)
    });
    expect(verified.valid).toBe(true);
    expect(verified.pq).toBeUndefined();
  });

  it("rejects a duplicate or oversized window target list", async () => {
    const { owner } = await testAccounts();
    expect(() =>
      openEvmWindowMsg({
        sender: owner.cosmos,
        blocks: 10,
        maxTxs: 1,
        maxValue: "1",
        allowedTargets: [
          "0x0000000000000000000000000000000000001001",
          "0x0000000000000000000000000000000000001001"
        ]
      })
    ).toThrow();
    expect(() =>
      openEvmWindowMsg({
        sender: owner.cosmos,
        blocks: 10,
        maxTxs: 1,
        maxValue: "1",
        allowedTargets: Array.from(
          { length: 17 },
          (_, index) => `0x${(index + 1).toString(16).padStart(40, "0")}`
        ) as `0x${string}`[]
      })
    ).toThrow();
  });
});
