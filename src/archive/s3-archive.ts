import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand
} from "@aws-sdk/client-s3";
import { canonicalJson, rawSha256 } from "../crypto/canonical.js";

export type ArchiveCategory = "root" | "templates" | "instances" | "history";

export interface ArchiveReceipt {
  s3Key: string;
  versionId: string;
  sha256: string;
  bucket: string;
}

export interface S3ArchivePort {
  putImmutableRecord(category: ArchiveCategory, guid: string, payload: unknown): Promise<ArchiveReceipt>;
  getRecord<T = unknown>(s3Key: string): Promise<{ data: T; raw: string; sha256: string; versionId?: string }>;
  listKeys(prefix: string): Promise<string[]>;
  healthCheck(): Promise<void>;
}

/**
 * Private encrypted versioned Object Lock S3 archival master.
 * Conditional create (IfNoneMatch: "*") prevents silent overwrites.
 * Reads back the stored object and verifies SHA-256 before returning receipt.
 */
export class S3ArchiveStore implements S3ArchivePort {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly lockMode: "GOVERNANCE" | "COMPLIANCE";
  private readonly lockDays: number;

  constructor(opts: {
    region: string;
    bucket: string;
    lockMode: "GOVERNANCE" | "COMPLIANCE";
    lockDays: number;
    client?: S3Client;
  }) {
    this.client = opts.client ?? new S3Client({ region: opts.region });
    this.bucket = opts.bucket;
    this.lockMode = opts.lockMode;
    this.lockDays = opts.lockDays;
  }

  static keyFor(category: ArchiveCategory, guid: string): string {
    return `${category}/${guid}.json`;
  }

  async putImmutableRecord(category: ArchiveCategory, guid: string, payload: unknown): Promise<ArchiveReceipt> {
    const s3Key = S3ArchiveStore.keyFor(category, guid);
    const body = canonicalJson(payload);
    const expectedHash = rawSha256(body);
    const retainUntil = new Date(Date.now() + this.lockDays * 86_400_000);

    const putRes = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
        Body: body,
        ContentType: "application/json; charset=utf-8",
        IfNoneMatch: "*",
        ServerSideEncryption: "AES256",
        ObjectLockMode: this.lockMode,
        ObjectLockRetainUntilDate: retainUntil
      })
    );

    const readBack = await this.getRecord(s3Key);
    if (readBack.sha256 !== expectedHash) {
      throw new Error(`S3 read-back SHA-256 mismatch for ${s3Key}: expected ${expectedHash}, got ${readBack.sha256}`);
    }

    const versionId = putRes.VersionId ?? readBack.versionId;
    if (!versionId) {
      throw new Error(`S3 bucket ${this.bucket} did not return a VersionId for ${s3Key}; versioning must be enabled`);
    }

    return {
      s3Key,
      versionId,
      sha256: expectedHash,
      bucket: this.bucket
    };
  }

  async getRecord<T = unknown>(s3Key: string): Promise<{ data: T; raw: string; sha256: string; versionId?: string }> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: s3Key
      })
    );
    if (!res.Body) {
      throw new Error(`Empty S3 body for ${s3Key}`);
    }
    const raw = await res.Body.transformToString("utf8");
    const sha256 = rawSha256(raw);
    const data = JSON.parse(raw) as T;
    return { data, raw, sha256, versionId: res.VersionId };
  }

  async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken
        })
      );
      for (const item of res.Contents ?? []) {
        if (item.Key) keys.push(item.Key);
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);
    return keys;
  }

  async healthCheck(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }
}
