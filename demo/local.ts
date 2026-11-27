import "dotenv/config";
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  parseEther,
  toHex,
  type Address,
  type Hex
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { generateMnemonic, deriveUnifiedAccount } from "@qorechain/sdk";
import { QoreGuardAgent } from "../src/agent";
import { deployPolicy } from "../src/deploy";
import { EvmPolicyClient } from "../src/evmPolicyClient";
import { OwnerChannel } from "../src/messaging";
import { ReceiptLog, step } from "../src/receipts";
import { runScenario } from "../src/scenario";
import type { TxReceipt } from "../src/types";

const hre = require("hardhat") as {
  network: { provider: { request(args: { method: string; params?: unknown[] }): Promise<unknown> } };
};

const HARDHAT_CHAIN = defineChain({
  id: 31337,
  name: "Hardhat Local",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } }
});

async function main(): Promise<void> {
  step("QoreGuard local dry-run (real Solidity, in-process EVM, no testnet)");

  const mnemonic = process.env.QORE_LOCAL_MNEMONIC?.trim() || generateMnemonic();
  const owner = await deriveUnifiedAccount(mnemonic, 0);
  const agent = await deriveUnifiedAccount(mnemonic, 1);
  const vendor = await deriveUnifiedAccount(mnemonic, 2);
  const attacker = await deriveUnifiedAccount(mnemonic, 3);

  const transport = custom({
    async request({ method, params }: { method: string; params?: unknown }) {
      return hre.network.provider.request({ method, params: params as unknown[] });
    }
  });
  const publicClient = createPublicClient({ chain: HARDHAT_CHAIN, transport });
  const ownerWallet = createWalletClient({
    account: privateKeyToAccount(owner.privateKey as Hex),
    chain: HARDHAT_CHAIN,
    transport
  });
  const agentWallet = createWalletClient({
    account: privateKeyToAccount(agent.privateKey as Hex),
    chain: HARDHAT_CHAIN,
    transport
  });

  await hre.network.provider.request({
    method: "hardhat_setBalance",
    params: [owner.evm, toHex(parseEther("1000"))]
  });
  await hre.network.provider.request({
    method: "hardhat_setBalance",
    params: [agent.evm, toHex(parseEther("100"))]
  });
  await hre.network.provider.request({
    method: "hardhat_setBalance",
    params: [vendor.evm, toHex(parseEther("1"))]
  });

  const now = Math.floor(Date.now() / 1000);
  const perTxCap = parseEther("1");
  const dailyCap = parseEther("3");
  const expiry = now + 7 * 24 * 3600;

  step("Deploy QoreGuardPolicy to the in-process EVM");
  const deployed = await deployPolicy({
    walletClient: ownerWallet,
    publicClient,
    args: [
      agent.evm as Address,
      BigInt(expiry),
      perTxCap,
      dailyCap,
      5,
      "0x0000000000000000000000000000000000000000",
      "0x0000000000000000000000000000000000000000",
      false
    ]
  });
  console.log(`QoreGuardPolicy deployed at ${deployed.address} (tx ${deployed.txHash})`);

  const receipts = new ReceiptLog("local-dry-run", "local");
  const deployReceipt: TxReceipt = {
    schema: "qoreguard/receipt/v1",
    action: "deploy_policy",
    mode: "local",
    status: "success",
    txHash: deployed.txHash,
    blockNumber: deployed.blockNumber,
    from: owner.evm as Address,
    to: deployed.address,
    chainId: "qorechain-local",
    policy: deployed.address,
    timestamp: new Date().toISOString(),
    details: {
      owner: owner.evm,
      agent: agent.evm,
      vendor: vendor.evm,
      attacker: attacker.evm,
      perTxCapWei: perTxCap.toString(),
      dailyCapWei: dailyCap.toString(),
      maxTxsPerDay: 5,
      expiresAt: new Date(expiry * 1000).toISOString(),
      requireOnChainPqc: false,
      note: "local run uses the real contract; QoreChain pqcVerify/pqcKeyStatus precompiles are emulated only in unit tests"
    }
  };
  receipts.record(deployReceipt);

  const ownerPolicy = new EvmPolicyClient({
    publicClient,
    walletClient: ownerWallet,
    policyAddress: deployed.address,
    chainId: "qorechain-local",
    mode: "local"
  });
  const agentPolicy = new EvmPolicyClient({
    publicClient,
    walletClient: agentWallet,
    policyAddress: deployed.address,
    chainId: "qorechain-local",
    mode: "local"
  });

  const channel = new OwnerChannel({
    chainId: "qorechain-local",
    evmChainId: HARDHAT_CHAIN.id,
    owner,
    policy: deployed.address,
    agent: agent.evm as Address
  });
  const runtime = new QoreGuardAgent({
    policy: agentPolicy,
    chainId: "qorechain-local",
    evmChainId: HARDHAT_CHAIN.id,
    owner: owner.evm as Address,
    ownerSigner: owner.cosmos,
    agent: agent.evm as Address,
    ownerPqKeyProvider: async () => owner.pqc.publicKey
  });

  const result = await runScenario({
    policy: ownerPolicy,
    agentPolicy,
    channel,
    agent: runtime,
    vendor: vendor.evm as Address,
    receipts
  });

  step("Summary");
  console.log(JSON.stringify({ ...result, receipts: receipts.all().length }, null, 2));
  const path = receipts.write(process.env.QORE_RECEIPTS_PATH ?? "demo/receipts/local.json");
  console.log(`\nFull receipt log: ${path}`);
  console.log("Local dry-run complete.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
