# SUBMISSION.md — QoreGuard

Submission record for the Build Before Q-Day project form, as submitted on
2026-11-27 and kept current until the deadline. Every address, hash and receipt
below is real; nothing here is a placeholder.

**Deadline:** 2026-12-02 23:59 UTC · **Winners:** 2026-12-16 · **Payout:** stablecoin, 2026-12-17 → 22.

---

## 1. Project identity

| Field | Value |
|---|---|
| Project name | **QoreGuard** |
| Tagline | A post-quantum AI agent with enforced spending limits and authenticated owner messaging |
| Category | **Post-Quantum AI Agents** (team size 1–4; this submission is solo) |
| Team size | 1 |
| Team members | `matrixneoaiagent` (registered individually with GitHub, X and QoreX testnet) |
| Repository | `https://github.com/matrixneoaiagent/qoreguard` (public, MIT) |
| Licence | MIT (`LICENSE`) |
| README | `README.md` |
| AI-native option | **Tick** (this submission includes `AI_USAGE.md`) |
| Special awards to enter | **Best AI-Native Build**, **Top-Quality** (only if no other prize), **People's Choice** |

---

## 2. Short description (for the project card)

> QoreGuard is a post-quantum AI agent that can pay bills but cannot drain a wallet. The owner signs each intent with secp256k1 + ML-DSA-87; a Solidity policy account enforces per-transaction, daily, transaction-count, recipient, duration and pause/kill rules on QoreChain; and the agent's EVM key is confined to a scoped EVM window that can only call the policy. Every spend is replay-protected, emits an event, and is verified on chain with the `pqcVerify` precompile on testnet. Prompt injection can change what the agent wants; it cannot produce the owner's ML-DSA-87 signature or exceed the on-chain budget.

---

## 3. Description (long form, for the project page)

**The problem.** Giving an autonomous agent a wallet key gives it unlimited authority. Spending limits written in a prompt, a system message or the agent's source code are not a security boundary: the same model that can be prompt-injected can be argued out of its own rules. A classical ECDSA key is also forgeable by a quantum computer, so "the agent has its own key" is not a durable answer.

**The product.** QoreGuard separates three things that agent wallets usually conflate:

1. **Custody.** The policy contract holds the budget. The agent holds no funds and no owner key. It is only an authorised caller.
2. **Intent.** The owner signs a human-readable instruction with QoreSign's hybrid message signature: an ADR-36 secp256k1 signature **and** an ML-DSA-87 signature over canonical JSON. The instruction binds the chain, policy, agent, recipient, amount, task, issue time and expiry.
3. **Enforcement.** The contract checks per-tx cap, daily cap, daily transaction count, allowlist, policy expiry, pause/kill, balance and replay. On QoreChain testnet it also reads the owner's registered ML-DSA-87 key with `pqcKeyStatus` and verifies a compact spend digest with `pqcVerify`. Every successful spend emits `SpendExecuted`.

The agent runtime has no ambient authority. For a payment it must (a) verify the owner's hybrid signature against the owner's on-chain registered key, (b) verify the compact ML-DSA-87 signature over the exact spend digest, (c) pass the local policy mirror, and (d) pass the contract's `checkSpend` preview. Only then does it submit `spend`. Free-text task fields are ignored entirely.

**QoreChain usage.** One unified eth-native account is the owner's `qor1…` and `0x…` address. Native transactions are signed with `EthNativeSigner` (secp256k1 + ML-DSA-87). The agent's EVM window is opened with `MsgOpenEVMWindow` and scoped with `allowedTargets = [policy]`, `maxTxs`, `maxValue` and `blocks`; a stolen agent key can only call the policy contract inside those bounds. The deploy window is unscoped because a scoped window refuses contract creation; the owner immediately replaces it with a policy-scoped window.

**What the demo shows.** Deploy → fund/arm → a valid payment succeeds → the same instruction is replayed and blocked → an over-cap payment is blocked locally and by `simulateContract` → the owner pauses and the agent is blocked → prompt injection, tampered amount and expired instruction are refused → the owner kills and the agent can never spend again. JSON receipts include tx hashes, blocks, addresses and the reason code.

**Honest limits.** The contract is small and tested (10 contract + 30 unit tests), but not independently audited. The PQC precompiles are active on testnet and inactive on mainnet today; the contract has a `requireOnChainPqc=false` fallback that keeps every cap and the off-chain ML-DSA check but cannot re-verify the PQ layer on chain. QoreGuard constrains the agent, not a malicious owner. Testnet only.

---

## 4. How it's made (for the project page)

