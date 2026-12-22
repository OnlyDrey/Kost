import { HttpStatus } from "@nestjs/common";
import { DomainException } from "./errors";

export type SupportedImageExt = "png" | "jpg" | "webp";

export interface ImageValidationLimits {
  maxBytes: number;
  maxDimension: number;
  maxPixels: number;
}

export const AVATAR_IMAGE_LIMITS: ImageValidationLimits = {
  maxBytes: 512_000, // Hard 500 kB max stored avatar size
  maxDimension: 2048,
  maxPixels: 4_194_304, // 2048 x 2048 max pixels (decompression bomb guard)
};

export interface ValidatedImagePayload {
  buffer: Buffer;
  ext: SupportedImageExt;
  contentType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
}

export function detectImageExtFromBuffer(buf: Buffer): SupportedImageExt | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpg";
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

export function contentTypeForExt(
  ext: SupportedImageExt,
): "image/png" | "image/jpeg" | "image/webp" {
  if (ext === "png") return "image/png";
  if (ext === "jpg") return "image/jpeg";
  return "image/webp";
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  // IHDR chunk must immediately follow 8-byte PNG signature
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  let steps = 0;
  while (offset + 3 < buf.length && steps < 512) {
    steps += 1;
    // Skip any 0xFF padding bytes
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset]!;
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 1 >= buf.length) return null;
    const segmentLen = buf.readUInt16BE(offset);
    if (segmentLen < 2 || offset + segmentLen > buf.length) return null;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (offset + 7 >= buf.length) return null;
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width <= 0 || height <= 0) return null;
      return { width, height };
    }
    offset += segmentLen;
  }
  return null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    // Lossy VP8: frame tag (3 bytes) + start code 9D 01 2A at offset 23..25
    if (
      buf[23] !== 0x9d ||
      buf[24] !== 0x01 ||
      buf[25] !== 0x2a
    ) {
      return null;
    }
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  }
  if (chunk === "VP8L") {
    // Lossless VP8L: signature byte 0x2f at offset 20, then 28 bits of (w-1)|(h-1)
    if (buf[20] !== 0x2f || buf.length < 25) return null;
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  }
  if (chunk === "VP8X") {
    // Extended VP8X: 24-bit LE (width-1) at 24..26, (height-1) at 27..29
    const width = (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16)) + 1;
    const height = (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16)) + 1;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  }
  return null;
}

export function extractImageDimensions(
  buf: Buffer,
  ext: SupportedImageExt,
): { width: number; height: number } | null {
  if (ext === "png") return parsePngDimensions(buf);
  if (ext === "jpg") return parseJpegDimensions(buf);
  return parseWebpDimensions(buf);
}

/**
 * Strictly decodes and validates a base64 / data-URL image payload by binary magic bytes,
 * actual encoded dimensions, and maximum byte/pixel bounds (defending against spoofed MIME
 * types, malformed headers, and image decompression bombs).
 */
export function validateImageBase64(
  rawBase64: string,
  limits: ImageValidationLimits = AVATAR_IMAGE_LIMITS,
): ValidatedImagePayload {
  if (typeof rawBase64 !== "string" || !rawBase64.trim()) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_IMAGE_SIZE",
      "Image payload must not be empty.",
    );
  }

  const stripped = rawBase64
    .trim()
    .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");

  // Fast pre-decode bound check so giant base64 strings cannot exhaust memory
  const maxBase64Chars = Math.ceil((limits.maxBytes * 4) / 3) + 16;
  if (stripped.length === 0 || stripped.length > maxBase64Chars) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_IMAGE_SIZE",
      `Image must be non-empty and at most ${Math.round(limits.maxBytes / 1024)} kB.`,
    );
  }

  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(stripped)) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "CORRUPTED_IMAGE",
      "Image payload is not valid base64 data.",
    );
  }

  const buffer = Buffer.from(stripped, "base64");
  if (buffer.length === 0 || buffer.length > limits.maxBytes) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_IMAGE_SIZE",
      `Image must be non-empty and at most ${Math.round(limits.maxBytes / 1024)} kB.`,
    );
  }

  const ext = detectImageExtFromBuffer(buffer);
  if (!ext) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "UNSUPPORTED_IMAGE_FORMAT",
      "Only valid PNG, JPEG, and WebP images are supported.",
    );
  }

  const dims = extractImageDimensions(buffer, ext);
  if (!dims) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "CORRUPTED_IMAGE",
      "Image header is corrupted or unreadable.",
    );
  }

  if (
    dims.width > limits.maxDimension ||
    dims.height > limits.maxDimension ||
    dims.width * dims.height > limits.maxPixels
  ) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_IMAGE_DIMENSIONS",
      `Image dimensions exceed maximum allowed (${limits.maxDimension}x${limits.maxDimension}).`,
    );
  }

  return {
    buffer,
    ext,
    contentType: contentTypeForExt(ext),
    width: dims.width,
    height: dims.height,
    sizeBytes: buffer.length,
  };
}
