import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

interface LocalBackupManifest {
  backupId: string;
  timestamp: string;
  format: "pg_dump-custom-encrypted";
  encryption: "AES-256-GCM";
  databaseName: string;
  databaseFile: string;
  storageManifestFile: string;
  ivBase64: string;
  authTagBase64: string;
  plaintextBytes: number;
  encryptedBytes: number;
  checksumSha256: string;
  storageBucket: string;
  storageObjectCount: number;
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
  if (!value) throw new Error(`Missing required backup environment variable: ${name}`);
  return value;
}

function getDatabaseConnection(databaseUrl: string) {
  const url = new URL(databaseUrl);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres or postgresql protocol");
  }
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!url.hostname || !databaseName || !url.username) {
    throw new Error("DATABASE_URL must include a host, database name, and username");
  }
  return {
    host: url.hostname,
    port: url.port || "5432",
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    databaseName,
    sslMode: url.searchParams.get("sslmode") || "require",
  };
}

async function listStorageObjectPaths(supabase: SupabaseClient<any, "public", any>, bucket: string): Promise<string[]> {
  const folders = [""];
  const objectPaths: string[] = [];
  while (folders.length) {
    const prefix = folders.pop()!;
    let offset = 0;
    while (true) {
      const { data, error } = await supabase.storage.from(bucket).list(prefix, {
        limit: 100,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw new Error(`Unable to list Storage objects in ${bucket}: ${error.message}`);
      for (const item of data || []) {
        const objectPath = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.id === null && item.metadata === null) folders.push(objectPath);
        else objectPaths.push(objectPath);
      }
      if (!data || data.length < 100) break;
      offset += data.length;
    }
  }
  return objectPaths;
}

async function pruneBackups(directory: string, retentionDays: number) {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  for (const name of await readdir(directory)) {
    const fullPath = path.join(directory, name);
    const info = await stat(fullPath);
    if (info.isDirectory() && info.mtimeMs < cutoff) await rm(fullPath, { recursive: true, force: true });
  }
}

export async function runLocalBackup() {
  await loadLocalEnvironment();
  const database = getDatabaseConnection(requiredEnv("DATABASE_URL"));
  const encryptionKeyHex = requiredEnv("BACKUP_ENCRYPTION_KEY");
  if (!/^[0-9a-f]{64}$/i.test(encryptionKeyHex)) {
    throw new Error("BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)");
  }
  const encryptionKey = Buffer.from(encryptionKeyHex, "hex");
  const targetDirectory = path.resolve(requiredEnv("LOCAL_BACKUP_DIR"));
  const retentionDays = Number(process.env.LOCAL_BACKUP_RETENTION_DAYS || "30");
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error("LOCAL_BACKUP_RETENTION_DAYS must be a positive integer");
  }

  await mkdir(targetDirectory, { recursive: true });
  await pruneBackups(targetDirectory, retentionDays);

  const timestamp = new Date().toISOString();
  const backupId = `BKP-${timestamp.replace(/[:.]/g, "-")}`;
  const backupDirectory = path.join(targetDirectory, backupId);
  await mkdir(backupDirectory, { recursive: true });

  const databaseFile = path.join(backupDirectory, "database.dump.enc");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const hash = createHash("sha256");
  let plaintextBytes = 0;
  let stderr = "";

  const dump = spawn("pg_dump", [
    "--format=custom", "--no-owner", "--no-acl", "--no-password",
    "--host", database.host, "--port", database.port,
    "--username", database.username, "--dbname", database.databaseName,
  ], {
    env: { ...process.env, PGPASSWORD: database.password, PGSSLMODE: database.sslMode },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });

  dump.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-8000); });
  const exit = new Promise<void>((resolve, reject) => {
    dump.once("error", (error) => reject(new Error(`Unable to start pg_dump: ${error.message}`)));
    dump.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`pg_dump failed (${signal || `exit ${code}`}): ${stderr.trim()}`));
    });
  });
  const digestStream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      plaintextBytes += chunk.length;
      callback(null, chunk);
    },
  });
  const writeDump = pipeline(dump.stdout, digestStream, cipher, createWriteStream(databaseFile, { flags: "wx" }));

  try {
    await Promise.all([exit, writeDump]);
  } catch (error) {
    dump.kill();
    await writeDump.catch(() => undefined);
    await rm(backupDirectory, { recursive: true, force: true });
    throw error;
  }

  await appendFile(databaseFile, cipher.getAuthTag());
  const checksumSha256 = hash.digest("hex");
  const encryptedStats = await stat(databaseFile);

  const storageBucket = process.env.SUPABASE_STORAGE_BUCKET_DOCUMENTS?.trim() || "erp-documents";
  const supabase = createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  const storageDirectory = path.join(backupDirectory, "storage");
  await mkdir(storageDirectory, { recursive: true });
  const storagePaths = await listStorageObjectPaths(supabase, storageBucket);
  const storageManifest: Array<{ sourcePath: string; fileName: string; ivBase64: string; authTagBase64: string; plaintextBytes: number; checksumSha256: string }> = [];

  for (let index = 0; index < storagePaths.length; index++) {
    const sourcePath = storagePaths[index];
    const { data, error } = await supabase.storage.from(storageBucket).download(sourcePath);
    if (error || !data) throw new Error(`Unable to download Storage object ${sourcePath}: ${error?.message || "empty response"}`);
    const plaintext = Buffer.from(await data.arrayBuffer());
    const storageIv = randomBytes(12);
    const storageCipher = createCipheriv("aes-256-gcm", encryptionKey, storageIv);
    const encrypted = Buffer.concat([storageCipher.update(plaintext), storageCipher.final(), storageCipher.getAuthTag()]);
    const fileName = `${String(index).padStart(8, "0")}.bin.enc`;
    await (await import("node:fs/promises")).writeFile(path.join(storageDirectory, fileName), encrypted);
    storageManifest.push({
      sourcePath,
      fileName,
      ivBase64: storageIv.toString("base64"),
      authTagBase64: storageCipher.getAuthTag().toString("base64"),
      plaintextBytes: plaintext.byteLength,
      checksumSha256: createHash("sha256").update(plaintext).digest("hex"),
    });
  }

  const storageManifestFile = path.join(backupDirectory, "storage-manifest.json");
  await (await import("node:fs/promises")).writeFile(storageManifestFile, JSON.stringify(storageManifest, null, 2));

  const manifest: LocalBackupManifest = {
    backupId,
    timestamp,
    format: "pg_dump-custom-encrypted",
    encryption: "AES-256-GCM",
    databaseName: database.databaseName,
    databaseFile: path.basename(databaseFile),
    storageManifestFile: path.basename(storageManifestFile),
    ivBase64: iv.toString("base64"),
    authTagBase64: cipher.getAuthTag().toString("base64"),
    plaintextBytes,
    encryptedBytes: encryptedStats.size,
    checksumSha256,
    storageBucket,
    storageObjectCount: storageManifest.length,
  };
  await (await import("node:fs/promises")).writeFile(path.join(backupDirectory, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`[LocalBackup] Created ${backupDirectory}`);
  console.log(`[LocalBackup] Database SHA-256: ${checksumSha256}`);
  console.log(`[LocalBackup] Storage objects: ${storageManifest.length}`);
  return manifest;
}

if (process.argv[1]?.toLowerCase().endsWith("backup-local.ts")) {
  runLocalBackup().catch((error: unknown) => {
    console.error(`[LocalBackup] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
