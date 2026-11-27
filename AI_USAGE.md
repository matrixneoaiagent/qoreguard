# AI_USAGE.md — how QoreGuard was built with AI agents

QoreGuard was built in an **orchestrator + coding-agent** workflow. The orchestrator set the product, the security rules and the acceptance gates; an AI coding agent working in OpenCode (DeepSeek V4.1 Flash 1017) did the research, implementation, test generation, adversarial review and documentation. Every claim below is backed by a command in this repository that anyone can rerun.

This file is also the entry for the **Best AI-Native Build** special award.

---

## 1. Why this is an AI-native build

The AI was not used as a code autocomplete on a pre-existing project. The workflow was:

1. **Research agent** — read the QoreChain fest brief, prize conditions, docs, SDK repo and workshop material, and produced a requirement matrix before any code was written.
2. **API-verification agent** — installed the pinned packages, inspected the published `.d.ts` files, and ran offline probes to capture the *actual* signatures of `EthNativeSigner`, `signMessage`/`verifyMessage`, `openEvmWindowMsg`, `buildRegisterPqcKeyMsg` and `verifyHybridTx`. It rejected guessed APIs.
3. **Implementation agent** — wrote the Solidity policy account, the TypeScript runtime, the QoreChain adapter and the viem policy client.
4. **Adversarial reviewer** — was asked to break the design: replay the same instruction, tamper with amounts, strip the ML-DSA layer, steal the agent key, pause/kill bypass, daily-cap reset, reentrancy. The findings became tests.
5. **Test agent** — generated the 10 contract tests and 30 unit tests, then triaged failures until the suite was green.
6. **Documentation agent** — wrote the README, the requirement mapping, the video shot list and this file from the verified code and command output, not from marketing copy.

The orchestrator made the product and security decisions: choose the **Post-Quantum AI Agents** track, keep the agent's authority on chain, require on-chain `pqcVerify` rather than trusting the runtime, keep the demo testnet-only, and refuse to register, deploy, or use private keys from the AI session.

---

## 2. Concrete prompts used

These are excerpts from the task briefs given to the agents. They are included because the constraints are what made the output verifiable.

**Research / API verification**

> "Use the SDK exactly as documented (validate imports against the published package or repo; do not invent APIs — if an API is unavailable, write an adapter with a documented TODO and prove the rest with local tests)."

> "Install the exact versions, inspect the published `.d.ts`, and run an offline probe for each API you intend to use. Record the function signatures and the package version."

**Contract**

> "Build a policy contract that gives an AI agent a scoped budget: per-transaction cap, daily cap, allowlisted recipients, expiry, owner pause/kill; every spend emits an event. Add an on-chain ML-DSA-87 check using QoreChain's `pqcVerify` and `pqcKeyStatus` precompiles."

> "Assume the agent key is stolen and the prompt is injected. What can the attacker still do? Turn every answer into a test."

**Messaging**

> "The agent must refuse unsigned or invalid instructions. Bind the instruction to the exact policy, agent, chain, recipient, amount, task and expiry. Use QoreSign's hybrid message signature and a compact digest the contract can verify."

**Demo**

> "The demo must run without testnet, print JSON receipts with tx hashes/addresses, and fail loudly if a blocked payment actually moves funds."

**Docs**

> "Map every category requirement to a file and a test. Do not claim an API or a network feature that is not in the published docs. Document the one adapter and the mainnet precompile limitation."

---

## 3. What the AI generated

| Area | Generated artifact | Verification |
|---|---|---|
| Research | Requirement matrix, network facts, precompile ABI, window bounds, submission fields | Cross-checked against `docs.qorechain.io`, `build.qorechain.io/prizes`, `/rules`, `/start` |
| Contract | `contracts/QoreGuardPolicy.sol`, `contracts/mocks/MockPqc.sol` | 10 Hardhat tests; ABI drift test |
| Policy mirror | `src/policyEngine.ts`, `src/localPolicyClient.ts` | 9 Vitest tests; same reason codes as Solidity |
| Messaging | `src/messaging.ts` | 9 Vitest tests, including tamper, replay, expiry, classical-only |
| Agent | `src/agent.ts` | 9 Vitest tests |
| QoreChain adapter | `src/qore.ts` | Offline hybrid-signature test; `npm run check:api` |
| Demo | `demo/local.ts`, `demo/testnet.ts`, `src/scenario.ts` | `npm run demo:local` end to end |
| Docs | README, SUBMISSION, VIDEO_SHOTLIST, this file | Reviewed against the code |

The AI wrote the majority of the lines. That is the point of the award: the workflow, the verification gates and the human decisions are documented, not hidden.

---

## 4. What the human / orchestrator contributed

