import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import config from "../config/index.js";
import multer, { memoryStorage } from "multer";
import ApiError from "../classes/ApiError.js";
import { TFile } from "../interface/file.interface.js";

const { accessKeyId, secretAccessKey } = config.aws;

if (!accessKeyId || !secretAccessKey) {
  console.warn(
    "S3_BUCKET_ACCESS_KEY / S3_BUCKET_SECRET_ACCESS_KEY not set; falling back to the AWS default credential chain (env, IAM role)"
  );
}

export const s3Client = new S3Client({
  region: config.aws.region,
  ...(config.aws.endpoint
    ? {
        endpoint: config.aws.endpoint,
        forcePathStyle: config.aws.forcePathStyle,
      }
    : {}),
  // explicit keys when set; otherwise the SDK default chain, so an IAM role works
  // instead of sending the literal string "undefined" as a key
  ...(accessKeyId && secretAccessKey
    ? { credentials: { accessKeyId, secretAccessKey } }
    : {}),
});

// files are buffered in memory before going to S3: always cap the size
const MAX_FILE_SIZE = 20 * 1024 * 1024;

export const upload = multer({
  storage: memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
});

// heic/heif: photos straight from an iPhone camera
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);
export const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

export const uploadImage = multer({
  storage: memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      cb(
        new ApiError(
          400,
          "Only JPG, PNG, WEBP and HEIC images are allowed (max 10 MB)"
        )
      );
      return;
    }
    cb(null, true);
  },
});

/** Test result attachments: a PDF or an image. */
const ALLOWED_ATTACHMENT_TYPES = new Set([
  "application/pdf",
  ...ALLOWED_IMAGE_TYPES,
]);
export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;

export const uploadAttachment = multer({
  storage: memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_ATTACHMENT_TYPES.has(file.mimetype)) {
      cb(
        new ApiError(
          400,
          "Only PDF, JPG, PNG, WEBP and HEIC files are allowed (max 10 MB)"
        )
      );
      return;
    }
    cb(null, true);
  },
});

/** URL-safe object key part: spaces and other characters become "-". */
const safeFileName = (name: string) =>
  name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "file";

//upload a single file
export const uploadToS3 = async (file: TFile): Promise<string> => {
  if (!file) throw new ApiError(400, "File is required");
  const fileName = `fertility-sisterhood/${Date.now()}-${safeFileName(file.originalname)}`;

  const command = new PutObjectCommand({
    Bucket: config.aws.bucket,
    Key: fileName,
    Body: file.buffer,
    ContentType: file.mimetype,
  });

  try {
    const key = await s3Client.send(command);
    if (!key) {
      throw new ApiError(400, "File Upload failed");
    }
    const url = `${config?.aws?.s3BaseUrl}${fileName}`;
    if (!url) throw new ApiError(400, "File Upload failed");

    return url;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // storage/credential problem on our side, not the user's file
    console.error("S3 upload failed:", error);
    throw new ApiError(
      503,
      "We couldn't upload your file right now. Please try again later."
    );
  }
};

/** Object key of a stored file URL (`S3_BASE_URL` + key), or null if it isn't ours. */
const keyFromUrl = (url: string): string | null => {
  const baseUrl = config.aws.s3BaseUrl;
  if (!baseUrl || !url.startsWith(baseUrl)) return null;
  // drop any query string (e.g. a signed URL sent back by a client)
  const path = url.slice(baseUrl.length).split("?")[0] ?? "";
  const key = decodeURIComponent(path);
  return key || null;
};

/**
 * Signed GET links. The DB keeps the plain `S3_BASE_URL + key` URL (used to
 * delete the object); responses carry a signed URL valid for 7 days, the
 * SigV4 maximum. With an IAM role (temporary credentials) a link stops
 * working when those credentials expire, so use access keys for the full 7 days.
 */
const SIGNED_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
// re-sign once a cached link has less than this left
const SIGNED_URL_MIN_REMAINING_MS = 24 * 60 * 60 * 1000;
const SIGNED_URL_CACHE_MAX = 10_000;

// same file -> same link for ~6 days, so app image caches keep working
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

/**
 * 7-day signed URL for a stored file URL. Foreign URLs are returned
 * unchanged; on a signing error the stored URL is returned (and logged).
 */
export const getSignedFileUrl = async (
  url?: string | null
): Promise<string | null> => {
  if (!url) return null;
  const key = keyFromUrl(url);
  if (!key) return url;

  const now = Date.now();
  const cached = signedUrlCache.get(key);
  if (cached && cached.expiresAt - now > SIGNED_URL_MIN_REMAINING_MS) {
    return cached.url;
  }

  try {
    const signed = await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: config.aws.bucket, Key: key }),
      { expiresIn: SIGNED_URL_TTL_SECONDS }
    );
    if (signedUrlCache.size >= SIGNED_URL_CACHE_MAX) signedUrlCache.clear();
    signedUrlCache.set(key, {
      url: signed,
      expiresAt: now + SIGNED_URL_TTL_SECONDS * 1000,
    });
    return signed;
  } catch (error) {
    console.error(`Failed to sign S3 URL for ${key}:`, error);
    return url;
  }
};

/** Copy of `item` with the stored URL in `field` replaced by a signed one. */
export const withSignedUrl = async <T, K extends keyof T>(
  item: T,
  field: K
): Promise<T> => {
  const value = item[field];
  if (typeof value !== "string") return item;
  return { ...item, [field]: await getSignedFileUrl(value) };
};

/** `withSignedUrl` for every item of a list. */
export const withSignedUrls = <T, K extends keyof T>(items: T[], field: K) =>
  Promise.all(items.map(item => withSignedUrl(item, field)));

export const deleteFromS3 = async (url: string) => {
  const key = keyFromUrl(url);
  if (!key) throw new ApiError(400, "Invalid S3 file URL");
  signedUrlCache.delete(key);

  const command = new DeleteObjectCommand({
    Bucket: config.aws.bucket,
    Key: key,
  });
  await s3Client.send(command);
};

/**
 * Best-effort delete for cleanup after the DB change already succeeded:
 * a missing/foreign URL or S3 hiccup must not fail the request.
 */
export const safeDeleteFromS3 = async (fileUrl?: string | null) => {
  if (!fileUrl) return;
  try {
    await deleteFromS3(fileUrl);
  } catch (error) {
    console.error(`Failed to delete S3 file ${fileUrl}:`, error);
  }
};
