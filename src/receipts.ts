import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TxReceipt } from "./types";

export class ReceiptLog {
  readonly scenario: string;
  readonly network: "local" | "testnet";
  readonly startedAt = new Date().toISOString();
  private readonly receipts: TxReceipt[] = [];

  constructor(scenario: string, network: "local" | "testnet") {
    this.scenario = scenario;
    this.network = network;
  }

  record(receipt: TxReceipt, options: { print?: boolean } = {}): TxReceipt {
    this.receipts.push(receipt);
    if (options.print !== false) {
      console.log(`\n--- ${receipt.status.toUpperCase()} · ${receipt.action} ---`);
      console.log(JSON.stringify(receipt, jsonReplacer, 2));
    }
    return receipt;
  }

  all(): TxReceipt[] {
    return [...this.receipts];
  }

  summary(): Record<string, unknown> {
    const counts = this.receipts.reduce<Record<string, number>>((acc, receipt) => {
      acc[receipt.status] = (acc[receipt.status] ?? 0) + 1;
      return acc;
    }, {});
    return {
      schema: "qoreguard/demo-summary/v1",
      scenario: this.scenario,
      network: this.network,
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
      counts,
      receipts: this.receipts
    };
  }

  write(path: string): string {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(this.summary(), jsonReplacer, 2)}\n`, "utf8");
    return path;
  }
}

export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export function step(title: string): void {
  console.log(`\n============================================================`);
  console.log(title);
  console.log(`============================================================`);
}
