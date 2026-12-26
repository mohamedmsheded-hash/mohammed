import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface BackupManifest {
  backupId: string;
  timestamp: string;
  databaseHost: string;
  databaseName: string;
  bucket: string;
  storageBucket: string;
  storageObjectCount: number;
  storageObjects: Array<{
    sourcePath: string;
    objectKey: string;
    ivBase64: string;
    authTagBase64: string;
    plaintextBytes: number;
    checksumSha256: string;
  }>;
  objectKey: string;
  manifestKey: string;
  format: "pg_dump-custom-encrypted";
  encryption: "AES-256-GCM";
  ivBase64: string;
  authTagBase64: string;
  plaintextBytes: number;
  encryptedBytes: number;
  checksumSha256: string;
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

async function listStorageObjectPaths(
  supabase: SupabaseClient<any, "public", any>,
  bucket: string
): Promise<string[]> {
  const pendingFolders = [""];
  const objectPaths: string[] = [];

  while (pendingFolders.length > 0) {
    const prefix = pendingFolders.pop()!;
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
        if (item.id === null && item.metadata === null) pendingFolders.push(objectPath);
        else objectPaths.push(objectPath);
      }

      if (!data || data.length < 100) break;
      offset += data.length;
    }
  }

  return objectPaths;
}

export async function runAutomatedBackup(): Promise<BackupManifest> {
  const database = getDatabaseConnection(requiredEnv("DATABASE_URL"));
  const bucket = requiredEnv("BACKUP_S3_BUCKET");
  const region = requiredEnv("BACKUP_S3_REGION");
  const accessKeyId = requiredEnv("BACKUP_S3_ACCESS_KEY_ID");
  const secretAccessKey = requiredEnv("BACKUP_S3_SECRET_ACCESS_KEY");
  const encryptionKeyHex = requiredEnv("BACKUP_ENCRYPTION_KEY");
  if (!/^[0-9a-f]{64}$/i.test(encryptionKeyHex)) {
    throw new Error("BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)");
  }
  const encryptionKey = Buffer.from(encryptionKeyHex, "hex");
  const storageBucket = process.env.SUPABASE_STORAGE_BUCKET_DOCUMENTS?.trim() || "erp-documents";
  const supabase = createSupabaseClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  if (encryptionKey.length !== 32) throw new Error("Invalid backup encryption key");

  const endpoint = process.env.BACKUP_S3_ENDPOINT?.trim() || undefined;
  const prefix = (process.env.BACKUP_S3_PREFIX || "construction-erp").replace(/^\/+|\/+$/g, "");
  const timestamp = new Date().toISOString();
  const backupId = `BKP-${timestamp.replace(/[:.]/g, "-")}`;
  const objectKey = `${prefix}/${backupId}.dump.enc`;
  const manifestKey = `${prefix}/${backupId}.manifest.json`;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const hash = createHash("sha256");
  let plaintextBytes = 0;
  let stderr = "";
  const uploadedKeys: string[] = [];
  const tempDir = await mkdtemp(path.join(tmpdir(), "construction-erp-backup-"));
  const dumpPath = path.join(tempDir, `${backupId}.dump.enc`);
  const s3 = new S3Client({
    region,
    endpoint,
    forcePathStyle: Boolean(endpoint),
    credentials: { accessKeyId, secretAccessKey },
  });

  try {
    const dump = spawn("pg_dump", [
      "--format=custom",
      "--no-owner",
      "--no-acl",
      "--no-password",
      "--host", database.host,
      "--port", database.port,
      "--username", database.username,
      "--dbname", database.databaseName,
    ], {
      env: {
        ...process.env,
        PGPASSWORD: database.password,
        PGSSLMODE: database.sslMode,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    dump.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-8000);
    });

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

    const writeDump = pipeline(
      dump.stdout,
      digestStream,
      cipher,
      createWriteStream(dumpPath, { flags: "wx" })
    );

    try {
      await Promise.all([exit, writeDump]);
    } catch (error) {
      dump.kill();
      await writeDump.catch(() => undefined);
      throw error;
    }

    const authTag = cipher.getAuthTag();
    await appendFile(dumpPath, authTag);

    const checksumSha256 = hash.digest("hex");
    const stats = await (await import("node:fs/promises")).stat(dumpPath);
    const upload = new Upload({
      client: s3,
      params: {
        Bucket: bucket,
        Key: objectKey,
        Body: createReadStream(dumpPath),
        ContentLength: stats.size,
        ContentType: "application/octet-stream",
        ServerSideEncryption: "AES256",
        Metadata: { "sha256": checksumSha256, "encryption": "aes-256-gcm" },
      },
      leavePartsOnError: false,
    });
    await upload.done();
    uploadedKeys.push(objectKey);

    const storageObjects: BackupManifest["storageObjects"] = [];
    const storagePaths = await listStorageObjectPaths(supabase, storageBucket);

    for (const sourcePath of storagePaths) {
      const { data, error } = await supabase.storage.from(storageBucket).download(sourcePath);
      if (error || !data) {
        throw new Error(`Unable to download Storage object ${sourcePath}: ${error?.message || "empty response"}`);
      }

      const plaintext = Buffer.from(await data.arrayBuffer());
      const storageIv = randomBytes(12);
      const storageCipher = createCipheriv("aes-256-gcm", encryptionKey, storageIv);
      const encrypted = Buffer.concat([storageCipher.update(plaintext), storageCipher.final()]);
      const sourceChecksum = createHash("sha256").update(plaintext).digest("hex");
      const storageKey = `${prefix}/${backupId}/storage/${createHash("sha256").update(sourcePath).digest("hex")}.enc`;

      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        Body: encrypted,
        ContentLength: encrypted.byteLength,
        ContentType: "application/octet-stream",
        ServerSideEncryption: "AES256",
        Metadata: { "sha256": sourceChecksum, "encryption": "aes-256-gcm" },
      }));
      uploadedKeys.push(storageKey);
      storageObjects.push({
        sourcePath,
        objectKey: storageKey,
        ivBase64: storageIv.toString("base64"),
        authTagBase64: storageCipher.getAuthTag().toString("base64"),
        plaintextBytes: plaintext.byteLength,
        checksumSha256: sourceChecksum,
      });
    }

    const manifest: BackupManifest = {
      backupId,
      timestamp,
      databaseHost: database.host,
      databaseName: database.databaseName,
      bucket,
      storageBucket,
      storageObjectCount: storageObjects.length,
      storageObjects,
      objectKey,
      manifestKey,
      format: "pg_dump-custom-encrypted",
      encryption: "AES-256-GCM",
      ivBase64: iv.toString("base64"),
      authTagBase64: authTag.toString("base64"),
      plaintextBytes,
      encryptedBytes: stats.size,
      checksumSha256,
    };

    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: manifestKey,
      Body: JSON.stringify(manifest, null, 2),
      ContentType: "application/json",
      ServerSideEncryption: "AES256",
    }));

    console.log(`[Backup] Uploaded encrypted database backup ${backupId} to ${bucket}/${objectKey}`);
    return manifest;
  } catch (error) {
    await Promise.allSettled(uploadedKeys.map((key) =>
      s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    ));
    throw error;
  } finally {
    s3.destroy();
    await rm(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1]?.toLowerCase().endsWith("backup-db.ts")) {
  runAutomatedBackup().catch((error: unknown) => {
    console.error(`[Backup] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
