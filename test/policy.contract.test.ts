import { expect } from "chai";
import { encodeAbiParameters, keccak256, toBytes, type Hex } from "viem";
import { validateAbiAgainstArtifact } from "../src/deploy";
import { computeInstructionDigest, INSTRUCTION_DOMAIN } from "../src/messaging";

const hre = require("hardhat") as any;
const { ethers } = hre;

const DAY = 86_400;
const PER_TX = ethers.parseEther("1");
const DAILY = ethers.parseEther("3");

async function latestTimestamp(): Promise<number> {
  const block = await ethers.provider.getBlock("latest");
  return Number(block.timestamp);
}

async function increaseTime(seconds: number): Promise<void> {
  await hre.network.provider.send("evm_increaseTime", [seconds]);
  await hre.network.provider.send("evm_mine", []);
}

async function deployPolicy(opts: {
  agent: string;
  perTx?: bigint;
  daily?: bigint;
  maxTxs?: number;
  expiresAt?: number;
  pqcVerify?: string;
  pqcKeyStatus?: string;
  requireOnChainPqc?: boolean;
}) {
  const now = await latestTimestamp();
  const factory = await ethers.getContractFactory("QoreGuardPolicy");
  const policy = await factory.deploy(
    opts.agent,
    BigInt(opts.expiresAt ?? now + 7 * DAY),
    opts.perTx ?? PER_TX,
    opts.daily ?? DAILY,
    opts.maxTxs ?? 5,
    opts.pqcVerify ?? ethers.ZeroAddress,
    opts.pqcKeyStatus ?? ethers.ZeroAddress,
    opts.requireOnChainPqc ?? false
  );
  await policy.waitForDeployment();
  await policy.fund({ value: ethers.parseEther("10") });
  return policy;
}

async function expectRevert(promise: Promise<unknown>, expectedName: string, expectedArg?: string) {
  try {
    await promise;
    expect.fail(`expected ${expectedName} but the call succeeded`);
  } catch (error) {
    const message = error instanceof Error ? error.message : JSON.stringify(error);
    const match = message.match(/custom error '([A-Za-z0-9_]+)\(([^)]*)\)'/);
    expect(match?.[1], message).to.equal(expectedName);
    if (expectedArg !== undefined) {
      const args = match?.[2] ? JSON.parse(`[${match[2]}]`) : [];
      expect(args[0]).to.equal(expectedArg);
    }
  }
}

