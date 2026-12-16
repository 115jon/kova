import { describe, expect, it } from "vitest";
import { memoryD1, migrationSql } from "../test-support/d1";
import { createSessionTransferCode, exchangeSessionTransferCode } from "./auth-ticket";

const APP = "https://app.example.com";

function codes() {
  const { sqlite, db } = memoryD1((sqlite) => sqlite.exec(migrationSql("0036_session_transfer_code.sql")));
  const issue = (expectedOrigin = APP, appId = "app_1", now?: number) =>
    createSessionTransferCode(db, { appId, sessionToken: "session_tok", expectedOrigin }, now);
  const rows = () => (sqlite.prepare("SELECT COUNT(*) AS n FROM session_transfer_code").get() as { n: number }).n;
  return { db, sqlite, issue, rows };
}

describe("session transfer codes", () => {
  it("stores only a hash of the code", async () => {
    const { sqlite, issue } = codes();
    const code = await issue();
    const row = sqlite.prepare("SELECT * FROM session_transfer_code").get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toContain(code);
    expect(row["code_hash"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gives the session to exactly one of two concurrent exchanges", async () => {
    const { db, issue, rows } = codes();
    const code = await issue();
    const results = await Promise.all([
      exchangeSessionTransferCode(db, code, "app_1", APP),
      exchangeSessionTransferCode(db, code, "app_1", APP),
    ]);
    expect(results.filter(Boolean)).toEqual([{ sessionToken: "session_tok" }]);
    expect(rows()).toBe(0);
  });

  it("refuses a reused code", async () => {
    const { db, issue } = codes();
    const code = await issue();
    await expect(exchangeSessionTransferCode(db, code, "app_1", APP)).resolves.toEqual({ sessionToken: "session_tok" });
    await expect(exchangeSessionTransferCode(db, code, "app_1", APP)).resolves.toBeNull();
  });

  it("refuses an expired code, and sweeps expired codes on the next issue", async () => {
    const { db, issue, rows } = codes();
    const issuedAt = Date.now() - 61_000;
    const code = await issue(APP, "app_1", issuedAt);
    await expect(exchangeSessionTransferCode(db, code, "app_1", APP)).resolves.toBeNull();
    expect(rows()).toBe(1);
    await issue();
    expect(rows()).toBe(1);
  });

  it("refuses another app or another origin, and leaves the code for its own", async () => {
    const { db, issue } = codes();
    const code = await issue();
    await expect(exchangeSessionTransferCode(db, code, "app_2", APP)).resolves.toBeNull();
    await expect(exchangeSessionTransferCode(db, code, "app_1", "https://evil.example")).resolves.toBeNull();
    await expect(exchangeSessionTransferCode(db, code, "app_1", null)).resolves.toBeNull();
    await expect(exchangeSessionTransferCode(db, code, "app_1", `${APP}/`)).resolves.toEqual({ sessionToken: "session_tok" });
  });

  it("refuses an unknown code", async () => {
    const { db, issue } = codes();
    await issue();
    await expect(exchangeSessionTransferCode(db, "xfr_unknown", "app_1", APP)).resolves.toBeNull();
  });

  it("exchanges custom-scheme codes from a native webview origin or none", async () => {
    const { db, issue } = codes();
    const opaque = await issue("null");
    await expect(exchangeSessionTransferCode(db, opaque, "app_1", "https://tauri.localhost")).resolves.toEqual({ sessionToken: "session_tok" });
    const scheme = await issue("ralphmeet://auth");
    await expect(exchangeSessionTransferCode(db, scheme, "app_1", null)).resolves.toEqual({ sessionToken: "session_tok" });
  });
});
