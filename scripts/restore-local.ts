import { createDecipheriv, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

interface LocalManifest {
  backupId: string;
  databaseName: string;
  databaseFile: string;
  storageManifestFile: string;
  ivBase64: string;
  authTagBase64: string;
  storageBucket: string;
  storageObjectCount: number;
}

interface StorageManifestItem {
  sourcePath: string;
  fileName: string;
  ivBase64: string;
  authTagBase64: string;
  plaintextBytes: number;
  checksumSha256: string;
}

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((item) => item.startsWith(prefix))?.slice(prefix.length);
}

async function loadLocalEnvironment() {
  try {
    const envText = await readFile(path.resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of envText.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required restore environment variable: ${name}`);
  return value;
}

function decryptDatabase(encrypted: Buffer, key: Buffer, ivBase64: string, authTagBase64: string): Buffer {
  const iv = Buffer.from(ivBase64, "base64");
  const authTag = Buffer.from(authTagBase64, "base64");
  if (authTag.length !== 16) throw new Error("Invalid database backup authentication tag");
  const ciphertext = encrypted.subarray(0, encrypted.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag.length === 16 ? authTag : Buffer.from(authTagBase64, "base64"));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

async function runCommand(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve, reject) => {
    let stderr = "";
    const child = spawn(command, args, { env, stdio: ["ignore", "inherit", "pipe"], windowsHide: true });
    child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-8000); });
    child.once("error", (error) => reject(error));
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal || `exit ${code}`}): ${stderr.trim()}`));
    });
  });
}

export async function runLocalRestore() {
  await loadLocalEnvironment();
  const backupDirectory = argument("backup") ? path.resolve(argument("backup")!) : undefined;
  if (!backupDirectory) throw new Error("Use --backup=C:\\path\\to\\BKP-...");
  if (argument("confirm") !== "YES_RESTORE_EMPTY_DATABASE") {
    throw new Error("Restore blocked: pass --confirm=YES_RESTORE_EMPTY_DATABASE after verifying the target is empty");
  }

  const targetDatabaseUrl = argument("database-url") || process.env.RESTORE_DATABASE_URL?.trim();
  if (!targetDatabaseUrl) throw new Error("Provide --database-url or RESTORE_DATABASE_URL");

  const url = new URL(targetDatabaseUrl);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("RESTORE_DATABASE_URL must use the postgres or postgresql protocol");
  }

  const encryptionKeyHex = requiredEnv("BACKUP_ENCRYPTION_KEY");
  if (!/^[0-9a-f]{64}$/i.test(encryptionKeyHex)) {
    throw new Error("BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)");
  }
  const encryptionKey = Buffer.from(encryptionKeyHex, "hex");

  const manifest = JSON.parse(await readFile(path.join(backupDirectory, "manifest.json"), "utf8")) as LocalManifest;
  if (
    path.basename(manifest.databaseFile) !== manifest.databaseFile ||
    path.basename(manifest.storageManifestFile) !== manifest.storageManifestFile
  ) {
    throw new Error("Invalid backup manifest file path");
  }
  const databaseEncrypted = await readFile(path.join(backupDirectory, manifest.databaseFile));
  const plaintext = decryptDatabase(databaseEncrypted, encryptionKey, manifest.ivBase64, manifest.authTagBase64);
  const plaintextPath = path.join(backupDirectory, "database.restore.dump");
  await (await import("node:fs/promises")).writeFile(plaintextPath, plaintext);

  try {
    const targetInfo = await stat(plaintextPath);
    if (targetInfo.size === 0) throw new Error("Decrypted database dump is empty");
    await assertDatabaseIsEmpty(targetDatabaseUrl, process.env);
    await runCommand("pg_restore", buildDatabaseRestoreArgs(targetDatabaseUrl, plaintextPath), process.env);
  } finally {
    await (await import("node:fs/promises")).rm(plaintextPath, { force: true });
  }

  if (argument("skip-storage") !== "true") {
    const supabaseUrl = argument("supabase-url") || process.env.RESTORE_SUPABASE_URL?.trim() || process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceRoleKey = process.env.RESTORE_SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error("Storage restore needs RESTORE_SUPABASE_URL and RESTORE_SUPABASE_SERVICE_ROLE_KEY");
    }
    const targetBucket = argument("storage-bucket") || process.env.RESTORE_STORAGE_BUCKET?.trim() || manifest.storageBucket;
    const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const storageManifest = JSON.parse(await readFile(path.join(backupDirectory, manifest.storageManifestFile), "utf8")) as StorageManifestItem[];
    const existingPaths = new Set(await listStorageObjectPaths(supabase, targetBucket));
    let restoredStorageCount = 0;

    for (const item of storageManifest) {
      if (path.basename(item.fileName) !== item.fileName || item.sourcePath.split("/").some((part) => part === ".." || part === ".")) {
        throw new Error("Invalid Storage path in backup manifest");
      }
      if (existingPaths.has(item.sourcePath)) continue;
      const encrypted = await readFile(path.join(backupDirectory, "storage", item.fileName));
      const iv = Buffer.from(item.ivBase64, "base64");
      const authTag = Buffer.from(item.authTagBase64, "base64");
      const ciphertext = encrypted.subarray(0, encrypted.length - 16);
      const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
      decipher.setAuthTag(authTag);
      const plaintextObject = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      if (plaintextObject.byteLength !== item.plaintextBytes) {
        throw new Error(`Restored storage object size mismatch: ${item.sourcePath}`);
      }
      const checksum = createHash("sha256").update(plaintextObject).digest("hex");
      if (checksum !== item.checksumSha256) throw new Error(`Restored storage object checksum mismatch: ${item.sourcePath}`);
      const { error } = await supabase.storage.from(targetBucket).upload(item.sourcePath, plaintextObject, { upsert: false, contentType: "application/octet-stream" });
      if (error) throw new Error(`Unable to restore Storage object ${item.sourcePath}: ${error.message}`);
      existingPaths.add(item.sourcePath);
      restoredStorageCount += 1;
    }
    console.log(`[LocalRestore] Restored missing Storage objects: ${restoredStorageCount}`);
  }

  console.log(`[LocalRestore] Restored database backup ${manifest.backupId}`);
  if (argument("skip-storage") === "true") console.log("[LocalRestore] Storage restore skipped");
}