describe("QoreGuardPolicy", () => {
  let owner: any;
  let agent: any;
  let vendor: any;
  let other: any;

  beforeEach(async () => {
    [owner, agent, vendor, other] = await ethers.getSigners();
  });

  it("pays an allowlisted recipient and emits SpendExecuted", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    await policy.setAllowedRecipient(vendor.address, true);

    const taskId = ethers.id("invoice-1");
    const ix = ethers.id("instruction-1");
    const before = await ethers.provider.getBalance(vendor.address);
    const tx = await policy.connect(agent).spend(vendor.address, ethers.parseEther("0.5"), taskId, ix, "0x");
    const receipt = await tx.wait();
    const after = await ethers.provider.getBalance(vendor.address);
    expect(after - before).to.equal(ethers.parseEther("0.5"));

    const event = receipt.logs
      .map((log: any) => {
        try {
          return policy.interface.parseLog(log);
        } catch {
          return undefined;
        }
      })
      .find((parsed: any) => parsed?.name === "SpendExecuted");
    expect(event.args.to).to.equal(vendor.address);
    expect(event.args.amount).to.equal(ethers.parseEther("0.5"));
    expect(event.args.pqcVerifiedOnChain).to.equal(false);

    const [ok, reason] = await policy.checkSpend(
      vendor.address,
      ethers.parseEther("0.1"),
      ethers.id("invoice-2"),
      ethers.id("instruction-2"),
      "0x"
    );
    expect(ok).to.equal(true);
    expect(reason).to.equal("OK");
    expect(await policy.spendCount()).to.equal(1n);
  });

  it("enforces per-transaction, daily and transaction-count caps", async () => {
    const policy = await deployPolicy({ agent: agent.address, maxTxs: 3 });
    await policy.setAllowedRecipient(vendor.address, true);

    const [overOk, overReason] = await policy.checkSpend(
      vendor.address,
      ethers.parseEther("1.01"),
      ethers.id("t1"),
      ethers.id("i1"),
      "0x"
    );
    expect(overOk).to.equal(false);
    expect(overReason).to.equal("PER_TX_CAP");
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("1.01"), ethers.id("t1"), ethers.id("i1"), "0x"),
      "PolicyViolation",
      "PER_TX_CAP"
    );

    await policy.connect(agent).spend(vendor.address, ethers.parseEther("1"), ethers.id("t2"), ethers.id("i2"), "0x");
    await policy.connect(agent).spend(vendor.address, ethers.parseEther("1"), ethers.id("t3"), ethers.id("i3"), "0x");
    await policy.connect(agent).spend(vendor.address, ethers.parseEther("1"), ethers.id("t4"), ethers.id("i4"), "0x");
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.5"), ethers.id("t5"), ethers.id("i5"), "0x"),
      "PolicyViolation",
      "DAILY_CAP"
    );

    const small = await deployPolicy({ agent: agent.address, perTx: ethers.parseEther("0.1"), daily: ethers.parseEther("1"), maxTxs: 2 });
    await small.setAllowedRecipient(vendor.address, true);
    await small.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("s1"), ethers.id("si1"), "0x");
    await small.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("s2"), ethers.id("si2"), "0x");
    await expectRevert(
      small.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("s3"), ethers.id("si3"), "0x"),
      "PolicyViolation",
      "DAILY_TX_LIMIT"
    );
  });

  it("enforces the allowlist and the agent role", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    await policy.setAllowedRecipient(vendor.address, true);
    await expectRevert(
      policy.connect(agent).spend(other.address, ethers.parseEther("0.1"), ethers.id("t"), ethers.id("i"), "0x"),
      "PolicyViolation",
      "RECIPIENT_NOT_ALLOWED"
    );
    await expectRevert(
      policy.connect(owner).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("t"), ethers.id("i"), "0x"),
      "NotAgent"
    );
    await expectRevert(policy.connect(agent).setAllowedRecipient(other.address, true), "NotOwner");
  });

  it("rejects replay, zero task and zero instruction", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    await policy.setAllowedRecipient(vendor.address, true);
    const ix = ethers.id("one-time");
    await policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("t"), ix, "0x");
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("t2"), ix, "0x"),
      "PolicyViolation",
      "INSTRUCTION_REUSED"
    );
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.ZeroHash, ethers.id("i2"), "0x"),
      "PolicyViolation",
      "INVALID_TASK"
    );
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("t3"), ethers.ZeroHash, "0x"),
      "PolicyViolation",
      "INVALID_INSTRUCTION"
    );
  });

  it("pauses, resumes, expires and kills", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    await policy.setAllowedRecipient(vendor.address, true);
    await policy.pause();
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("p1"), ethers.id("pi1"), "0x"),
      "PolicyViolation",
      "PAUSED"
    );
    await policy.resume();
    await policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("p2"), ethers.id("pi2"), "0x");

    const expiring = await deployPolicy({ agent: agent.address, expiresAt: (await latestTimestamp()) + 60 });
    await expiring.setAllowedRecipient(vendor.address, true);
    await increaseTime(61);
    await expectRevert(
      expiring.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("e1"), ethers.id("ei1"), "0x"),
      "PolicyViolation",
      "EXPIRED"
    );

    await policy.kill();
    expect(await policy.killed()).to.equal(true);
    await expectRevert(policy.resume(), "InvalidPolicy", "KILLED");
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("k1"), ethers.id("ki1"), "0x"),
      "PolicyViolation",
      "KILLED"
    );
  });

  it("lets the owner withdraw at any time and enforces the balance", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    await policy.setAllowedRecipient(vendor.address, true);
    const before = await ethers.provider.getBalance(owner.address);
    const tx = await policy.withdraw(other.address, ethers.parseEther("9.5"));
    await tx.wait();
    const after = await ethers.provider.getBalance(owner.address);
    expect(after > before - ethers.parseEther("1")).to.equal(true); // owner paid only gas
    expect(await ethers.provider.getBalance(await policy.getAddress())).to.equal(ethers.parseEther("0.5"));
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("1"), ethers.id("w1"), ethers.id("wi1"), "0x"),
      "PolicyViolation",
      "INSUFFICIENT_BALANCE"
    );
  });

  it("validates policy updates and exposes remainingToday", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    await policy.setAllowedRecipient(vendor.address, true);
    const [remaining, txs] = await policy.remainingToday();
    expect(remaining).to.equal(DAILY);
    expect(txs).to.equal(5n);
    const now = await latestTimestamp();
    await expectRevert(
      policy.setPolicy(agent.address, BigInt(now + DAY), ethers.parseEther("2"), ethers.parseEther("1"), 5),
      "InvalidPolicy",
      "PER_TX_ABOVE_DAILY"
    );
    await policy.setPolicy(other.address, BigInt(now + DAY), ethers.parseEther("0.5"), ethers.parseEther("1"), 4);
    expect(await policy.agent()).to.equal(other.address);
    await expectRevert(
      policy.connect(agent).spend(vendor.address, ethers.parseEther("0.1"), ethers.id("old"), ethers.id("oldi"), "0x"),
      "NotAgent"
    );
  });

  it("binds the on-chain digest to the exact spend fields", async () => {
    const policy = await deployPolicy({ agent: agent.address });
    const to = vendor.address as `0x${string}`;
    const amount = ethers.parseEther("0.25");
    const taskId = ethers.id("digest-task");
    const ix = ethers.id("digest-ix");
    const onChain = await policy.instructionDigest(to, amount, taskId, ix);
    const local = computeInstructionDigest({
      evmChainId: Number((await ethers.provider.getNetwork()).chainId),
      policy: (await policy.getAddress()) as `0x${string}`,
      agent: agent.address as `0x${string}`,
      to,
      amountWei: amount,
      taskIdHash: taskId as Hex,
      instructionHash: ix as Hex
    });
    expect(onChain).to.equal(local);

    const manual = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
          { type: "address" },
          { type: "address" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "bytes32" }
        ],
        [
          INSTRUCTION_DOMAIN,
          (await ethers.provider.getNetwork()).chainId,
          (await policy.getAddress()) as `0x${string}`,
          agent.address as `0x${string}`,
          to,
          amount,
          taskId as Hex,
          ix as Hex
        ]
      )
    );
    expect(onChain).to.equal(manual);
  });

  it("verifies the owner's ML-DSA-87 signature on chain through the configured verifier", async () => {
    const pubkey = `0x${"11".repeat(64)}`;
    const keyStatus = await (await ethers.getContractFactory("MockPqcKeyStatus")).deploy(
      owner.address,
      pubkey,
      true,
      true
    );
    await keyStatus.waitForDeployment();
    const verifier = await (await ethers.getContractFactory("MockPqcVerify")).deploy();
    await verifier.waitForDeployment();
    const policy = await deployPolicy({
      agent: agent.address,
      pqcVerify: await verifier.getAddress(),
      pqcKeyStatus: await keyStatus.getAddress(),
      requireOnChainPqc: true
    });
    await policy.setAllowedRecipient(vendor.address, true);

    const amount = ethers.parseEther("0.2");
    const taskId = ethers.id("pqc-task");
    const ix = ethers.id("pqc-ix");
    const digest = await policy.instructionDigest(vendor.address, amount, taskId, ix);
    const signature = `0x${"ab".repeat(100)}`;
    await verifier.setExpected(pubkey, signature, digest);

    const tx = await policy.connect(agent).spend(vendor.address, amount, taskId, ix, signature);
    const receipt = await tx.wait();
    const event = receipt.logs
      .map((log: any) => {
        try {
          return policy.interface.parseLog(log);
        } catch {
          return undefined;
        }
      })
      .find((parsed: any) => parsed?.name === "SpendExecuted");
    expect(event.args.pqcVerifiedOnChain).to.equal(true);

    await expectRevert(
      policy.connect(agent).spend(vendor.address, amount, ethers.id("pqc-task-2"), ethers.id("pqc-ix-2"), signature),
      "PolicyViolation",
      "BAD_OWNER_PQ_SIGNATURE"
    );

    const unproven = await (await ethers.getContractFactory("MockPqcKeyStatus")).deploy(owner.address, pubkey, true, false);
    await unproven.waitForDeployment();
    const strict = await deployPolicy({
      agent: agent.address,
      pqcVerify: await verifier.getAddress(),
      pqcKeyStatus: await unproven.getAddress(),
      requireOnChainPqc: true
    });
    await strict.setAllowedRecipient(vendor.address, true);
    await expectRevert(
      strict.connect(agent).spend(vendor.address, amount, taskId, ix, signature),
      "PolicyViolation",
      "OWNER_PQ_KEY_NOT_READY"
    );
  });

  it("has no drift between the hand-written ABI and the compiled artifact", async () => {
    const artifact = await hre.artifacts.readArtifact("QoreGuardPolicy");
    validateAbiAgainstArtifact(artifact.abi);
  });
});
