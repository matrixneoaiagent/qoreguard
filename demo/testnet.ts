import "dotenv/config";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseEther,
  parseUnits,
  type Address,
  type Hex
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { qorechainTestnet } from "@qorechain/evm";
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { QoreGuardAgent } from "../src/agent";
import { deployPolicy } from "../src/deploy";
import { EvmPolicyClient } from "../src/evmPolicyClient";
import { OwnerChannel } from "../src/messaging";
import { QoreAccount, QORE_TESTNET, envMnemonic } from "../src/qore";
import { ReceiptLog, step } from "../src/receipts";
import { runScenario } from "../src/scenario";
import type { TxReceipt } from "../src/types";

const PQC_VERIFY = "0x0000000000000000000000000000000000000a01" as Address;
const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02" as Address;

async function main(): Promise<void> {
  step("QoreGuard testnet demo — QoreChain diana (EVM 9800)");
  const rest = process.env.QORE_REST?.trim() || QORE_TESTNET.endpoints.rest;
  const rpc = process.env.QORE_RPC?.trim() || QORE_TESTNET.endpoints.rpc;
  const evmRpc = process.env.QORE_EVM_RPC?.trim() || QORE_TESTNET.endpoints.evmRpc;
  const network = {
    ...QORE_TESTNET,
    endpoints: { rest, rpc, evmRpc }
  };

  const ownerMnemonic = envMnemonic("QORE_OWNER_MNEMONIC");
  const agentMnemonic = process.env.QORE_AGENT_MNEMONIC?.trim() || undefined;
  const owner = await QoreAccount.fromMnemonic(ownerMnemonic, 0, network);
  const agent = agentMnemonic
    ? await QoreAccount.fromMnemonic(agentMnemonic, 0, network)
    : await QoreAccount.fromMnemonic(ownerMnemonic, 1, network);
  const vendor = await deriveUnifiedAccount(ownerMnemonic, 2);

  console.log(`Owner : ${owner.evm}  (${owner.cosmos})`);
  console.log(`Agent : ${agent.evm}  (${agent.cosmos})`);
  console.log(`Vendor: ${vendor.evm}`);
  console.log(`Network: ${network.chainId} · EVM ${network.evmChainId}`);

  const ownerBalance = await owner.nativeBalanceUqor();
  console.log(`Owner balance: ${Number(ownerBalance) / 1e6} QOR`);
  if (ownerBalance < parseUnits("8", 6)) {
    throw new Error(
      `Owner ${owner.cosmos} has ${ownerBalance} uqor. Fund it from https://dashboard.qorechain.io/faucet (100 test QOR / 24h) and rerun; the demo funds the policy with 5 QOR and sends the agent 1 QOR, plus fees.`
    );
  }

  const receipts = new ReceiptLog("qorechain-testnet", "testnet");

  step("1. Register the owner's ML-DSA-87 key (classical bootstrap, idempotent)");
  const ownerReg = await owner.registerPqcIfNeeded();
  receipts.record(
    nativeReceipt({
      action: ownerReg.alreadyRegistered ? "pqc_already_registered" : "register_pqc_key",
      result: ownerReg.txHash
        ? { txHash: ownerReg.txHash, explorerUrl: explorer(ownerReg.txHash) }
        : undefined,
      from: owner.evm as Address,
      policy: undefined,
      details: {
        account: owner.cosmos,
        evmAddress: owner.evm,
        pqPublicKeyHex: owner.pqPublicKeyHex,
        proofOfPossession: true
      }
    })
  );

  step("2. Owner opens an unscoped deploy window (contract creation needs it)");
  const deployWindow = await owner.openEvmWindow({
    blocks: 600,
    maxTxs: 4,
    maxValueUqor: parseUnits("2", 6)
  });
  receipts.record(nativeReceipt({ action: "open_deploy_window", result: deployWindow, from: owner.evm as Address }));

  step("3. Deploy the policy contract with on-chain ML-DSA-87 verification");
  const publicClient = createPublicClient({ chain: qorechainTestnet, transport: http(evmRpc) });
  const ownerWallet = createWalletClient({
    account: privateKeyToAccount(owner.account.privateKey as Hex),
    chain: qorechainTestnet,
    transport: http(evmRpc)
  });
  const agentWallet = createWalletClient({
    account: privateKeyToAccount(agent.account.privateKey as Hex),
    chain: qorechainTestnet,
    transport: http(evmRpc)
  });

  const perTxCap = parseEther(process.env.QORE_POLICY_PER_TX_QOR ?? "1");
  const dailyCap = parseEther(process.env.QORE_POLICY_DAILY_QOR ?? "3");
  const maxTxsPerDay = Number(process.env.QORE_POLICY_MAX_TX_PER_DAY ?? "5");
  const expiryDays = Number(process.env.QORE_POLICY_EXPIRY_DAYS ?? "7");
  const expiry = Math.floor(Date.now() / 1000) + expiryDays * 24 * 3600;
  const requireOnChainPqc = (process.env.QORE_REQUIRE_ONCHAIN_PQC ?? "true") !== "false";
  const ownerWindowBlocks = Number(process.env.QORE_OWNER_WINDOW_BLOCKS ?? "1200");
  const ownerWindowMaxTxs = Number(process.env.QORE_OWNER_WINDOW_MAX_TXS ?? "20");
  const ownerWindowMaxValue = parseUnits(process.env.QORE_OWNER_WINDOW_MAX_VALUE_QOR ?? "20", 6);
  const agentWindowBlocks = Number(process.env.QORE_AGENT_WINDOW_BLOCKS ?? "1200");
  const agentWindowMaxTxs = Number(process.env.QORE_AGENT_WINDOW_MAX_TXS ?? "10");
  const agentWindowMaxValue = parseUnits(process.env.QORE_AGENT_WINDOW_MAX_VALUE_QOR ?? "2", 6);

  const deployed = await deployPolicy({
    walletClient: ownerWallet,
    publicClient,
    args: [
      agent.evm as Address,
      BigInt(expiry),
      perTxCap,
      dailyCap,
      maxTxsPerDay,
      requireOnChainPqc ? PQC_VERIFY : ("0x0000000000000000000000000000000000000000" as Address),
      requireOnChainPqc ? PQC_KEY_STATUS : ("0x0000000000000000000000000000000000000000" as Address),
      requireOnChainPqc
    ]
  });
  console.log(`QoreGuardPolicy: ${deployed.address} (tx ${deployed.txHash})`);
  receipts.record({
    schema: "qoreguard/receipt/v1",
    action: "deploy_policy",
    mode: "testnet",
    status: "success",
    txHash: deployed.txHash,
    blockNumber: deployed.blockNumber,
    from: owner.evm as Address,
    to: deployed.address,
    chainId: network.chainId,
    policy: deployed.address,
    explorerUrl: deployed.explorerUrl,
    timestamp: new Date().toISOString(),
    details: {
      owner: owner.evm,
      agent: agent.evm,
      vendor: vendor.evm,
      perTxCapWei: perTxCap.toString(),
      dailyCapWei: dailyCap.toString(),
      maxTxsPerDay,
      expiresAt: new Date(expiry * 1000).toISOString(),
      requireOnChainPqc,
      pqcVerify: requireOnChainPqc ? PQC_VERIFY : null,
      pqcKeyStatus: requireOnChainPqc ? PQC_KEY_STATUS : null
    }
  });

  step("4. Owner replaces the deploy window with a policy-scoped window");
  const ownerWindow = await owner.openEvmWindow({
    blocks: ownerWindowBlocks,
    maxTxs: ownerWindowMaxTxs,
    maxValueUqor: ownerWindowMaxValue,
    allowedTargets: [deployed.address]
  });
  receipts.record(nativeReceipt({ action: "open_owner_scoped_window", result: ownerWindow, from: owner.evm as Address }));

  const ownerPolicy = new EvmPolicyClient({
    publicClient,
    walletClient: ownerWallet,
    policyAddress: deployed.address,
    chainId: network.chainId,
    mode: "testnet"
  });

  step("5. Owner allowlists the vendor and funds the policy");
  const allow = await ownerPolicy.setAllowedRecipient(vendor.evm as Address, true);
  receipts.record(allow);
  const fund = await ownerPolicy.fund(parseEther(process.env.QORE_POLICY_FUND_QOR ?? "5"));
  receipts.record(fund);

  step("6. Owner sends the agent native gas (hybrid-signed bank send)");
  const gasSend = await owner.sendNative(agent.cosmos, parseUnits(process.env.QORE_AGENT_GAS_QOR ?? "1", 6));
  receipts.record(nativeReceipt({ action: "fund_agent_gas", result: gasSend, from: owner.evm as Address }));

  step("7. Register the agent's ML-DSA-87 key and open its scoped EVM window");
  const agentReg = await agent.registerPqcIfNeeded();
  receipts.record(
    nativeReceipt({
      action: agentReg.alreadyRegistered ? "pqc_already_registered" : "register_pqc_key",
      result: agentReg.txHash
        ? { txHash: agentReg.txHash, explorerUrl: explorer(agentReg.txHash) }
        : undefined,
      from: agent.evm as Address,
      details: { account: agent.cosmos, pqPublicKeyHex: agent.pqPublicKeyHex, proofOfPossession: true }
    })
  );
  const agentWindow = await agent.openEvmWindow({
    blocks: agentWindowBlocks,
    maxTxs: agentWindowMaxTxs,
    maxValueUqor: agentWindowMaxValue,
    allowedTargets: [deployed.address]
  });
  receipts.record(nativeReceipt({ action: "open_agent_scoped_window", result: agentWindow, from: agent.evm as Address }));

  const ownerWindowState = await owner.window();
  const agentWindowState = await agent.window();
  console.log(
    `Owner window live=${ownerWindowState.live} targets=${JSON.stringify(ownerWindowState.allowedTargets)} ` +
      `txs=${ownerWindowState.remainingTxs} value=${ownerWindowState.remainingValue}`
  );
  console.log(
    `Agent window live=${agentWindowState.live} targets=${JSON.stringify(agentWindowState.allowedTargets)} ` +
      `txs=${agentWindowState.remainingTxs} value=${agentWindowState.remainingValue}`
  );

  const ownerPqKey = await owner.requireRegisteredPqKey();
  const agentPolicy = new EvmPolicyClient({
    publicClient,
    walletClient: agentWallet,
    policyAddress: deployed.address,
    chainId: network.chainId,
    mode: "testnet"
  });
  const channel = new OwnerChannel({
    chainId: network.chainId,
    evmChainId: network.evmChainId,
    owner: owner.account,
    policy: deployed.address,
    agent: agent.evm as Address
  });
  const runtime = new QoreGuardAgent({
    policy: agentPolicy,
    chainId: network.chainId,
    evmChainId: network.evmChainId,
    owner: owner.evm as Address,
    ownerSigner: owner.cosmos,
    agent: agent.evm as Address,
    ownerPqKeyProvider: async () => ownerPqKey
  });

  await runScenario({
    policy: ownerPolicy,
    agentPolicy,
    channel,
    agent: runtime,
    vendor: vendor.evm as Address,
    receipts
  });

  step("Summary");
  const summaryPath = receipts.write(
    process.env.QORE_RECEIPTS_PATH ?? `demo/receipts/testnet-${Date.now()}.json`
  );
  console.log(`Full receipt log: ${summaryPath}`);
  console.log("\nSubmission addresses:");
  console.log(
    JSON.stringify(
      {
        chainId: network.chainId,
        evmChainId: network.evmChainId,
        owner: owner.cosmos,
        ownerEvm: owner.evm,
        agent: agent.cosmos,
        agentEvm: agent.evm,
        policy: deployed.address,
        deployTx: deployed.txHash,
        deployExplorer: deployed.explorerUrl,
        receipts: summaryPath
      },
      null,
      2
    )
  );
  console.log("\nQoreGuard testnet demo complete.");
}

function explorer(txHash: string): string {
  return `https://explore.qore.network/tx/${txHash}`;
}

function nativeReceipt(opts: {
  action: string;
  result?: { txHash: string; explorerUrl?: string };
  from: Address;
  policy?: Address;
  details?: Record<string, unknown>;
}): TxReceipt {
  return {
    schema: "qoreguard/receipt/v1",
    action: opts.action,
    mode: "testnet",
    status: "success",
    txHash: opts.result?.txHash as Hex | undefined,
    from: opts.from,
    chainId: QORE_TESTNET.chainId,
    policy: opts.policy,
    explorerUrl: opts.result?.explorerUrl ?? (opts.result ? explorer(opts.result.txHash) : undefined),
    timestamp: new Date().toISOString(),
    details: opts.details
  };
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
