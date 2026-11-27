import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  createClient,
  deriveUnifiedAccount,
  fetchEvmWindow,
  fetchPqcStatus,
  msg,
  openEvmWindowMsg,
  pqcStatusPublicKey,
  signProofOfPossession,
  waitForTx,
  type EvmWindow,
  type UnifiedAccount
} from "@qorechain/sdk";
import { bytesToHex, hexToBytes, type Hex } from "viem";

export interface QoreEndpoints {
  rest: string;
  rpc: string;
  evmRpc: string;
}

export interface QoreNetwork {
  chainId: string;
  evmChainId: number;
  endpoints: QoreEndpoints;
}

export const QORE_TESTNET: QoreNetwork = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  endpoints: {
    rest: "https://api-testnet.qore.host",
    rpc: "https://rpc-testnet.qore.host",
    evmRpc: "https://evm-testnet.qore.host"
  }
};

export interface NativeTxResult {
  txHash: string;
  height?: number;
  code: number;
  rawLog?: string;
  explorerUrl: string;
}

const FEE = {
  register: { amount: [{ denom: "uqor", amount: "60000" }], gas: "600000" },
  window: { amount: [{ denom: "uqor", amount: "40000" }], gas: "400000" },
  bankSend: { amount: [{ denom: "uqor", amount: "25000" }], gas: "250000" }
} as const;

/**
 * QoreChain Native-lane helper for one unified eth-native account.
 *
 * Native transactions are signed with both secp256k1 and ML-DSA-87 through
 * `EthNativeSigner`. Registration is the one classical-signed bootstrap
 * transaction the chain accepts. EVM transactions are classically signed, but
 * the scoped EVM window that authorises them is hybrid-signed here.
 */
export class QoreAccount {
  readonly account: UnifiedAccount;
  readonly network: QoreNetwork;
  private readonly client: ReturnType<typeof createClient>;
  private transport?: StargateClient;

  constructor(account: UnifiedAccount, network: QoreNetwork = QORE_TESTNET) {
    this.account = account;
    this.network = network;
    this.client = createClient({
      network: "testnet",
      endpoints: {
        rest: network.endpoints.rest,
        rpc: network.endpoints.rpc,
        evmRpc: network.endpoints.evmRpc
      }
    });
  }

  static async fromMnemonic(mnemonic: string, index = 0, network: QoreNetwork = QORE_TESTNET): Promise<QoreAccount> {
    const account = await deriveUnifiedAccount(mnemonic.trim(), index);
    return new QoreAccount(account, network);
  }

  get cosmos(): string {
    return this.account.cosmos;
  }

  get evm(): `0x${string}` {
    return this.account.evm as `0x${string}`;
  }

  get pqPublicKeyHex(): Hex {
    return bytesToHex(this.account.pqc.publicKey);
  }

  async nativeBalanceUqor(): Promise<bigint> {
    const response = await this.client.rest.getAllBalances(this.account.cosmos);
    const uqor = response.balances.find((coin) => coin.denom === "uqor");
    return uqor ? BigInt(uqor.amount) : 0n;
  }

  async pqcStatus() {
    return fetchPqcStatus({ rest: this.network.endpoints.rest, address: this.account.cosmos });
  }

  async registeredPqKey(): Promise<{ registered: boolean; key?: Uint8Array; proven?: boolean }> {
    const status = await this.pqcStatus();
    return {
      registered: status.registered,
      key: pqcStatusPublicKey(status),
      proven: status.possessionProven
    };
  }

  /** Read the owner's (or any account's) registered ML-DSA-87 key, fail closed. */
  async requireRegisteredPqKey(): Promise<Uint8Array> {
    const status = await this.pqcStatus();
    if (!status.registered) {
      throw new Error(`${this.account.cosmos} has no registered ML-DSA-87 key on ${this.network.chainId}`);
    }
    if (status.possessionProven === false) {
      throw new Error(
        `${this.account.cosmos} registered its ML-DSA-87 key without a proof of possession; rotate it before trusting it`
      );
    }
    const key = pqcStatusPublicKey(status);
    if (!key || key.length === 0) {
      throw new Error(`the chain did not return a usable ML-DSA-87 key for ${this.account.cosmos}`);
    }
    return key;
  }