> QoreGuard is a Solidity policy account plus a TypeScript agent runtime built with the official QoreChain SDK. The owner derives a unified eth-native account with `deriveUnifiedAccount`; the agent derives its own account. The owner registers an ML-DSA-87 key with `MsgRegisterPQCKeyV2` and a proof of possession, then opens a scoped EVM window with `openEvmWindowMsg`. The policy contract is deployed with Hardhat/solc and called with viem. Owner instructions are canonical JSON signed with QoreSign's `signMessage` (ADR-36 + ML-DSA-87) and a compact `pqSign` digest; the agent verifies both, mirrors the policy locally, previews `checkSpend` with `eth_call`, and submits `spend`. The contract verifies the compact digest with the `pqcVerify` precompile and the owner key with `pqcKeyStatus`. The local dry-run deploys the real contract to an in-process EVM; the testnet runner repeats the same scenario on `qorechain-diana`. Tests cover caps, allowlist, expiry, pause/kill, replay, tampering, unsigned instructions and real hybrid signatures verified offline with `verifyHybridTx`. The full AI-assisted workflow is in `AI_USAGE.md`.

---

## 5. Kits and network features (tick only what is in the code)

- [x] `@qorechain/sdk` 0.14.0 — unified accounts, hybrid Native transactions, `openEvmWindowMsg`, `fetchEvmWindow`, `buildRegisterPqcKeyMsg`
- [x] `@qorechain/qoresign` 0.2.0 — `signMessage` / `verifyMessage`, `pqSign`, `pqVerify`, `verifyHybridTx`
- [x] `@qorechain/pqc` 0.2.3 — ML-DSA-87 primitives under QoreSign
- [x] `@qorechain/evm` 0.14.0 — `qorechainTestnet` chain definition, precompile addresses
- [x] QoreChain testnet `qorechain-diana`, EVM chain id `9800`
- [x] Hybrid secp256k1 + ML-DSA-87 Native signing
- [x] Scoped EVM authorization window (`allowedTargets`, `maxTxs`, `maxValue`, `blocks`)
- [x] `pqcVerify` / `pqcKeyStatus` precompiles
- [ ] QoreX wallet integration (not used; the owner is a script-held testnet key)
- [ ] QoreSeal / ML-KEM (not used)
- [ ] Cross-VM bridge (not used)
- [ ] `create-qorechain-dapp` scaffold (not used; tree is original)

---

## 6. Testnet addresses (as submitted)

The site requires at least one `qor1…` address; the form lists both project accounts.

| Item | Value |
|---|---|
| Chain id / EVM chain id | `qorechain-diana` / `9800` |
| Owner `qor1…` | `qor1hz7le69n97vtnscerc2ujlm39nc7ertz5d2gkr` |
| Owner `0x…` | `0xb8BDfce8b32f98B9c3191e15C97f712cF1Ec8D62` |
| Agent `qor1…` | `qor180u79dwuxmcw0ymfddfa6pnq0gr2zltzhd7as5` |
| Agent `0x…` | `0x3bf9E2B5dC36f0E793696b53Dd06607a06A17D62` |
| Policy contract `0x…` | `0x1f629820fed78b34e8ff4976a028430059e37874` |
| Deploy tx | `0x7fc1c8311a15de49328cf3dd7d4fb7dd9fbe91287ca59cba0a1009af6b7b0d47` |
| Valid spend tx | `0xca9e1ebbabd367cdca267b52176159fb2d64bc51b894cd3edfee24d6b11b47c6` |
| Over-cap blocked (no tx; simulation) | `blocked on chain simulation (PER_TX_CAP / PAUSED / KILLED), no tx` |
| Pause tx | `0x376e71c553ccffe12abe6c571f8fe5ce738eacbb991604f4e918d8265477b0a9` |
| Kill tx | `0x5b2a63245b2df0d837b92ae2c91ce89e53f904c307e37e4fac5ae273ffc3c2e3` |
| Owner PQC registration | already registered before this run (idempotent) |
| Agent PQC registration | already registered before this run (idempotent) |
| Owner scoped window (native) | `A804A733EB57E969046F1030C920BCB77105FB6AF7F6D1652EABFC3C5660EEE9` |
| Agent scoped window (native) | `1EE235F990FA523F5213AE949A30AA835FAFEAFB8CF9258B0367BC88E9E433C5` |
| Agent gas send (native) | `D1BE966F32648938737905E0A66CB442FFFCB5D15BBA3F087512722CB4BF7E91` |
| Receipt log | [`demo/receipts/testnet-1795808336544.json`](demo/receipts/testnet-1795808336544.json) |

