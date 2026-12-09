import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";

const REFERENCE_PREFIX = "supabase-s3://";
const AWS_ALGORITHM = "AWS4-HMAC-SHA256";

function storageConfig() {
  const endpoint = process.env.SUPABASE_S3_ENDPOINT?.replace(/\/$/, "");
  const accessKeyId = process.env.SUPABASE_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.SUPABASE_S3_SECRET_ACCESS_KEY;
  const region = process.env.SUPABASE_S3_REGION;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || "acc-certificates";
  if (!accessKeyId && !secretAccessKey) return null;
  if (!endpoint || !accessKeyId || !secretAccessKey || !region) {
    throw new Error("Configure SUPABASE_S3_ENDPOINT, SUPABASE_S3_ACCESS_KEY_ID, SUPABASE_S3_SECRET_ACCESS_KEY e SUPABASE_S3_REGION juntos, ou remova todos para usar armazenamento local.");
  }
  return { endpoint, accessKeyId, secretAccessKey, region, bucket };
}

function hmac(key: Buffer | string, value: string) {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

function sha256(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

function awsEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function objectUrl(endpoint: string, bucket: string, objectKey: string) {
  const encodedKey = objectKey.split("/").map(awsEncode).join("/");
  return new URL(`${endpoint}/${awsEncode(bucket)}/${encodedKey}`);
}

function signedRequest(config: NonNullable<ReturnType<typeof storageConfig>>, method: string, url: URL, body = Buffer.alloc(0), contentType?: string) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${date}/${config.region}/s3/aws4_request`;
  const stringToSign = [AWS_ALGORITHM, amzDate, scope, sha256(canonicalRequest)].join("\n");
  const dateKey = hmac(`AWS4${config.secretAccessKey}`, date);
  const regionKey = hmac(dateKey, config.region);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  const authorization = `${AWS_ALGORITHM} Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const headers: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authorization
  };
  if (contentType) headers["Content-Type"] = contentType;
  return fetch(url, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body, signal: AbortSignal.timeout(30_000) });
}

function parseReference(reference: string) {
  if (!reference.startsWith(REFERENCE_PREFIX)) return null;
  const [bucket, ...keyParts] = reference.slice(REFERENCE_PREFIX.length).split("/");
  if (!bucket || keyParts.length === 0) throw new Error("Referência de certificado no Storage inválida.");
  return { bucket, key: keyParts.join("/") };
}

export function isRemoteStorageConfigured() {
  return storageConfig() !== null;
}

export async function persistCertificate(filePath: string, studentId: string, mimeType: string) {
  const config = storageConfig();
  if (!config) return filePath;
  const extension = ({ "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<string, string>)[mimeType];
  if (!extension) throw new Error("Tipo de certificado não permitido para armazenamento.");
  const objectKey = `${studentId}/${randomUUID()}.${extension}`;
  const bytes = await readFile(filePath);
  const response = await signedRequest(config, "PUT", objectUrl(config.endpoint, config.bucket, objectKey), bytes, mimeType);
  if (!response.ok) throw new Error(`Falha ao salvar certificado no Storage S3 (HTTP ${response.status}).`);
  return `${REFERENCE_PREFIX}${config.bucket}/${objectKey}`;
}

export async function readCertificate(reference: string): Promise<Buffer> {
  const parsed = parseReference(reference);
  if (!parsed) return readFile(path.resolve(reference));
  const config = storageConfig();
  if (!config) throw new Error("Storage S3 não está configurado para ler este certificado.");
  const response = await signedRequest(config, "GET", objectUrl(config.endpoint, parsed.bucket, parsed.key));
  if (!response.ok) throw new Error(`Falha ao ler certificado do Storage S3 (HTTP ${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

export async function deleteCertificate(reference: string) {
  const parsed = parseReference(reference);
  if (!parsed) { await rm(path.resolve(reference), { force: true }); return; }
  const config = storageConfig();
  if (!config) throw new Error("Storage S3 não está configurado para excluir este certificado.");
  const response = await signedRequest(config, "DELETE", objectUrl(config.endpoint, parsed.bucket, parsed.key));
  if (!response.ok) throw new Error(`Falha ao excluir certificado do Storage S3 (HTTP ${response.status}).`);
}
