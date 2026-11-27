import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Abi, Address, Hex, PublicClient, WalletClient } from "viem";
import { QOREGUARD_POLICY_ABI } from "./policyAbi";

export interface PolicyArtifact {
  abi: Abi;
  bytecode: Hex;
}

export interface DeployResult {
  address: Address;
  txHash: Hex;
  blockNumber: number;
  explorerUrl: string;
}

const ARTIFACT_PATH = resolve(
  __dirname,
  "..",
  "artifacts",
  "contracts",
  "QoreGuardPolicy.sol",
  "QoreGuardPolicy.json"
);

export function loadPolicyArtifact(): PolicyArtifact {
  let raw: string;
  try {
    raw = readFileSync(ARTIFACT_PATH, "utf8");
  } catch {
    throw new Error(`Missing ${ARTIFACT_PATH}. Run "npm run compile" before deploying.`);
  }
  const parsed = JSON.parse(raw) as { abi: Abi; bytecode: Hex };
  if (!parsed.bytecode || parsed.bytecode === "0x") {
    throw new Error("QoreGuardPolicy artifact has no bytecode; run npm run compile");
  }
  return { abi: parsed.abi, bytecode: parsed.bytecode };
}

export async function deployPolicy(opts: {
  walletClient: WalletClient;
  publicClient: PublicClient;
  args: readonly [
    Address, // agent
    bigint, // expiresAt
    bigint, // perTxCap
    bigint, // dailyCap
    number, // maxTxsPerDay
    Address, // pqcVerify precompile (or mock)
    Address, // pqcKeyStatus precompile (or mock)
    boolean // requireOnChainPqc
  ];
  gasPrice?: bigint;
}): Promise<DeployResult> {
  const artifact = loadPolicyArtifact();
  const account = opts.walletClient.account;
  if (!account) throw new Error("deployPolicy needs a wallet account");

  const gasPrice = opts.gasPrice ?? (await opts.publicClient.getGasPrice().catch(() => 1_000_000_000n));
  const nonce = await opts.publicClient.getTransactionCount({ address: account.address, blockTag: "latest" });
  const hash = await opts.walletClient.deployContract({
    account,
    chain: opts.walletClient.chain,
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    args: opts.args as unknown as readonly unknown[],
    gasPrice: gasPrice > 0n ? gasPrice : 1_000_000_000n,
    nonce
  } as never);

  const receipt = await opts.publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) {
    throw new Error(`policy deployment failed in ${hash}`);
  }
  return {
    address: receipt.contractAddress,
    txHash: hash,
    blockNumber: Number(receipt.blockNumber),
    explorerUrl: `https://explore.qore.network/tx/${hash}`
  };
}

/** Assert at build time that the hand-written ABI covers every artifact entry. */
export function validateAbiAgainstArtifact(artifactAbi: readonly { type: string; name?: string }[]): void {
  const expected = new Set(
    QOREGUARD_POLICY_ABI.filter((item) => item.type === "function" || item.type === "event").map(
      (item) => `${item.type}:${item.name}`
    )
  );
  for (const item of artifactAbi) {
    if (item.type !== "function" && item.type !== "event") continue;
    const key = `${item.type}:${item.name}`;
    if (!expected.has(key)) throw new Error(`policy ABI drift: artifact has ${key}, src/policyAbi.ts does not`);
  }
}