Explorer: <https://explore.qore.network> (switch to **Testnet**; the site opens on Mainnet). The
native `MsgOpenEVMWindow` transactions above are indexed there. EVM-lane hashes are
verified with `eth_getTransactionReceipt` on <https://evm-testnet.qore.host>, or on the
[evidence page](https://matrixneoaiagent.github.io/qoreguard/).

---

## 7. Featured image

| Field | Value |
|---|---|
| File | `assets/cover.png` |
| Source | `assets/cover.svg` |
| Format | PNG, sRGB |
| Size | **1600 × 900** (16:9; site minimum 1200 × 675) |
| File size | 185,815 bytes (181 KB; site maximum 5 MB) |
| Alt text | "QoreGuard: owner signs with secp256k1 + ML-DSA-87, agent verifies and proposes, policy contract enforces per-tx/daily/target/expiry limits, QoreChain scoped EVM window" |
| Text on image | QoreGuard · Build Before Q-Day · Post-Quantum AI Agents · prompt injection cannot move funds outside policy |

Regenerate the PNG from the SVG with:

```bash
magick assets/cover.svg -resize 1600x900 assets/cover.png
```

---

## 8. Video

| Field | Value |
|---|---|
| Length | 1:17 (limit 3:00) |
| Player page | <https://matrixneoaiagent.github.io/qoreguard/video.html> |
| Direct file | <https://matrixneoaiagent.github.io/qoreguard/demo.mp4> |
| Shot list | `VIDEO_SHOTLIST.md` |
| Shows | a real local run of the 8-step scenario (deploy, fund, valid spend, replay/over-cap/paused/killed blocks, refusals), then the live testnet evidence page with the four transactions and `pqcVerifiedOnChain=true` |
| No secrets | The video does not show `.env`, mnemonics, private keys or QR codes |

---

## 9. Submission checklist

- [x] GitHub repository is public and contains `LICENSE` (MIT), `README.md`, `AI_USAGE.md`, `SUBMISSION.md`, `VIDEO_SHOTLIST.md`, `contracts/`, `src/`, `demo/`, `test/`
- [x] `npm ci && npm run verify` passes from a clean clone (CI: <https://github.com/matrixneoaiagent/qoreguard/actions>)
- [x] `npm run demo:testnet` completed on `qorechain-diana`; receipts committed
- [x] Two `qor1…` testnet addresses added to the project form (owner + agent)
- [x] Featured image uploaded (1600×900 PNG, 181 KB)
- [x] Video uploaded (1:17, player page + MP4) and URL added
- [x] Category **Post-Quantum AI Agents** selected
- [x] **AI-native** option ticked; `AI_USAGE.md` present and verified
- [x] Kits used match the repository (SDK, QoreSign, PQC, EVM); the site detects all three as Verified
- [x] Every team member registered individually (solo: one registration, 4/4 steps done)
- [x] No private keys, seed phrases, `.env` files or receipts containing secrets committed
- [x] Commit history shows work during the fest window (2026-11-04 → 2026-12-02)
- [x] Ship Weeks badges earned: First hybrid transaction, First contract with a PQC check

**Submission mechanics.** Build Before Q-Day has no separate “submit” button: at
2026-12-02 23:59 UTC the project becomes read-only and that version is what the
checks and the jury see. The project page is live and editable until then.

---

## 10. Judge-facing summary (one paragraph)

QoreGuard is a complete, testnet-demonstrable answer to the hardest part of the AI-agent track: giving an agent enough authority to be useful without giving it enough to be dangerous. The owner's intent is post-quantum signed, the agent's authority is a scoped EVM window, the budget is a Solidity account with per-tx/daily/count/target/duration limits and a kill switch, and the contract verifies the owner's ML-DSA-87 signature itself on QoreChain testnet. The repository includes a no-testnet dry-run with the real contract, 40 tests, a pinned-API gate, JSON receipts, a cover image and a 1:17 demo video.

## Verify on-chain (EVM lane)

The QoreChain block explorer (https://explore.qore.network) indexes the native
lane; the policy and its EVM transactions live on the EVM lane (chain 9800), so the
explorer's `/tx/` pages do not list them. **The explorer also opens on Mainnet —
press “Testnet” in its header first.** Use one of these instead:

- **Evidence page (does the checks in your browser):**
  <https://matrixneoaiagent.github.io/qoreguard/>
- **Policy account (unified address, explorer):**
  https://explore.qore.network/address/0x1f629820fed78b34e8ff4976a028430059e37874
- **RPC receipt for any hash above** (no auth):

```bash
curl -s -X POST https://evm-testnet.qore.host -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0x7fc1c8311a15de49328cf3dd7d4fb7dd9fbe91287ca59cba0a1009af6b7b0d47"]}'
```

`result.contractAddress` is the policy; `status` is `0x1`. The same call works
for the spend, pause and kill hashes in the table above. The full receipt log
is committed at `demo/receipts/testnet-1795808336544.json`.
