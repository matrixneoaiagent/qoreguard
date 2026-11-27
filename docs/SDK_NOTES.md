# SDK notes and verified API surface

This file records the published APIs QoreGuard uses, the one adapter, and the exact documentation that resolves each limitation. It is intentionally short; `npm run check:api` is the executable version.

## Pinned versions

| Package | Version | Used for |
|---|---|---|
| `@qorechain/sdk` | `0.14.0` | unified accounts, `EthNativeSigner`, `MsgOpenEVMWindow`, PQC status, tx wait |
| `@qorechain/qoresign` | `0.2.0` | `signMessage`, `verifyMessage`, `pqSign`, `pqVerify`, `verifyHybridTx` |
| `@qorechain/pqc` | `0.2.3` | ML-DSA-87 primitives under QoreSign |
| `@qorechain/evm` | `0.14.0` | `qorechainTestnet`, precompile helpers |
| `viem` | `2.38.5` | EVM reads/writes and ABI encoding |

`npm run check:api` fails on any version drift or missing export.

## APIs used (verified against the published `.d.ts`)

```ts
import {
  createClient,
  deriveUnifiedAccount,
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  signProofOfPossession,
  fetchPqcStatus,
  pqcStatusPublicKey,
  openEvmWindowMsg,
  closeEvmWindowMsg,
  fetchEvmWindow,
  waitForTx,
  msg
} from "@qorechain/sdk";

import {
  classicalKeyFromPrivate,
  signMessage,
  verifyMessage,
  pqSign,
  pqVerify,
  verifyHybridTx
} from "@qorechain/qoresign";

import { qorechainTestnet } from "@qorechain/evm";
```

Key signatures confirmed by the offline probes:

- `EthNativeSigner(account, { rest, signMode: "hybrid" | "classical" })`
- `signer.sign({ chainId, accountNumber, sequence, messages, fee, signBytesVersion: "v2" })`
- `signer.signAndBroadcast(stargateClient, { …same, fee })`
- `openEvmWindowMsg({ sender, blocks, maxTxs, maxValue, allowedTargets?, nativeOnly? })`
- `signMessage({ chainId, signer, data, classicalKey, pqKey })`
- `verifyMessage({ chainId, signer, data, signature, pqPublicKey, requirePq: true })`
- `verifyHybridTx({ txBytes, chainId, accountNumber, classicalKeyType: "eth_secp256k1", classicalPublicKey, pqPublicKey })`

`test/hybrid.unit.test.ts` produces a real window transaction and verifies both layers offline:

```json
{ "valid": true, "classical": true, "pq": { "valid": true, "signBytesVersion": "v2" } }
```

## Adapter 1 — unified-account PQC registration

**Why an adapter:** `ensurePqcRegistered(tx, opts)` takes a `TxClient` for a coin-type-118 Native account. QoreGuard's owner and agent are **unified eth-native** accounts (`deriveUnifiedAccount`, coin type 60), signed by `EthNativeSigner`, so the helper's `TxClient` surface does not fit.

**What QoreGuard does instead** (documented path, not invented):
1. `signProofOfPossession({ chainId, account, keypair })`
2. `buildRegisterPqcKeyMsg(sender, { pqcKeypair, ecdsaPubkey, keyType: "hybrid", proofOfPossession })`
3. `new EthNativeSigner(account, { signMode: "classical", rest })`
4. `signAndBroadcast(transport, { chainId, accountNumber, sequence, messages, fee })`
5. Poll `fetchPqcStatus` until the key is readable, and compare it with the local key.

**Exact docs that resolve it:** <https://docs.qorechain.io/sdk/guides/quantum-safe#register-in-one-call> (the section says a unified eth-native account signs registration with `EthNativeSigner` and `signMode: "classical"`).

Implementation: `src/qore.ts` → `QoreAccount.registerPqcIfNeeded`.

## Adapter 2 — mainnet PQC precompiles

**Status:** `pqcVerify` (`0x…0a01`) and `pqcKeyStatus` (`0x…0a02`) are **active on the testnet** and **inactive on mainnet** at the time of writing.

**What QoreGuard does:**
- On testnet, `requireOnChainPqc = true`: the contract reads the owner's registered key and verifies each compact ML-DSA-87 digest on chain.
- On a network without the precompiles, deploy with `requireOnChainPqc = false`: every cap/allowlist/expiry/replay rule still runs on chain, and the agent still verifies the ML-DSA-87 message and compact digest off chain. The contract cannot independently re-verify the PQ layer until governance activates the precompiles.

**Exact docs:** <https://docs.qorechain.io/developer-guide/evm-precompiles#network-status> (activation table) and <https://docs.qorechain.io/developer-guide/evm-precompiles#iqorepqcsol> (ABI and `possessionProven` requirement).

## Adapter 3 — deploy then scope the window

**Rule:** a window with `allowedTargets` (or `nativeOnly`) refuses contract creation. QoreGuard opens an **unscoped deploy window**, deploys, then replaces it with a **policy-scoped window** (a new window replaces the old one).

**Exact docs:** <https://docs.qorechain.io/developer-guide/evm-window-reference#contract-creation> and <https://docs.qorechain.io/developer-guide/evm-window-reference#lifecycle> ("Open (replaces any open window)").

## What is *not* claimed

- EVM transactions on QoreChain do not carry an ML-DSA-87 signature themselves; the scoped window is the post-quantum authorization. The contract-level `pqcVerify` is an additional check on the owner instruction.
- QoreGuard does not use `x/abstractaccount` / authenticators. That module is testnet-only and would move the enforcement point; it is listed as a future adapter in the README.
- No mainnet deployment, no audit, no custody of user funds.

## Reproduce the checks

```bash
npm run check:api
npm run test:contract
npm run test:unit
npm run demo:local
```