export function buildDatabaseRestoreArgs(databaseUrl: string, dumpPath: string): string[] {
  return [
    "--exit-on-error",
    "--single-transaction",
    "--data-only",
    "--no-owner",
    "--no-acl",
    "--dbname", databaseUrl,
    dumpPath,
  ];
}

async function runCommandCapture(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    child.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-8000); });
    child.once("error", (error) => reject(new Error(`Unable to start ${command}: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${command} failed (${signal || `exit ${code}`}): ${stderr.trim()}`));
    });
  });
}

async function assertDatabaseIsEmpty(databaseUrl: string, env: NodeJS.ProcessEnv) {
  const commonArgs = ["--no-psqlrc", "--no-password", "--tuples-only", "--no-align", "--set=ON_ERROR_STOP=1", "--dbname", databaseUrl];
  const expression = await runCommandCapture("psql", [
    ...commonArgs,
    "--command",
    "SELECT COALESCE(string_agg(format('EXISTS (SELECT 1 FROM %I.%I LIMIT 1)', schemaname, tablename), ' OR '), 'false') FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') AND schemaname NOT LIKE 'pg_%'",
  ], env);
  const hasRows = await runCommandCapture("psql", [...commonArgs, "--command", `SELECT (${expression});`], env);
  if (hasRows !== "f") {
    throw new Error("Restore blocked: target database contains rows in a user schema. Use the JSON missing-record restore in Settings for a merge.");
  }
}

async function listStorageObjectPaths(supabase: SupabaseClient<any, "public", any>, bucket: string): Promise<string[]> {
  const pendingFolders = [""];
  const objectPaths: string[] = [];
  while (pendingFolders.length) {
    const prefix = pendingFolders.pop()!;
    let offset = 0;
    while (true) {
      const { data, error } = await supabase.storage.from(bucket).list(prefix, {
        limit: 100,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw new Error(`Unable to list target Storage objects in ${bucket}: ${error.message}`);
      for (const item of data || []) {
        const objectPath = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.id === null && item.metadata === null) pendingFolders.push(objectPath);
        else objectPaths.push(objectPath);
      }
      if (!data || data.length < 100) break;
      offset += data.length;
    }
  }
  return objectPaths;
}

if (process.argv[1]?.toLowerCase().endsWith("restore-local.ts")) {
  runLocalRestore().catch((error: unknown) => {
    console.error(`[LocalRestore] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
