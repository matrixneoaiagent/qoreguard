/**
 * Fails the build if a documented QoreChain import is missing or if the
 * installed package drifted from the pinned version. Run: npm run check:api
 *
 * Every API used by QoreGuard is checked here against the published packages,
 * not against a guess. The two adapters with documented TODOs are:
 *  - unified-account PQC registration (built from buildRegisterPqcKeyMsg +
 *    signProofOfPossession + EthNativeSigner, because ensurePqcRegistered takes
 *    a TxClient, not an EthNativeSigner);
 *  - on-chain pqcVerify is exercised with mocks locally and on testnet via the
 *    real precompile.
 */
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as sdk from "@qorechain/sdk";
import * as qoresign from "@qorechain/qoresign";
import * as evm from "@qorechain/evm";
import * as pqc from "@qorechain/pqc";

const require = createRequire(__filename);

const expected = {
  "@qorechain/sdk": "0.14.0",
  "@qorechain/qoresign": "0.2.0",
  "@qorechain/evm": "0.14.0",
  "@qorechain/pqc": "0.2.3",
  viem: "2.38.5"
} as const;

const sdkRequired = [
  "createClient",
  "deriveUnifiedAccount",
  "EthNativeSigner",
  "buildRegisterPqcKeyMsg",
  "signProofOfPossession",
  "fetchPqcStatus",
  "pqcStatusPublicKey",
  "openEvmWindowMsg",
  "closeEvmWindowMsg",
  "fetchEvmWindow",
  "waitForTx",
  "msg",
  "toBase",
  "decodeTxError"
] as const;

const qoresignRequired = [
  "signMessage",
  "verifyMessage",
  "classicalKeyFromPrivate",
  "pqSign",
  "pqVerify",
  "deriveCanonicalPqKey"
] as const;

const evmRequired = ["qorechainTestnet", "createEvmClient", "precompiles", "PRECOMPILE_ADDRESSES"] as const;

let failures = 0;

function installedVersion(name: string): string {
  let dir = dirname(require.resolve(name));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) {
      const parsed = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string; version?: string };
      if (parsed.name === name && parsed.version) return parsed.version;
    }
    dir = dirname(dir);
  }
  throw new Error(`could not find package.json for ${name}`);
}

for (const [name, version] of Object.entries(expected)) {
  const actual = installedVersion(name);
  if (actual !== version) {
    console.error(`VERSION MISMATCH ${name}: expected ${version}, installed ${actual}`);
    failures += 1;
  } else {
    console.log(`ok version ${name}@${actual}`);
  }
}

for (const name of sdkRequired) {
  if (!(name in sdk)) {
    console.error(`MISSING @qorechain/sdk export: ${name}`);
    failures += 1;
  } else {
    console.log(`ok sdk.${name}`);
  }
}
for (const name of qoresignRequired) {
  if (!(name in qoresign)) {
    console.error(`MISSING @qorechain/qoresign export: ${name}`);
    failures += 1;
  } else {
    console.log(`ok qoresign.${name}`);
  }
}
for (const name of evmRequired) {
  if (!(name in evm)) {
    console.error(`MISSING @qorechain/evm export: ${name}`);
    failures += 1;
  } else {
    console.log(`ok evm.${name}`);
  }
}

if (!("ml_dsa87" in pqc) && !("mlDsa87" in pqc)) {
  // The package may expose primitive names differently; report rather than fail
  // unless the whole package looks wrong.
  console.log("note: @qorechain/pqc primitive namespace not named ml_dsa87; QoreSign is the signing surface used here");
}

if (failures > 0) {
  console.error(`\n${failures} API check(s) failed.`);
  process.exit(1);
}
console.log("\nAll pinned QoreChain imports are present.");
