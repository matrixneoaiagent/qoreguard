[![Built on QoreChain](https://build.qorechain.io/badge/qoreguard-2.svg)](https://build.qorechain.io/p/qoreguard-2)

# QoreGuard

**A post-quantum AI agent with enforced spending limits and authenticated owner messaging, built on QoreChain.**

QoreGuard gives an autonomous agent a scoped on-chain budget instead of a private key with unlimited authority. Every payment needs a human-readable instruction signed by the owner with **secp256k1 + ML-DSA-87**, is checked against an on-chain policy (per-transaction cap, daily cap, transaction count, allowlist, expiry), and is authorised on QoreChain by a **scoped EVM window** opened with a hybrid post-quantum signature.

> Built for the QoreChain **Build Before Q-Day** fest, category **Post-Quantum AI Agents** (testnet `qorechain-diana`, EVM chain id `9800`).

![QoreGuard cover](assets/cover.png)

---

## Start here (judges)

| In five minutes | Link or command | What you will see |
|---|---|---|
| 1. Watch the demo | [31-second video](https://matrixneoaiagent.github.io/qoreguard/video.html) | the deployed policy, the four testnet transactions and what the run proved |
| 2. Check the chain | [On-chain evidence page](https://matrixneoaiagent.github.io/qoreguard/) | live `eth_getTransactionReceipt` checks and the decoded `pqcVerifiedOnChain=true` spend event |
| 3. Run the tests | `npm ci && npm test` | 10 Hardhat + 30 Vitest tests, plus the pinned-API gate |
| 4. Run the demo | `npm run demo:local` | the full scenario against the real Solidity, 13 receipts, no keys or funds |
| 5. Read the mapping | [Requirement mapping](#build-before-q-day-requirement-mapping) | every category requirement → file, test and on-chain evidence |

## Live testnet deployment (2026-11-27)

| Item | Value |
|---|---|
| Owner | `qor1hz7le69n97vtnscerc2ujlm39nc7ertz5d2gkr` / `0xb8BDfce8b32f98B9c3191e15C97f712cF1Ec8D62` |
| Agent | `qor180u79dwuxmcw0ymfddfa6pnq0gr2zltzhd7as5` / `0x3bf9E2B5dC36f0E793696b53Dd06607a06A17D62` |
| Policy | `0x1f629820fed78b34e8ff4976a028430059e37874` |
| Deploy tx | `0x7fc1c8311a15de49328cf3dd7d4fb7dd9fbe91287ca59cba0a1009af6b7b0d47` |
| Valid spend | `0xca9e1ebbabd367cdca267b52176159fb2d64bc51b894cd3edfee24d6b11b47c6` |
| Pause | `0x376e71c553ccffe12abe6c571f8fe5ce738eacbb991604f4e918d8265477b0a9` |
| Kill | `0x5b2a63245b2df0d837b92ae2c91ce89e53f904c307e37e4fac5ae273ffc3c2e3` |
| Video (0:31) | <https://matrixneoaiagent.github.io/qoreguard/video.html> |
| On-chain evidence | <https://matrixneoaiagent.github.io/qoreguard/> |

> **State of the live policy.** The recorded run ends with the owner's `kill()`, so
> `checkSpend` now returns `KILLED` — that is the intended end state, not a broken
> deployment. The valid spend `0xca9e…` happened on the same contract before the
> kill, and its `SpendExecuted` event carries `pqcVerifiedOnChain=true`.

Full receipts: [`demo/receipts/testnet-1795808336544.json`](demo/receipts/testnet-1795808336544.json) — 21 receipts (14 success, 4 blocked, 3 refused).

Explorer (unified account): https://explore.qore.network/address/0x1f629820fed78b34e8ff4976a028430059e37874 — **it opens on Mainnet, so press “Testnet” in the header first**; the native explorer does not index EVM-lane tx hashes. Verify any hash with `eth_getTransactionReceipt` on https://evm-testnet.qore.host, or open the [evidence page](https://matrixneoaiagent.github.io/qoreguard/) which does it for you.

## The problem

An AI agent with a wallet key is one prompt injection away from draining the wallet. Spending limits written in the agent's prompt or source code are not a security boundary: the same model that can be injected can also be talked out of its own rules. Classical ECDSA keys are also forgeable by a future quantum computer, so "the agent has its own key" is not a durable answer.

QoreGuard moves the boundary to the chain and makes the owner's intent post-quantum:

1. **The chain holds the money, not the agent.** A policy contract holds the budget. The agent is only an authorised caller.
2. **The owner signs the intent, not just the transaction.** Each spend is bound to a canonical instruction that the owner signs with QoreSign's hybrid message signature (ADR-36 secp256k1 **and** ML-DSA-87).
3. **The contract verifies the post-quantum layer.** On QoreChain testnet the policy calls the `pqcVerify` precompile (`0x…0a01`) and `pqcKeyStatus` (`0x…0a02`) so a stolen classical key alone cannot authorise a spend.
4. **The agent has a scoped EVM window.** Its EVM key can call only the policy contract, for a bounded number of transactions and value, until a block height. A stolen agent key cannot reach any other contract.
5. **The owner can pause or kill instantly.** The agent cannot lift, extend or reopen its own limits.

Prompt injection can change what the agent *wants* to do. It cannot produce the owner's ML-DSA-87 signature, and it cannot make the contract exceed its caps.

---

## What is in the box

| Component | Path | What it proves |
|---|---|---|
| Policy contract | `contracts/QoreGuardPolicy.sol` | On-chain per-tx/daily/count caps, allowlist, expiry, pause, kill, replay protection, event per spend, optional on-chain ML-DSA-87 verification |
| Agent runtime | `src/agent.ts` | Verifies the owner instruction, mirrors the policy locally, previews on chain, submits only when all three pass |
| Authenticated channel | `src/messaging.ts` | QoreSign hybrid message signatures over canonical JSON, plus a compact ML-DSA-87 signature bound to the exact spend |
| QoreChain adapter | `src/qore.ts` | Unified account derivation, PQC key registration, scoped EVM windows, hybrid-signed native transfers |
| Policy client | `src/evmPolicyClient.ts` | viem reads/writes, `checkSpend` preview, `spend`, pause/kill, receipts |
| Local dry-run | `demo/local.ts` | Deploys the real contract to an in-process EVM and runs the full scenario without testnet |
| Testnet runner | `demo/testnet.ts` | Same scenario on `qorechain-diana`, with real hybrid signatures and precompiles |
| Tests | `test/` | 10 contract tests + 30 unit tests |

---

## Architecture

```
                         OFF-CHAIN                                   ON-CHAIN
┌──────────────────────┐        canonical JSON        ┌──────────────────────────────┐
│ OWNER                │  ──────────────────────────▶ │  QoreGuardPolicy.sol         │
│ unified eth-native   │  QoreSign hybrid message:    │                              │
│ secp256k1 + ML-DSA-87│  • ADR-36 secp256k1          │  owner / agent               │
└──────────┬───────────┘  • ML-DSA-87 over JSON      │  perTxCap / dailyCap         │
           │              • ML-DSA-87 over digest     │  maxTxsPerDay                │
           │ SignedInstruction                         │  allowlist / expiresAt       │
           ▼                                           │  paused / killed             │
┌──────────────────────┐                               │  instructionUsed[hash]       │
│ AGENT RUNTIME        │  1. verify owner signature    │                              │
│ own EVM key          │  2. verify on-chain PQ sig    │  spend(to, amount, taskId,   │
│ no owner key         │  3. local policy mirror       │        instructionHash, sig) │
│ no ambient authority │  4. eth_call checkSpend  ────▶│                              │
└──────────┬───────────┘  5. EVM spend()       ────▶ │  ├─ pqcKeyStatus(owner)      │
           │                                           │  ├─ pqcVerify(owner, sig, D) │
           │                                           │  ├─ caps / allowlist / time  │
           │                                           │  └─ SpendExecuted event      │
           ▼                                           └──────────────┬───────────────┘
     SpendExecuted receipt                                         │
     + JSON receipt log                                            ▼
                                                     recipient receives QOR
```

### QoreChain specifics

- **Hybrid Native signing.** `EthNativeSigner` signs account registration, EVM-window messages and native transfers with secp256k1 + ML-DSA-87. The demo verifies the produced `TxRaw` offline with QoreSign's `verifyHybridTx` in `test/hybrid.unit.test.ts`.
- **Scoped EVM window.** An EVM transaction on QoreChain carries no ML-DSA-87 signature itself. Instead, a hybrid-signed Native message (`MsgOpenEVMWindow`) authorises a bounded window. QoreGuard opens the agent's window with `allowedTargets = [policy]`, `maxTxs`, `maxValue` and `blocks`. The deploy window is unscoped because a scoped window refuses contract creation; the owner immediately replaces it with a policy-scoped window.
- **On-chain PQ verification.** The policy reads the owner's registered key with `pqcKeyStatus` and verifies each compact spend digest with `pqcVerify`. Both are active on testnet and inactive on mainnet today (documented below).
- **Unified account.** One eth-native key is the owner's `qor1…` and `0x…` address, so the same key signs messages and EVM transactions and shares one QOR balance.

---

## Build Before Q-Day requirement mapping

| Category requirement | Where QoreGuard implements it | Evidence |
|---|---|---|
| Scoped EVM window | `QoreAccount.openEvmWindow` (`src/qore.ts`), agent window with `allowedTargets: [policy]` | `demo/testnet.ts` step 7; `fetchEvmWindow` output |
| Transaction limits | `maxTxsPerDay` in the contract **and** `maxTxs` in the EVM window | `contracts/QoreGuardPolicy.sol`, `test/policy.contract.test.ts` |
| Value limits | `perTxCap`, `dailyCap` in the contract **and** `maxValue` in the window | same |
| Duration limits | policy `expiresAt`, instruction `issuedAt`/`expiresAt`, window `blocks` | `src/messaging.ts`, `src/policyEngine.ts` |
| Target limits | on-chain recipient allowlist **and** window `allowedTargets` | contract + `src/qore.ts` |
| Smart-account spending rules | `QoreGuardPolicy` is the agent's spending account: owner-controlled caps, allowlist, expiry, pause/kill; the agent can only call `spend` | contract tests |
| Authenticated messaging | QoreSign `signMessage`/`verifyMessage` (hybrid) + compact ML-DSA-87 spend digest verified on chain | `test/messaging.unit.test.ts`, contract PQ test |
| Agent acts on chain | the agent submits real EVM transactions and prints tx hashes | `demo/local.ts`, `demo/testnet.ts` |
| AI-native | documented AI workflow in `AI_USAGE.md`, tick the AI-native option on the project form | `AI_USAGE.md` |

QoreGuard deliberately uses the **EVM policy contract** as the smart account, not QoreChain's `x/abstractaccount` authenticator lane. The authenticator module is testnet-only and is a complementary design; this project keeps one enforcement point that is visible in Solidity and testable end to end. See [Limits and TODOs](#limits-and-todos).

---

## Quickstart: local dry-run (no testnet, no keys, no funds)

Requirements: Node.js 20+ (tested on Node 24), npm.

```bash
git clone <your-fork-url> qoreguard
cd qoreguard
npm ci
npm run build          # compile the contract + TypeScript typecheck
npm test               # 10 contract tests + 30 unit tests + pinned API check
npm run demo:local     # real Solidity on an in-process EVM
```

`npm run demo:local` prints JSON receipts for:

1. policy deploy;
2. owner funds and allowlists the vendor;
3. owner signs a valid instruction → agent verifies → **spend succeeds**;
4. the same instruction replayed → **blocked** (`INSTRUCTION_REUSED`);
5. over-cap instruction → **blocked locally and by `simulateContract`** (`PER_TX_CAP`);
6. owner pauses on chain → valid instruction → **blocked** (`PAUSED`);
7. prompt injection, tampered amount and expired instruction → **refused by the message channel**;
8. owner kills → **blocked** (`KILLED`).

The full JSON receipt log is written to `demo/receipts/local.json`.

---

## Testnet run (QoreChain diana)

### 1. Create two testnet-only accounts and fund them

Generate two fresh BIP-39 phrases. **Never use a mainnet mnemonic or a key that holds value.**

```bash
node -e "const {generateMnemonic}=require('@qorechain/sdk'); console.log(generateMnemonic())"
```

Put the first in `QORE_OWNER_MNEMONIC`, the second in `QORE_AGENT_MNEMONIC` (or leave the agent empty and it is derived at index 1 for a demo).

```bash
cp .env.example .env
# edit .env with the two phrases
npm run doctor
```

`npm run doctor` is read-only. It prints the owner/agent `qor1…` and `0x…` addresses, balances, PQC registration, EVM-window state and whether the PQC precompiles are active.

Fund the **owner** from <https://dashboard.qorechain.io/faucet> (100 test QOR once per 24 h). The demo sends the agent its gas in step 6, so the agent does not need faucet funds. Minimum for a comfortable run: about 8 QOR on the owner.

### 2. Run the demo

```bash
npm run demo:testnet
```

The runner performs, in order:

1. derive the unified owner and agent accounts;
2. register the owner's ML-DSA-87 key (classical bootstrap, idempotent, with proof of possession);
3. open an **unscoped deploy window** (contract creation is refused under a scoped window);
4. deploy `QoreGuardPolicy` with the real `pqcVerify` / `pqcKeyStatus` precompiles and `requireOnChainPqc=true`;
5. replace the deploy window with a **policy-scoped owner window**;
6. allowlist the vendor and fund the policy with 5 QOR;
7. send the agent 1 QOR native gas with a hybrid-signed bank send;
8. register the agent's ML-DSA-87 key and open its **policy-scoped window**;
9. run the same scenario as the local demo, with real transactions;
10. write `demo/receipts/testnet-<timestamp>.json` and print the submission addresses.

Useful checks while it runs:

```bash
curl -s https://api-testnet.qore.host/qorechain/pqc/v1/account/<owner-qor1> | jq
curl -s https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/<agent-qor1> | jq
curl -s https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/<owner-qor1> | jq
# explorer: https://explore.qore.network (switch to Testnet)
```

### Configuration

All variables are documented in `.env.example`. The important ones:

| Variable | Default | Meaning |
|---|---|---|
| `QORE_OWNER_MNEMONIC` | — | testnet-only owner phrase |
| `QORE_AGENT_MNEMONIC` | owner index 1 | optional separate agent phrase |
| `QORE_POLICY_PER_TX_QOR` | `1` | per-transaction cap (18-decimal EVM QOR) |
| `QORE_POLICY_DAILY_QOR` | `3` | daily cap |
| `QORE_POLICY_MAX_TX_PER_DAY` | `5` | transaction count cap |
| `QORE_POLICY_EXPIRY_DAYS` | `7` | policy lifetime |
| `QORE_POLICY_FUND_QOR` | `5` | amount moved into the policy |
| `QORE_OWNER_WINDOW_*` | 1200 blocks / 20 tx / 20 QOR | owner window |
| `QORE_AGENT_WINDOW_*` | 1200 blocks / 10 tx / 2 QOR | agent window |
| `QORE_AGENT_GAS_QOR` | `1` | native gas sent to the agent |
| `QORE_REQUIRE_ONCHAIN_PQC` | `true` | call the real precompiles on testnet |

---

## How it works

### 1. The policy contract

`QoreGuardPolicy` is a small spending account:

- `owner` is the deployer; `agent` is the only address allowed to call `spend`.
- `perTxCap`, `dailyCap`, `maxTxsPerDay`, `expiresAt`, and a recipient allowlist are enforced on chain.
- `pause()` stops spending reversibly; `kill()` stops it permanently. Both are owner-only.
- `withdraw()` lets the owner recover the balance at any time, including after a kill.
- Every successful spend emits `SpendExecuted(taskId, instructionHash, to, amount, spentToday, txCountToday, spendCount, pqcVerifiedOnChain)`.
- `instructionUsed[instructionHash]` makes an owner instruction single-use.
- `checkSpend(...)` is a view that mirrors `spend`; the agent uses it for an on-chain preview, and tests assert that the off-chain mirror matches it.
- When `requireOnChainPqc` is true, `spend` reads `pqcKeyStatus(owner)` and requires `registered && possessionProven`, then verifies the owner's ML-DSA-87 signature over `instructionDigest(...)` with `pqcVerify`.

The compact digest is:

```
keccak256(abi.encode(
  keccak256("QoreGuard.Instruction.v1"),
  block.chainid,
  address(policy),
  agent,
  to,
  amount,
  keccak256(utf8(taskId)),
  instructionHash
))
```

`instructionHash` is `keccak256(utf8(canonicalInstructionJson))`, so the signed digest commits to the entire human-readable instruction, including its expiry and purpose, while the contract can still rebuild it without parsing JSON.

### 2. Owner instructions

`src/messaging.ts` canonicalises the payload with sorted keys and no whitespace:

```json
{
  "agent": "0x...",
  "amountWei": "500000000000000000",
  "chainId": "qorechain-diana",
  "expiresAt": "2026-12-02T22:00:00.000Z",
  "issuedAt": "2026-12-02T21:00:00.000Z",
  "policy": "0x...",
  "purpose": "November cloud hosting",
  "recipient": "0x...",
  "schema": "qoreguard/instruction/v1",
  "taskId": "invoice-cloud-2026-11"
}
```

The owner produces two post-quantum proofs:

1. `signMessage` from QoreSign over the canonical JSON: an ADR-36 secp256k1 signature **plus** an ML-DSA-87 signature over the domain-separated message. This is what a human wallet can display and what the agent verifies with `verifyMessage` against the owner's **on-chain registered** key.
2. `pqSign` over the compact `instructionDigest`. This is what the policy contract verifies with `pqcVerify`.

The agent refuses the instruction if any of these fail: missing envelope, signer mismatch, policy/agent/chain mismatch, tampered payload, missing ML-DSA layer, bad compact signature, expired instruction, excessive TTL. Free-text `request` fields are ignored entirely, which is why prompt injection has no path to a spend.

### 3. The agent runtime

`QoreGuardAgent.propose()` performs three independent checks before `execute()` can send:

- **Authentication:** `verifyInstruction` (hybrid message + compact digest).
- **Local policy mirror:** `checkPolicy` (same order and reason codes as the contract).
- **On-chain preview:** `QoreGuardPolicy.checkSpend` via `eth_call`.

All three must agree. If the local mirror is more permissive than the chain, the chain wins; if the local mirror is stricter, the agent refuses early and saves gas. `execute()` submits `spend` and records a receipt; a revert is captured as a blocked receipt with the chain reason.

### 4. QoreChain hybrid and window flow

`QoreAccount` wraps one unified eth-native account:

- `registerPqcIfNeeded()` reads the key status first, refuses a different registered key, builds `MsgRegisterPQCKeyV2` with a proof of possession, and signs it classically (the chain's bootstrap exemption).
- `openEvmWindow()` builds `MsgOpenEVMWindow` and signs it hybrid.
- `sendNative()` performs a hybrid bank send.
- `window()` reads the window back.

`EthNativeSigner` is used exactly as documented. The one adapter is registration for a **unified** account: the SDK's `ensurePqcRegistered` takes a `TxClient` for a coin-type-118 account, so QoreGuard composes the documented `buildRegisterPqcKeyMsg` + `signProofOfPossession` + `EthNativeSigner(signMode: "classical")` path instead. This is marked in the code and in [Limits and TODOs](#limits-and-todos).

---

## SDK usage (validated against the published packages)

Pinned versions: `@qorechain/sdk@0.14.0`, `@qorechain/qoresign@0.2.0`, `@qorechain/pqc@0.2.3`, `@qorechain/evm@0.14.0`, `viem@2.38.5`. `npm run check:api` fails if any export disappears or a version drifts.

```ts
import { createClient, deriveUnifiedAccount, EthNativeSigner, openEvmWindowMsg } from "@qorechain/sdk";

const client = createClient({
  network: "testnet",
  endpoints: {
    rest: "https://api-testnet.qore.host",
    rpc: "https://rpc-testnet.qore.host",
    evmRpc: "https://evm-testnet.qore.host"
  }
});

const account = await deriveUnifiedAccount(mnemonic);
const signer = new EthNativeSigner(account, {
  rest: "https://api-testnet.qore.host",
  signMode: "hybrid"
});

const windowMsg = openEvmWindowMsg({
  sender: account.cosmos,
  blocks: 1200,
  maxTxs: 10,
  maxValue: "2000000", // uqor: value + maximum fee
  allowedTargets: [policyAddress]
});
// broadcast with accountNumber/sequence read from REST; see src/qore.ts
```

```ts
import { classicalKeyFromPrivate, signMessage, verifyMessage } from "@qorechain/qoresign";
import { hexToBytes } from "viem";

const classicalKey = classicalKeyFromPrivate(hexToBytes(account.privateKey), "eth_secp256k1");
const signature = signMessage({
  chainId: "qorechain-diana",
  signer: account.cosmos,
  data: canonicalJson,
  classicalKey,
  pqKey: account.pqc
});

verifyMessage({
  chainId: "qorechain-diana",
  signer: account.cosmos,
  data: canonicalJson,
  signature,
  pqPublicKey: registeredOwnerPqKey,
  requirePq: true
});
```

The policy contract calls the documented precompiles:

```solidity
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external view returns (bool valid);
    function pqcKeyStatus(address account)
        external view returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}
```

---

## Security model

### What QoreGuard protects against

| Threat | Mitigation |
|---|---|
| Prompt injection asks the agent to drain funds | The agent only accepts a hybrid-signed owner instruction for an exact policy/agent/recipient/amount; free text is ignored |
| Agent key or server is stolen | The key can only call the policy contract (scoped window) and only inside the on-chain caps |
| Classical owner key is stolen | A spend still needs the owner's ML-DSA-87 signature; the contract verifies it on chain on testnet |
| Owner instruction is replayed | `instructionUsed[instructionHash]` plus an off-chain executed set |
| Owner instruction is tampered with | Signatures cover the canonical JSON and the compact spend digest |
| Agent tries again after the owner pauses | `paused`/`killed` are checked before any transfer; pause is an owner transaction |
| Agent runs past its mandate | `expiresAt` on the policy and `expiresAt` on every instruction |
| Agent calls a different contract | Window `allowedTargets = [policy]`; only the policy moves value |
| Owner loses interest / agent goes rogue | Owner can pause, kill and withdraw at any time |

### What it does not protect against

- **A malicious owner.** The owner can withdraw, raise caps, or sign any instruction. QoreGuard constrains the agent, not the owner.
- **A bug in the policy contract.** The contract is small and tested, but it has not had an independent external audit. Do not put mainnet funds in it without one.
- **A compromised owner ML-DSA-87 key.** The contract follows the owner's registered key; key rotation is an owner operation.
- **EVM-lane MEV / censorship.** Out of scope.
- **Mainnet precompile availability.** `pqcVerify` and `pqcKeyStatus` are active on testnet and inactive on mainnet today. On mainnet, deploy with `requireOnChainPqc=false`: the agent still verifies the ML-DSA-87 signature off chain, and the on-chain policy still enforces every cap, but the contract cannot re-verify the PQ layer itself until governance activates the precompiles.
- **The agent's judgement.** QoreGuard enforces *authorization*, not *correctness* of the payment. The owner instruction is the source of intent.

### Operational notes

- Use testnet-only keys. The demo derives vendor and attacker addresses from the owner phrase for convenience; they are never funded with value.
- The owner's ML-DSA-87 key stays offline. The demo machine holds it to sign instructions; in production this belongs in a wallet or an air-gapped signer, and the agent only receives the signed envelope.
- The EVM window is a real budget: opening it advances the account nonce and every admitted transaction consumes `maxTxs` and value + maximum fee. QoreGuard opens only what the demo needs and never opens a window automatically.
- `fetchEvmWindow` is read-only and safe to poll. `checkSpend` and `eth_call` do not consume the window.

---

## Tests and evidence

```bash
npm run test:contract   # 10 Hardhat tests against the real Solidity
npm run test:unit       # 30 Vitest tests (policy mirror, messaging, agent, hybrid signer)
npm run check:api       # pinned versions + every imported QoreChain export exists
npm run demo:local      # end-to-end local dry-run, JSON receipts
```

Coverage highlights:

- **Policy:** allowlist, per-tx cap, daily cap, daily transaction count, expiry, pause/resume, kill, replay, zero task/instruction, non-agent caller, owner withdrawal, balance, `setPolicy`, `remainingToday`.
- **Post-quantum:** compact digest matches the contract; `pqcVerify` path accepts a matching signature and rejects a wrong one; a key without proof of possession is refused.
- **Messaging:** valid hybrid instruction, unsigned, wrong signer, tampered amount, modified compact signature, classical-only, wrong policy/agent/chain, expired, excessive TTL, canonical JSON ordering.
- **Agent:** allowed spend, over-cap block, pause block, kill block, prompt injection refusal, tamper refusal, wrong-agent refusal, expiry refusal, replay block.
- **Hybrid signer:** real `EthNativeSigner` output verifies with QoreSign's `verifyHybridTx` for both the window message and the classical registration message.

The testnet spend is not a mock: its on-chain `SpendExecuted` event decodes to
`amount = 500000000000000000`, `spendCount = 1`, **`pqcVerifiedOnChain = true`**.
That boolean is only set when the policy's `pqcKeyStatus(owner)` check passes and
`pqcVerify(owner, signature, digest)` returns true inside the transaction.

A local dry-run ends with:

```json
{
  "validTx": "0x…",
  "blockedOverCap": "PER_TX_CAP: 2000000000000000000 wei exceeds the per-transaction cap of 1000000000000000000 wei",
  "blockedPaused": "PAUSED: the owner paused this policy",
  "blockedKilled": "KILLED: the owner permanently killed this policy",
  "receipts": 13
}
```

The exact numbers and hashes are in `demo/receipts/local.json` (gitignored; regenerate with `npm run demo:local`).

---

## Repository layout

```
contracts/
  QoreGuardPolicy.sol          policy account + PQ verification + events
  mocks/MockPqc.sol            test-only precompile stand-ins
src/
  types.ts                     shared types
  policyEngine.ts              off-chain mirror of checkSpend
  localPolicyClient.ts         in-memory policy for tests
  evmPolicyClient.ts           viem client for the contract
  messaging.ts                 canonical JSON, hybrid owner channel, verifier
  agent.ts                     propose / execute / refuse
  qore.ts                      unified account, PQC registration, EVM window
  deploy.ts                    artifact loading + deployment
  scenario.ts                  shared demo path
  receipts.ts                  JSON receipt log
demo/
  local.ts                     in-process EVM dry-run
  testnet.ts                   QoreChain diana run
test/
  policy.contract.test.ts      10 Hardhat tests
  policy.local.unit.test.ts    policy mirror parity
  messaging.unit.test.ts       authenticated messaging
  agent.unit.test.ts           agent decisions
  hybrid.unit.test.ts          real hybrid signatures, verified offline
scripts/
  check-sdk-api.ts             pinned-version/export gate
  doctor.ts                    read-only testnet preflight
assets/
  cover.svg / cover.png        16:9 submission cover
docs/
  index.html                   on-chain evidence page (live RPC checks)
  video.html                   31-second demo player
  demo.mp4                     the demo itself
  cover.png                    video poster
  SDK_NOTES.md                 verified SDK surface and the one adapter
demo/receipts/
  testnet-1795808336544.json   committed testnet evidence (21 receipts)
```

---

## Limits and TODOs

1. **Unified-account PQC registration adapter.** The SDK's `ensurePqcRegistered` takes a `TxClient` (coin-type-118 native account), not an `EthNativeSigner`. QoreGuard composes the documented `buildRegisterPqcKeyMsg` + `signProofOfPossession` + `EthNativeSigner(signMode: "classical")` path. If a future SDK adds a unified-account one-call helper, replace `QoreAccount.registerPqcIfNeeded`; the rest is unchanged. Docs: <https://docs.qorechain.io/sdk/guides/quantum-safe#register-in-one-call>.
2. **Mainnet precompiles.** `pqcVerify` / `pqcKeyStatus` are inactive on mainnet. The contract has `requireOnChainPqc=false` for that case; the agent still verifies the ML-DSA-87 layer off chain. Docs: <https://docs.qorechain.io/developer-guide/evm-precompiles#network-status>.
3. **Native authenticator lane.** QoreChain's `x/abstractaccount` module (testnet-only) can link a hot agent key to the owner's account with spending rules. It is a useful complement, but QoreGuard keeps the EVM policy contract as the single enforcement point. A future adapter could use `MsgExecuteEVM` and skip the agent EVM window; it would need `linkAuthenticatorMsgs` and possession proofs. Docs: <https://docs.qorechain.io/sdk/guides/authenticators>.
4. **No independent audit.** The contract is intentionally small, but this is a hackathon build. Get an external review before mainnet.
5. **No UI.** The demo is a CLI plus JSON receipts; the 31-second video summarises the testnet run and links the transactions. A dashboard can read the same `SpendExecuted` events.

The exact published APIs, the one adapter and the docs URL that resolves each limitation are recorded in [`docs/SDK_NOTES.md`](docs/SDK_NOTES.md).

---

## Credits

QoreGuard is built with the official QoreChain kits and documentation:

- [`@qorechain/sdk`](https://www.npmjs.com/package/@qorechain/sdk) 0.14.0 — unified accounts, hybrid Native signing, EVM window messages, chain reads.
- [`@qorechain/qoresign`](https://www.npmjs.com/package/@qorechain/qoresign) 0.2.0 — hybrid secp256k1 + ML-DSA-87 message signing/verification and `verifyHybridTx`.
- [`@qorechain/pqc`](https://www.npmjs.com/package/@qorechain/pqc) 0.2.3 — ML-DSA-87 primitives under QoreSign.
- [`@qorechain/evm`](https://www.npmjs.com/package/@qorechain/evm) 0.14.0 — viem chain definitions and precompile helpers.
- QoreChain docs: [EVM Precompiles](https://docs.qorechain.io/developer-guide/evm-precompiles), [EVM Window Reference](https://docs.qorechain.io/developer-guide/evm-window-reference), [Hybrid signing](https://docs.qorechain.io/sdk/guides/quantum-safe), [Build Before Q-Day Workshop 2](https://docs.qorechain.io/build-before-qday/workshop-2).
- The public workshop examples `QDayVault` and `02-pq-agent` in [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday) were read as design references for precompile use and agent limits. No code was copied; QoreGuard's policy account, canonical messaging, runtime and demo are original.
- [Hardhat](https://hardhat.org), [viem](https://viem.sh), [Vitest](https://vitest.dev) and [Chai](https://www.chaijs.com) for the local toolchain.

No `create-qorechain-dapp` scaffold was used; the tree is hand-built so every line is reviewable.

## License

MIT. See [LICENSE](LICENSE).
