# Security model

QoreGuard is a hackathon build for the QoreChain testnet. Read this before using it with anything valuable.

## Trust boundaries

| Component | Trusted for | Not trusted for |
|---|---|---|
| `QoreGuardPolicy` contract | Enforcing caps, allowlist, expiry, pause/kill and replay protection | Correctness of the owner's payment intent |
| Owner ML-DSA-87 key | Authorising one exact instruction | Being online; the agent only needs the signed envelope |
| Owner EVM key | Deploying, configuring and pausing the policy | Spending alone: every spend also needs the owner's ML-DSA-87 signature when `requireOnChainPqc` is true |
| Agent runtime | Verifying, proposing, submitting | Anything outside the policy; it holds no owner key and no funds |
| Agent EVM key | Calling the policy inside its scoped window | Calling any other contract; the window's `allowedTargets` is the policy only |
| QoreChain PQC precompiles | Verifying ML-DSA-87 and reading the registered key | Being available on mainnet today |

## Invariants

1. A spend succeeds only if `msg.sender == agent`, the policy is not paused/killed/expired, the recipient is allowlisted, the amount is within the per-tx and daily caps, the transaction count is below the limit, the balance covers the amount, and the instruction hash has not been used.
2. When `requireOnChainPqc` is true, a spend also requires the owner to have a registered, possession-proven ML-DSA-87 key and a valid ML-DSA-87 signature over the exact compact digest.
3. The owner can withdraw at any time; the agent cannot withdraw, change the agent, change caps, add recipients, pause, resume or kill.
4. The agent's EVM window admits only the policy contract, up to `maxTxs`, `maxValue` and an expiry height. Opening a window advances the account nonce and requires the account's hybrid signature.
5. An owner instruction is single-use. Replaying the exact instruction is rejected off chain by the runtime and on chain by `instructionUsed`.

## Known limitations

- **Not audited.** The contract is small and tested but has not had an independent review. Do not deploy it on mainnet with real funds without one.
- **Owner trust.** The owner can withdraw or raise caps. QoreGuard constrains the agent, not the owner.
- **Mainnet precompiles.** `pqcVerify` and `pqcKeyStatus` are inactive on mainnet today. With `requireOnChainPqc=false`, the contract still enforces every policy limit and the runtime still verifies the ML-DSA-87 layer, but the contract cannot independently re-verify it.
- **EVM lane.** A QoreChain EVM transaction itself carries no ML-DSA-87 signature; the scoped window is the post-quantum authorisation. This is a property of the chain, not a QoreGuard choice.
- **No price oracle.** Caps are in QOR/wei. If the agent pays invoices in another asset, the owner must price them in the instruction.
- **Local mirror drift.** If the contract changes, `src/policyEngine.ts` must change in the same commit. The test table and the contract `checkSpend` are the guard.
- **Hot agent key.** The agent key is on the demo machine. The policy caps and the scoped window bound the damage; revoke/pause is the incident response.

## Reporting

This is a testnet hackathon project. For a security issue in QoreGuard, open a private report to the repository owner rather than a public issue. For QoreChain protocol issues, follow the QoreChain security process (the docs list `security@qore.network`).
