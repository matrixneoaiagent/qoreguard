/**
 * Read-only preflight for the testnet demo. It never signs or broadcasts.
 * Run: npm run doctor
 */
import "dotenv/config";
import { deriveUnifiedAccount } from "@qorechain/sdk";
import { QoreAccount, QORE_TESTNET, envMnemonic } from "../src/qore";

async function main(): Promise<void> {
  const ownerMnemonic = envMnemonic("QORE_OWNER_MNEMONIC");
  const agentMnemonic = process.env.QORE_AGENT_MNEMONIC?.trim() || undefined;
  const network = {
    ...QORE_TESTNET,
    endpoints: {
      rest: process.env.QORE_REST?.trim() || QORE_TESTNET.endpoints.rest,
      rpc: process.env.QORE_RPC?.trim() || QORE_TESTNET.endpoints.rpc,
      evmRpc: process.env.QORE_EVM_RPC?.trim() || QORE_TESTNET.endpoints.evmRpc
    }
  };
  const owner = await QoreAccount.fromMnemonic(ownerMnemonic, 0, network);
  const agent = agentMnemonic
    ? await QoreAccount.fromMnemonic(agentMnemonic, 0, network)
    : await QoreAccount.fromMnemonic(ownerMnemonic, 1, network);
  const vendor = await deriveUnifiedAccount(ownerMnemonic, 2);

  console.log("QoreGuard doctor — read-only\n");
  console.log(`Chain        ${network.chainId} (EVM ${network.evmChainId})`);
  console.log(`REST         ${network.endpoints.rest}`);
  console.log(`Owner        ${owner.cosmos}  ${owner.evm}`);
  console.log(`Agent        ${agent.cosmos}  ${agent.evm}`);
  console.log(`Vendor       ${vendor.evm} (allowlisted recipient)`);

  const [ownerBalance, agentBalance] = await Promise.all([
    owner.nativeBalanceUqor().catch((error) => `error: ${error}`),
    agent.nativeBalanceUqor().catch((error) => `error: ${error}`)
  ]);
  console.log(`\nOwner balance ${typeof ownerBalance === "bigint" ? `${Number(ownerBalance) / 1e6} QOR` : ownerBalance}`);
  console.log(`Agent balance ${typeof agentBalance === "bigint" ? `${Number(agentBalance) / 1e6} QOR` : agentBalance}`);

  for (const [label, account] of [
    ["owner", owner],
    ["agent", agent]
  ] as const) {
    try {
      const status = await account.pqcStatus();
      console.log(
        `\n${label} PQC: registered=${status.registered} algorithm=${status.algorithmId ?? "?"} ` +
          `possessionProven=${status.possessionProven ?? "unknown"}`
      );
    } catch (error) {
      console.log(`\n${label} PQC status unreadable: ${error instanceof Error ? error.message : error}`);
    }
    try {
      const window = await account.window();
      console.log(
        `${label} window: found=${window.found} live=${window.live} ` +
          `remainingTxs=${window.remainingTxs ?? "?"} remainingValue=${window.remainingValue ?? "?"} ` +
          `targets=${JSON.stringify(window.allowedTargets ?? [])}`
      );
    } catch (error) {
      console.log(`${label} window unreadable: ${error instanceof Error ? error.message : error}`);
    }
  }

  try {
    const response = await fetch(`${network.endpoints.rest}/cosmos/evm/vm/v1/params`);
    const body = (await response.json()) as { params?: { active_static_precompiles?: string[] } };
    const active = body.params?.active_static_precompiles ?? [];
    const lower = active.map((address) => address.toLowerCase());
    console.log(`\nActive EVM precompiles: ${active.length ? active.join(", ") : "(none)"}`);
    console.log(`pqcVerify (0x…0a01) active:     ${lower.includes("0x0000000000000000000000000000000000000a01")}`);
    console.log(`pqcKeyStatus (0x…0a02) active:  ${lower.includes("0x0000000000000000000000000000000000000a02")}`);
    if ((process.env.QORE_REQUIRE_ONCHAIN_PQC ?? "true") !== "false" && active.length === 0) {
      console.log("WARNING: QORE_REQUIRE_ONCHAIN_PQC is true but the precompile list is empty.");
    }
  } catch (error) {
    console.log(`\nPrecompile list unreadable: ${error instanceof Error ? error.message : error}`);
  }

  if (typeof ownerBalance === "bigint" && ownerBalance < 4_000_000n) {
    console.log(`\nFUND THE OWNER from https://dashboard.qorechain.io/faucet (100 test QOR / 24h).`);
    process.exitCode = 1;
  }
  if (typeof agentBalance === "bigint" && agentBalance === 0n) {
    console.log("Agent has no QOR yet; the demo sends it native gas in step 6.");
  }
  console.log("\nDoctor complete. Nothing was signed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
