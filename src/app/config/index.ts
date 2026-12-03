import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.join(process.cwd(), ".env") });

function s3Endpoint() {
  return process.env.S3_ENDPOINT?.trim().replace(/\/+$/, "") || undefined;
}

/**
 * Prefix of stored file URLs (base + object key). S3_BASE_URL wins; otherwise
 * derived: `<endpoint>/<bucket>/` for a custom endpoint, else the AWS host.
 */
function s3BaseUrl() {
  const explicit = process.env.S3_BASE_URL?.trim();
  if (explicit) return explicit.endsWith("/") ? explicit : `${explicit}/`;
  const bucket = process.env.AWS_BUCKET_NAME;
  if (!bucket) return undefined;
  const endpoint = s3Endpoint();
  if (endpoint) return `${endpoint}/${bucket}/`;
  return `https://${bucket}.s3.${process.env.AWS_REGION || "us-east-1"}.amazonaws.com/`;
}

export default {
  env: process.env.NODE_ENV,
  port: Number(process.env.PORT) || 5004,
  // Express "trust proxy" value: which proxy addresses may set X-Forwarded-For
  trustProxy: process.env.TRUST_PROXY || "loopback",
  email: {
    emailSendingApi: process.env.SEND_EMAIL_URL,
    // sender, e.g. "Fertility Sisterhood <hello@example.com>"; sent as `from`
    // when set (the email service must support it)
    from: process.env.EMAIL_FROM,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    accessExpiration: process.env.JWT_ACCESS_EXPIRATION,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    refreshExpiration: process.env.JWT_REFRESH_EXPIRATION,
  },
  admin: {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  },
  aws: {
    accessKeyId: process.env.S3_BUCKET_ACCESS_KEY,
    secretAccessKey: process.env.S3_BUCKET_SECRET_ACCESS_KEY,
    s3BaseUrl: s3BaseUrl(),
    // S3-compatible provider (MinIO etc.); empty = AWS
    endpoint: s3Endpoint(),
    // path-style URLs (endpoint/bucket/key): default on for a custom endpoint
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE
      ? process.env.S3_FORCE_PATH_STYLE === "true"
      : Boolean(s3Endpoint()),
    s3_api: process.env.S3_API,
    region: process.env.AWS_REGION || "us-east-1",
    bucket: process.env.AWS_BUCKET_NAME,
  },
  revenueCat: {
    // secret (v1) REST API key, used to read subscriber state
    apiKey: process.env.REVENUECAT_API_KEY,
    // value RevenueCat sends in the webhook Authorization header
    webhookSecret: process.env.REVENUECAT_WEBHOOK_SECRET,
    // POST /subscriptions/test-purchase grants free Premium: opt-in only, and
    // never in production (a missing NODE_ENV must not enable it)
    enableTestPurchase:
      process.env.ENABLE_TEST_PURCHASE === "true" &&
      process.env.NODE_ENV !== "production",
  },
  google: {
    // OAuth client IDs (iOS, Android, web) whose ID tokens are accepted
    clientIds: (process.env.GOOGLE_CLIENT_IDS ?? "")
      .split(",")
      .map(id => id.trim())
      .filter(Boolean),
  },
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  },
};
