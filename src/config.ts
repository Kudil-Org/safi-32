export interface AppConfig {
  awsRegion: string;
  s3ArchiveBucket: string;
  s3ObjectLockMode: "GOVERNANCE" | "COMPLIANCE";
  s3ObjectLockDays: number;
  dynamoCounterTable: string;
  dynamoCounterKey: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  port: number;
  host: string;
  baseUrl: string;
  authMode: "supabase" | "dev-token";
  devTokenMap: Map<string, string>;
}

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

function parseDevTokenMap(raw?: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!raw) return map;
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    if (idx <= 0) {
      throw new Error(`Invalid DEV_TOKEN_MAP entry: ${trimmed}`);
    }
    const token = trimmed.slice(0, idx).trim();
    const ownerGuid = trimmed.slice(idx + 1).trim();
    map.set(token, ownerGuid);
  }
  return map;
}

export function loadConfig(): AppConfig {
  const lockMode = (process.env.S3_OBJECT_LOCK_MODE ?? "GOVERNANCE").toUpperCase();
  if (lockMode !== "GOVERNANCE" && lockMode !== "COMPLIANCE") {
    throw new Error(`Invalid S3_OBJECT_LOCK_MODE: ${lockMode}`);
  }

  const authMode = (process.env.AUTH_MODE ?? "supabase") as "supabase" | "dev-token";
  if (authMode !== "supabase" && authMode !== "dev-token") {
    throw new Error(`Invalid AUTH_MODE: ${authMode}`);
  }

  return {
    awsRegion: requireEnv("AWS_REGION"),
    s3ArchiveBucket: requireEnv("S3_ARCHIVE_BUCKET"),
    s3ObjectLockMode: lockMode,
    s3ObjectLockDays: Number.parseInt(process.env.S3_OBJECT_LOCK_DAYS ?? "365", 10),
    dynamoCounterTable: requireEnv("DYNAMODB_COUNTER_TABLE"),
    dynamoCounterKey: process.env.DYNAMODB_COUNTER_KEY ?? "safi-global-guid-v8",
    supabaseUrl: requireEnv("SUPABASE_URL"),
    supabaseAnonKey: requireEnv("SUPABASE_ANON_KEY"),
    supabaseServiceRoleKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    port: Number.parseInt(process.env.PORT ?? "3000", 10),
    host: process.env.HOST ?? "127.0.0.1",
    baseUrl: process.env.BASE_URL ?? "http://127.0.0.1:3000",
    authMode,
    devTokenMap: parseDevTokenMap(process.env.DEV_TOKEN_MAP)
  };
}
