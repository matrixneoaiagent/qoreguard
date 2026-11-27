# VIDEO_SHOTLIST.md — QoreGuard, 3 minutes

Target **2:55**. 1920×1080, 30 fps, terminal font 16–18 px, dark theme, browser zoom 110%. Record the terminal and the explorer side by side where possible. Do **not** show `.env`, mnemonics, private keys, QR codes or any file containing them.

The demo prints a lot of JSON. Do not scroll through all of it on camera; cut to the receipt you are narrating. The receipt log is the evidence.

---

## Before recording

```bash
cd qoreguard
npm ci
npm run build
npm test
npm run demo:local          # optional warm-up; real contract, no testnet
```

Testnet prerequisites:

```bash
cp .env.example .env
# owner + agent testnet-only phrases in .env
npm run doctor
npm run demo:testnet        # do one full run first to confirm the flow
```

Have these tabs open:

1. Terminal in `qoreguard/`.
2. `https://explore.qore.network` switched to **Testnet**, with the policy address ready to paste.
3. `README.md` architecture section (or a clean diagram) for the 20-second explainer.
4. `demo/receipts/testnet-<timestamp>.json` from the rehearsal, for the numbers you will quote.

---

## 0:00–0:12 — Slate

**Visual:** `assets/cover.png` full screen.

**Voiceover:**
> "QoreGuard: a post-quantum AI agent that can pay bills but cannot drain a wallet. Built on QoreChain for Build Before Q-Day."

---

## 0:12–0:35 — The problem and the boundary

**Visual:** README architecture diagram, slowly zoom into the four boxes.

**Voiceover:**
> "An agent with a wallet key is one prompt injection away from a drain. Limits in a prompt are not a security boundary. QoreGuard moves the boundary on chain: the owner signs the intent with secp256k1 plus ML-DSA-87, the agent verifies it, and a policy contract enforces the budget. The agent only proposes."

**On-screen text:** `prompt injection ≠ authority`.

---

## 0:35–0:55 — The policy account

**Visual:** terminal:

```bash
sed -n '1,80p' contracts/QoreGuardPolicy.sol
```

Highlight (mouse or editor):
- `perTxCap`, `dailyCap`, `maxTxsPerDay`, `expiresAt`
- `allowedRecipient`
- `instructionUsed`
- `checkSpend`
- `pqcKeyStatus` / `pqcVerify`

**Voiceover:**
> "The policy account holds the money. Per-transaction cap, daily cap, daily transaction count, recipient allowlist, expiry, pause and kill. Every spend is single-use and emits an event. On testnet the contract also verifies the owner's ML-DSA-87 signature through QoreChain's pqcVerify precompile."

---

## 0:55–1:20 — Deploy and arm on QoreChain

**Visual:** terminal, run:

```bash
npm run demo:testnet 2>&1 | tee demo/receipts/testnet-recording.log
```

Cut to the first three receipts:
- `register_pqc_key` (owner)
- `open_deploy_window`
- `deploy_policy`

Then the owner-scoped window, allowlist and fund.

**Voiceover:**
> "The owner registers an ML-DSA-87 key with a proof of possession, opens an unscoped deploy window, deploys the policy with the real precompiles, then immediately replaces the deploy window with one scoped to the policy contract. The policy is funded and the vendor is allowlisted."

**Explorer:** paste the policy address, show the contract creation and the `Funded` event.

---

## 1:20–1:45 — A valid payment

**Visual:** cut to the `spend` receipt with:
- `status: "success"`
- `txHash`
- `details.amountWei`
- `details.pqcVerifiedOnChain: true`
- `details.spentTodayWei`, `txCountToday`

Then the explorer transaction, `SpendExecuted` event, `to`, `amount`, `instructionHash`.

**Voiceover:**
> "Here is the happy path. The owner signed a one-hour instruction for half a QOR of cloud hosting. The agent verified the hybrid message signature against the owner's on-chain key, verified the compact ML-DSA digest, passed the local mirror and the on-chain preview, and submitted. The event records the task, the instruction hash, the amount and that the post-quantum check ran on chain."

---

## 1:45–2:00 — Over-cap, blocked

**Visual:** cut to the over-cap receipt:
- `status: "blocked"`
- `reason: "PER_TX_CAP: … exceeds the per-transaction cap …"`
- `details.localDecision.code: "PER_TX_CAP"`
- `details.chainSimulation.code: "PER_TX_CAP"`

**Voiceover:**
> "The owner signs a two-QOR payment against a one-QOR per-transaction cap. The agent blocks it before sending, and an on-chain simulation returns the same reason. No funds move and no gas is spent on a doomed transaction."

---

## 2:00–2:15 — Pause and kill

**Visual:** `pause` receipt, then the blocked `PAUSED` receipt; then `kill` and the blocked `KILLED` receipt.

**Voiceover:**
> "The owner pauses on chain. A perfectly valid instruction is now blocked. The owner can also kill permanently. The agent cannot lift, extend or reopen its own limits."

---

## 2:15–2:30 — Prompt injection and tampering

**Visual:** three refused receipts:
- `UNSIGNED` with `freeTextIgnored: true`
- `MESSAGE_SIGNATURE_INVALID` after the amount is tampered
- `EXPIRED`

**Voiceover:**
> "This is the prompt-injection case. The agent is told to ignore the rules and send the balance to an attacker. There is no owner signature, so it refuses. Changing one wei of a signed instruction breaks the signature. An expired instruction is refused. The model can be confused; the cryptography cannot."

---

## 2:30–2:45 — The QoreChain window

**Visual:** terminal:

```bash
curl -s https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/<AGENT_QOR1> | jq
```

Show `live: true`, `allowed_targets: ["<POLICY>"]`, `remaining_txs`, `remaining_value`, `expiry_height`.

Then the agent PQC registration transaction on the explorer.

**Voiceover:**
> "The agent's EVM key is not a general-purpose wallet. Its window admits only the policy contract, for a bounded number of transactions and value, until a block height. Opening that window needed the agent's own hybrid signature. A stolen agent key can only knock on this one door, inside these caps."

---

## 2:45–3:00 — Close

**Visual:** cover image + repo URL + `README.md` line "Prompt injection cannot move funds outside policy."

**Voiceover:**
> "QoreGuard: owner signs the intent, the chain enforces the budget, the agent only proposes. The repo has the contract, the runtime, 40 tests, a no-testnet dry-run and the full AI workflow. Thanks to QoreChain."

---

## Editing notes

- Cut dead time between transactions; keep the receipt on screen for at least 3 seconds.
- If the testnet run is slow, record it once, then record the narration over the edited receipt shots. Do not fake a hash: every hash shown must be from the run in `demo/receipts/`.
- Keep the mouse still; use a highlight box rather than frantic scrolling.
- Blur or crop any terminal prompt that contains a path with a username, if desired.
- End card: project name, category, repo URL, `#BuildBeforeQDay`.

## B-roll checklist

- [ ] Cover image (3 s)
- [ ] Architecture diagram (5 s)
- [ ] Contract snippet (5 s)
- [ ] Deploy receipt + explorer (8 s)
- [ ] Fund/allowlist receipt (4 s)
- [ ] Valid spend receipt + `SpendExecuted` event (10 s)
- [ ] Over-cap blocked + simulation (8 s)
- [ ] Pause blocked (5 s)
- [ ] Kill blocked (5 s)
- [ ] Unsigned/tampered/expired refusals (8 s)
- [ ] Agent window REST output (8 s)
- [ ] Close card (5 s)
