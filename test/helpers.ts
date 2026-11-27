import { deriveUnifiedAccount, type UnifiedAccount } from "@qorechain/sdk";
import type { Address } from "viem";
import type { PolicySnapshot } from "../src/types";

/** Public BIP-39 test phrase. It holds no funds and is used only on local chains. */
export const TEST_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

export interface TestAccounts {
  owner: UnifiedAccount;
  agent: UnifiedAccount;
  vendor: UnifiedAccount;
  attacker: UnifiedAccount;
}

let cached: Promise<TestAccounts> | undefined;

export function testAccounts(): Promise<TestAccounts> {
  if (!cached) {
    cached = (async () => ({
      owner: await deriveUnifiedAccount(TEST_MNEMONIC, 0),
      agent: await deriveUnifiedAccount(TEST_MNEMONIC, 1),
      vendor: await deriveUnifiedAccount(TEST_MNEMONIC, 2),
      attacker: await deriveUnifiedAccount(TEST_MNEMONIC, 3)
    }))();
  }
  return cached;
}

export const POLICY_ADDRESS = "0x0000000000000000000000000000000000001001" as Address;
export const CHAIN_ID = "qorechain-diana";
export const EVM_CHAIN_ID = 9800;
export const NOW = 1_800_000_000;

export function snapshot(overrides: Partial<PolicySnapshot> = {}): PolicySnapshot {
  return {
    chainId: CHAIN_ID,
    policyAddress: POLICY_ADDRESS,
    owner: "0x00000000000000000000000000000000000000A1" as Address,
    agent: "0x00000000000000000000000000000000000000B2" as Address,
    paused: false,
    killed: false,
    expiresAt: NOW + 7 * 86_400,
    perTxCap: 10n ** 18n,
    dailyCap: 3n * 10n ** 18n,
    maxTxsPerDay: 5,
    dayStart: Math.floor(NOW / 86_400),
    spentToday: 0n,
    txsToday: 0,
    balanceWei: 10n * 10n ** 18n,
    spendCount: 0,
    allowed: {},
    usedInstructions: {},
    chainTimestamp: NOW,
    ...overrides
  };
}