  /**
   * Register the account's ML-DSA-87 key once, classically signed (the chain's
   * bootstrap exemption). Idempotent: reads the registered key first and throws
   * on a different key instead of paying for a refused re-registration.
   */
  async registerPqcIfNeeded(): Promise<{ alreadyRegistered: boolean; txHash?: string }> {
    const status = await this.pqcStatus();
    if (status.registered) {
      const registered = pqcStatusPublicKey(status);
      if (!registered) {
        throw new Error(
          `account ${this.account.cosmos} reports a registered ML-DSA-87 key but the node did not return it; refusing to assume it is ours`
        );
      }
      if (bytesToHex(registered) !== this.pqPublicKeyHex) {
        throw new Error(
          `account ${this.account.cosmos} already has a different ML-DSA-87 key; rotate it explicitly, do not re-register`
        );
      }
      if (status.possessionProven === false) {
        throw new Error(
          `account ${this.account.cosmos} has a key without a proof of possession; rotate it before the demo`
        );
      }
      return { alreadyRegistered: true };
    }

    const proof = signProofOfPossession({
      chainId: this.network.chainId,
      account: this.account.cosmos,
      keypair: this.account.pqc
    });
    const register = buildRegisterPqcKeyMsg(this.account.cosmos, {
      pqcKeypair: this.account.pqc,
      ecdsaPubkey: hexToBytes(this.account.publicKey as Hex),
      keyType: "hybrid",
      proofOfPossession: proof
    });

    const result = await this.broadcast([register], FEE.register, "classical", "qoreguard: register ML-DSA-87 key");

    // The transaction is included, but the REST read can lag by a block.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const after = await this.pqcStatus();
      if (after.registered) {
        const registered = pqcStatusPublicKey(after);
        if (!registered) throw new Error("registration landed but the node returned no key");
        if (bytesToHex(registered) !== this.pqPublicKeyHex) {
          throw new Error("registration landed but the chain holds a different key");
        }
        if (after.possessionProven === false) {
          throw new Error("registration landed without a proof of possession");
        }
        return { alreadyRegistered: false, txHash: result.txHash };
      }
      await sleep(1000);
    }
    throw new Error(`registration ${result.txHash} was included but the key is not readable after 30s`);
  }

  /** Open (or replace) the account's EVM authorization window, hybrid-signed. */
  async openEvmWindow(opts: {
    blocks: number;
    maxTxs: number;
    maxValueUqor: bigint;
    allowedTargets?: `0x${string}`[];
    nativeOnly?: boolean;
  }): Promise<NativeTxResult> {
    const message = openEvmWindowMsg({
      sender: this.account.cosmos,
      blocks: opts.blocks,
      maxTxs: opts.maxTxs,
      maxValue: opts.maxValueUqor.toString(),
      ...(opts.nativeOnly ? { nativeOnly: true } : {}),
      ...(opts.allowedTargets && opts.allowedTargets.length > 0
        ? { allowedTargets: opts.allowedTargets }
        : {})
    });
    return this.broadcast([message], FEE.window, "hybrid", "qoreguard: open scoped EVM window");
  }

  async closeEvmWindow(): Promise<NativeTxResult> {
    const { closeEvmWindowMsg } = await import("@qorechain/sdk");
    return this.broadcast(
      [closeEvmWindowMsg(this.account.cosmos)],
      FEE.window,
      "hybrid",
      "qoreguard: close EVM window"
    );
  }

  async window(): Promise<EvmWindow> {
    return fetchEvmWindow({ rest: this.network.endpoints.rest, address: this.account.cosmos });
  }

  /** Hybrid-signed native QOR transfer (used to fund the agent's gas). */
  async sendNative(to: string, amountUqor: bigint): Promise<NativeTxResult> {
    const message = msg.bank.send({
      fromAddress: this.account.cosmos,
      toAddress: to,
      amount: [{ denom: "uqor", amount: amountUqor.toString() }]
    });
    return this.broadcast([message], FEE.bankSend, "hybrid", "qoreguard: fund agent gas");
  }

  private async broadcaster(): Promise<StargateClient> {
    if (!this.transport) this.transport = await StargateClient.connect(this.network.endpoints.rpc);
    return this.transport;
  }

  private async accountAuth(): Promise<{ accountNumber: bigint; sequence: bigint }> {
    const url = `${this.network.endpoints.rest}/cosmos/auth/v1beta1/accounts/${this.account.cosmos}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`account read failed: HTTP ${response.status} for ${this.account.cosmos}`);
    const body = (await response.json()) as {
      account?: {
        account_number?: string;
        sequence?: string;
        base_account?: { account_number?: string; sequence?: string };
      };
    };
    const base = body.account?.base_account ?? body.account;
    if (!base?.account_number) throw new Error(`no account_number in ${url}`);
    return {
      accountNumber: BigInt(base.account_number),
      sequence: BigInt(base.sequence ?? "0")
    };
  }

  private async broadcast(
    messages: Parameters<EthNativeSigner["signAndBroadcast"]>[1]["messages"],
    fee: (typeof FEE)[keyof typeof FEE],
    mode: "hybrid" | "classical",
    memo: string
  ): Promise<NativeTxResult> {
    const auth = await this.accountAuth();
    const signer = new EthNativeSigner(this.account, {
      rest: this.network.endpoints.rest,
      signMode: mode
    });
    const transport = await this.broadcaster();
    const result = await signer.signAndBroadcast(transport as never, {
      chainId: this.network.chainId,
      accountNumber: auth.accountNumber,
      sequence: auth.sequence,
      messages,
      fee,
      memo
    });
    if (result.code !== 0) {
      throw new Error(
        `native tx ${result.transactionHash} failed with code ${result.code}: ${result.rawLog ?? "no log"}`
      );
    }
    const included = await waitForTx(this.client.rest, result.transactionHash, { timeoutMs: 120_000 });
    return {
      txHash: result.transactionHash,
      height: included.height,
      code: included.code,
      rawLog: included.rawLog,
      explorerUrl: `https://explore.qore.network/tx/${result.transactionHash}`
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function envMnemonic(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(`${name} is required (testnet-only mnemonic; see .env.example)`);
  }
  return value.trim();
}