- Chose the opportunity and the **Post-Quantum AI Agents** category.
- Set the hard rules: no registration, no deployment, no private keys, no mainnet, no paid entry; testnet-only demo.
- Rejected the first, simpler design that trusted the agent's local policy check. Required the **on-chain** `checkSpend` preview and the **on-chain** `pqcVerify` path.
- Required the agent to have its **own scoped EVM window**, not an unscoped key.
- Required a local dry-run that uses the real Solidity, not a mock of the policy.
- Reviewed the output, ran the commands, and will perform registration, faucet funding, testnet deployment, and the video recording.
- Owns the final submission and any wallet actions.

No private key, seed phrase, password, API key or personal data was given to the AI. The test suite uses the public BIP-39 test phrase; the local demo generates a fresh throwaway phrase at runtime; the testnet runner reads testnet-only phrases from `.env`, which is gitignored.

---

## 5. Verification evidence

The workflow used executable gates, not "looks right":

```bash
npm run check:api
# ok version @qorechain/sdk@0.14.0 … viem@2.38.5
# ok sdk.EthNativeSigner / openEvmWindowMsg / buildRegisterPqcKeyMsg / …
# ok qoresign.signMessage / verifyMessage / pqSign / pqVerify
# All pinned QoreChain imports are present.

npm run test:contract
# 10 passing

npm run test:unit
# 4 files, 30 tests passed

npm run demo:local
# 13 JSON receipts; valid spend succeeds; over-cap, paused and killed spends blocked;
# unsigned, tampered and expired instructions refused.
```

The hybrid test is the important one for the "post-quantum" claim: it does not call testnet. It signs a real `MsgOpenEVMWindow` with `EthNativeSigner`, then verifies the resulting `TxRaw` with QoreSign's `verifyHybridTx`:

```json
{ "valid": true, "classical": true, "pq": { "valid": true, "signBytesVersion": "v2" } }
```

That is a real secp256k1 signature plus a real ML-DSA-87 signature over the QoreChain v2 hybrid sign-bytes, produced offline.

---

## 6. What the AI got wrong (and how it was caught)

Honest failure notes are more useful than a clean story.

1. **Owner address mismatch.** The first agent runtime compared the policy's `owner` (`0x…`) with the message signer (`qor1…`) and blocked every valid payment with `WRONG_OWNER`. The agent tests caught it. Fixed by separating `owner` (EVM address in the policy) from `ownerSigner` (qor1 address in the message channel).
2. **Wrong unit expectation.** A test expected a 9 QOR balance after a 0.1 QOR spend; the correct value is 9.9. The test, not the code, was wrong. Fixed the assertion.
3. **Base64 vs hex.** The compact ML-DSA signature is stored as base64 in the envelope but the contract call takes `bytes` (hex). The first version passed the base64 string to viem. Fixed with `base64ToHex` and covered by the messaging/agent tests.
4. **Ethers v6 custom-error shape.** The Hardhat tests initially looked for `error.revert.name`; the provider exposes the ABI-encoded `error.data` and a message instead. The helper now parses the custom-error message, and the tests pass.
5. **TypeScript toolchain friction.** `ts-node` reported a spurious implicit-any in the Hardhat runner while `tsc` passed. The project separates concerns: Hardhat transpiles only (`transpileOnly: true`), and `npm run build` / `npm run typecheck` is the type gate. This is documented rather than hidden.
6. **Daily-cap test assumed the wrong order.** The contract checks per-tx before daily, so an over-cap amount returns `PER_TX_CAP` even if it would also exceed the daily cap. The test was rewritten to check the intended limit.

Each fix is a small, reviewable commit; the final suite is green.

---

## 7. Reusable lessons for AI-assisted protocol work

1. **Make the chain the source of truth.** A local policy mirror is useful for UX and gas, but the contract must enforce the same rules. Run the same table against both.
2. **Verify the published API, not the model's memory.** The `.d.ts` probe and `check:api` gate caught version and signature assumptions before they became runtime failures.
3. **Give the adversarial agent a concrete power.** "You have the agent key and a prompt injection; what can you do?" produced better tests than "review this code".
4. **Test the negative path with real cryptography.** Stripping the ML-DSA layer, flipping one byte of the compact signature, and tampering with the amount are cheap tests that prove the security claim.
5. **Separate the demo from the deployment.** A local run with the real Solidity catches 90% of the bugs before a funded testnet run.
6. **Do not let the AI touch secrets.** The AI writes code and commands; the orchestrator holds the keys and performs the on-chain actions.

---

## 8. Reproducing the AI workflow

The repository is the transcript:

- `README.md` — the requirement mapping and verified SDK usage.
- `test/` — the adversarial cases the reviewer proposed.
- `scripts/check-sdk-api.ts` — the "do not invent APIs" gate.
- `demo/local.ts` — the executable proof that the scenario works without testnet.
- `SUBMISSION.md` — the exact fields the fest asks for.

Run `npm run verify` and you are running the same gates the AI used.
