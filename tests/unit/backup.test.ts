import { afterEach, describe, expect, it, vi } from "vitest";
import { runAutomatedBackup } from "../../scripts/backup-db";
import { runLocalBackup } from "../../scripts/backup-local";
import { buildDatabaseRestoreArgs } from "../../scripts/restore-local";

describe("runAutomatedBackup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("fails closed when the database URL is missing", async () => {
    vi.stubEnv("DATABASE_URL", "");

    await expect(runAutomatedBackup()).rejects.toThrow(
      "Missing required backup environment variable: DATABASE_URL"
    );
  });

  it("rejects non-Postgres database URLs", async () => {
    vi.stubEnv("DATABASE_URL", "https://example.invalid/database");

    await expect(runAutomatedBackup()).rejects.toThrow(
      "DATABASE_URL must use the postgres or postgresql protocol"
    );
  });

  it("fails closed for the local backup without a database URL", async () => {
    vi.stubEnv("DATABASE_URL", "");

    await expect(runLocalBackup()).rejects.toThrow(
      "Missing required backup environment variable: DATABASE_URL"
    );
  });
});

describe("buildDatabaseRestoreArgs", () => {
  it("restores data in one transaction without dropping existing objects", () => {
    const args = buildDatabaseRestoreArgs("postgresql://restore-target.invalid/postgres", "C:\\backups\\database.dump");

    expect(args).toContain("--data-only");
    expect(args).toContain("--single-transaction");
    expect(args).not.toContain("--clean");
    expect(args).not.toContain("--if-exists");
  });
});