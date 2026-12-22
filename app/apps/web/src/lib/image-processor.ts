export interface ImageProcessingConstraints {
  maxInputBytes: number;
  maxInputDimension: number;
  maxInputPixels: number;
  outputSize: number;
  noUpscale: boolean;
  preferredMime: "image/webp" | "image/jpeg" | "image/png";
  initialQuality: number;
  targetBytes: number;
  maxOutputBytes: number;
  acceptedMimeTypes: readonly string[];
}

export const PROFILE_AVATAR_CONSTRAINTS: ImageProcessingConstraints = {
  maxInputBytes: 25 * 1024 * 1024, // 25 MB original file limit
  maxInputDimension: 12_000,
  maxInputPixels: 50_000_000, // 50 MP decompression guard
  outputSize: 512,
  noUpscale: true,
  preferredMime: "image/webp",
  initialQuality: 0.85,
  targetBytes: 150 * 1024,
  maxOutputBytes: 500 * 1024, // 500 kB hard stored limit
  acceptedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
};

export type ImageErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "HEIC_UNSUPPORTED"
  | "FILE_TOO_LARGE"
  | "DIMENSIONS_TOO_LARGE"
  | "CORRUPTED_IMAGE"
  | "PROCESSING_FAILED"
  | "COMPRESSION_FAILED";

export class ImageProcessingError extends Error {
  constructor(
    public readonly code: ImageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ImageProcessingError";
  }
}

export interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  originalSizeBytes: number;
  detectedFormat: "png" | "jpeg" | "webp" | "heic";
  cleanup: () => void;
}

export interface CropArea {
  /** Normalized pan offset X (-1..1 relative to available slack) */
  offsetX: number;
  /** Normalized pan offset Y (-1..1 relative to available slack) */
  offsetY: number;
  /** Zoom factor >= 1 */
  zoom: number;
}

export interface ProcessedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  mimeType: string;
  sizeBytes: number;
  originalSizeBytes: number;
}

export function detectImageMagicBytes(
  bytes: Uint8Array,
): "png" | "jpeg" | "webp" | "heic" | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  // ISO BMFF / HEIC / HEIF: ....ftyp(heic|heix|hevc|hevx|mif1|msf1)
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(
      bytes[8] ?? 0,
      bytes[9] ?? 0,
      bytes[10] ?? 0,
      bytes[11] ?? 0,
    ).toLowerCase();
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
      return "heic";
    }
  }
  return null;
}

export function getImageErrorMessage(
  code: ImageErrorCode,
  en: boolean,
  constraints: ImageProcessingConstraints = PROFILE_AVATAR_CONSTRAINTS,
): string {
  const maxMb = Math.round(constraints.maxInputBytes / (1024 * 1024));
  const maxKb = Math.round(constraints.maxOutputBytes / 1024);
  switch (code) {
    case "HEIC_UNSUPPORTED":
      return en
        ? "This browser cannot decode HEIC/HEIF photos directly. Please convert or choose a PNG, JPEG, or WebP image."
        : "Nettleseren din støtter ikke direkte lesing av HEIC/HEIF-bilder. Velg et PNG-, JPEG- eller WebP-bilde.";
    case "UNSUPPORTED_FORMAT":
      return en
        ? "Unsupported image format. Please choose a PNG, JPEG, or WebP file."
        : "Ugyldig bildeformat. Velg en PNG-, JPEG- eller WebP-fil.";
    case "FILE_TOO_LARGE":
      return en
        ? `The selected file is too large (maximum ${maxMb} MB).`
        : `Valgt bildefil er for stor (maks ${maxMb} MB).`;
    case "DIMENSIONS_TOO_LARGE":
      return en
        ? "Image dimensions are too large to process safely."
        : "Bildet har for høy oppløsning til å behandles trygt.";
    case "CORRUPTED_IMAGE":
      return en
        ? "The image file appears corrupted or could not be read."
        : "Bildefilen ser ut til å være skadet eller kunne ikke leses.";
    case "COMPRESSION_FAILED":
      return en
        ? `Could not compress the image below ${maxKb} kB.`
        : `Kunne ikke komprimere bildet under ${maxKb} kB.`;
    default:
      return en
        ? "Could not process the image. Please try another file."
        : "Kunne ikke behandle bildet. Prøv en annen fil.";
  }
}

async function readFileHeaderBytes(file: Blob, count = 32): Promise<Uint8Array> {
  const slice = file.slice(0, count);
  if (typeof slice.arrayBuffer === "function") {
    return new Uint8Array(await slice.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error("Read error"));
    reader.readAsArrayBuffer(slice);
  });
}

function loadViaHtmlImage(file: Blob): Promise<{
  image: HTMLImageElement;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () =>
      resolve({
        image: img,
        cleanup: () => URL.revokeObjectURL(url),
      });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("HTMLImageElement decode failed"));
    };
    img.src = url;
  });
}

/**
 * Validates and safely decodes a user-selected image file using magic bytes,
 * bounded dimensions, and browser-native EXIF orientation handling.
 */
export async function validateAndDecodeImage(
  file: File,
  constraints: ImageProcessingConstraints = PROFILE_AVATAR_CONSTRAINTS,
): Promise<DecodedImageSource> {
  if (!file || file.size <= 0) {
    throw new ImageProcessingError("CORRUPTED_IMAGE", "Empty file");
  }
  if (file.size > constraints.maxInputBytes) {
    throw new ImageProcessingError("FILE_TOO_LARGE", "Original file exceeds limit");
  }

  let headerBytes: Uint8Array;
  try {
    headerBytes = await readFileHeaderBytes(file, 32);
  } catch {
    throw new ImageProcessingError("CORRUPTED_IMAGE", "Unable to read header");
  }

  const detected = detectImageMagicBytes(headerBytes);
  const nameLower = (file.name || "").toLowerCase();
  const isHeicHint =
    detected === "heic" ||
    file.type === "image/heic" ||
    file.type === "image/heif" ||
    nameLower.endsWith(".heic") ||
    nameLower.endsWith(".heif");

  if (!detected && !isHeicHint) {
    throw new ImageProcessingError("UNSUPPORTED_FORMAT", "Invalid magic bytes");
  }

  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let cleanup: () => void;

  try {
    if (typeof createImageBitmap === "function") {
      // Modern browsers automatically apply EXIF orientation when `imageOrientation: "from-image"` is set
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      cleanup = () => {
        try {
          bitmap.close();
        } catch {
          /* ignore */
        }
      };
    } else {
      const loaded = await loadViaHtmlImage(file);
      source = loaded.image;
      width = loaded.image.naturalWidth || loaded.image.width;
      height = loaded.image.naturalHeight || loaded.image.height;
      cleanup = loaded.cleanup;
    }
  } catch {
    if (isHeicHint) {
      throw new ImageProcessingError("HEIC_UNSUPPORTED", "Browser cannot decode HEIC/HEIF");
    }
    throw new ImageProcessingError("CORRUPTED_IMAGE", "Failed to decode image");
  }

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    cleanup();
    throw new ImageProcessingError("CORRUPTED_IMAGE", "Invalid decoded dimensions");
  }

  if (
    width > constraints.maxInputDimension ||
    height > constraints.maxInputDimension ||
    width * height > constraints.maxInputPixels
  ) {
    cleanup();
    throw new ImageProcessingError("DIMENSIONS_TOO_LARGE", "Decoded dimensions exceed guard");
  }

  return {
    source,
    width,
    height,
    originalSizeBytes: file.size,
    detectedFormat: detected ?? "heic",
    cleanup,
  };
}

/**
 * Computes the square crop rectangle in source-image pixel coordinates for a given
 * zoom factor and normalized pan offset (-1..1).
 */
export function computeSquareCropRect(
  sourceWidth: number,
  sourceHeight: number,
  crop: CropArea,
): { sx: number; sy: number; sSize: number } {
  const safeZoom = Math.max(1, Math.min(4, crop.zoom || 1));
  const baseSquare = Math.min(sourceWidth, sourceHeight);
  const sSize = Math.max(1, baseSquare / safeZoom);
  const maxShiftX = Math.max(0, (sourceWidth - sSize) / 2);
  const maxShiftY = Math.max(0, (sourceHeight - sSize) / 2);
  const clampedX = Math.max(-1, Math.min(1, crop.offsetX || 0));
  const clampedY = Math.max(-1, Math.min(1, crop.offsetY || 0));
  const centerX = sourceWidth / 2 - clampedX * maxShiftX;
  const centerY = sourceHeight / 2 - clampedY * maxShiftY;
  const sx = Math.max(0, Math.min(sourceWidth - sSize, centerX - sSize / 2));
  const sy = Math.max(0, Math.min(sourceHeight - sSize, centerY - sSize / 2));
  return { sx, sy, sSize };
}

function canvasHasTransparency(ctx: CanvasRenderingContext2D, size: number): boolean {
  try {
    const data = ctx.getImageData(0, 0, size, size).data;
    for (let i = 3; i < data.length; i += 4) {
      if ((data[i] ?? 255) < 250) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((b) => resolve(b), mimeType, quality);
      return;
    }
    try {
      const dataUrl = canvas.toDataURL(mimeType, quality);
      const comma = dataUrl.indexOf(",");
      if (comma < 0) return resolve(null);
      const bin = atob(dataUrl.slice(comma + 1));
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const actualMime =
        /^data:([^;]+);base64,/.exec(dataUrl)?.[1] ?? mimeType;
      resolve(new Blob([arr], { type: actualMime }));
    } catch {
      resolve(null);
    }
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to encode data URL"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Crops, resizes (without upscaling small images), strips EXIF/GPS metadata via canvas re-encoding,
 * preserves transparency where supported, and adaptively compresses below the configured output limit.
 */
export async function processCroppedImage(
  decoded: DecodedImageSource,
  crop: CropArea,
  constraints: ImageProcessingConstraints = PROFILE_AVATAR_CONSTRAINTS,
): Promise<ProcessedImageResult> {
  const { sx, sy, sSize } = computeSquareCropRect(
    decoded.width,
    decoded.height,
    crop,
  );

  // Never upscale small images unnecessarily
  const initialDim = constraints.noUpscale
    ? Math.max(1, Math.min(constraints.outputSize, Math.round(sSize)))
    : constraints.outputSize;

  const candidateDims = Array.from(
    new Set([initialDim, Math.min(initialDim, 384), Math.min(initialDim, 256)]),
  ).filter((d) => d >= 1);

  const qualitySteps = [
    constraints.initialQuality,
    0.78,
    0.7,
    0.6,
    0.5,
    0.42,
  ];

  let bestBelowMax: { blob: Blob; dim: number } | null = null;

  for (const dim of candidateDims) {
    const canvas = document.createElement("canvas");
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new ImageProcessingError("PROCESSING_FAILED", "2D canvas unavailable");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, dim, dim);
    ctx.drawImage(decoded.source, sx, sy, sSize, sSize, 0, 0, dim, dim);

    const hasAlpha =
      decoded.detectedFormat !== "jpeg" && canvasHasTransparency(ctx, dim);

    // Try WebP first (supports both transparency and high compression)
    const formatsToTry: string[] = [constraints.preferredMime];
    if (hasAlpha && !formatsToTry.includes("image/png")) {
      formatsToTry.push("image/png");
    } else if (!hasAlpha && !formatsToTry.includes("image/jpeg")) {
      formatsToTry.push("image/jpeg");
    }

    for (const mime of formatsToTry) {
      const steps = mime === "image/png" ? [undefined] : qualitySteps;
      for (const quality of steps) {
        const blob = await canvasToBlob(canvas, mime, quality);
        if (!blob || blob.size === 0) continue;
        // Skip if browser silently fell back from webp to png when another format is preferred
        if (
          mime === "image/webp" &&
          blob.type !== "image/webp" &&
          !hasAlpha
        ) {
          break;
        }
        if (blob.size <= constraints.targetBytes) {
          const dataUrl = await blobToDataUrl(blob);
          return {
            blob,
            dataUrl,
            width: dim,
            height: dim,
            mimeType: blob.type || mime,
            sizeBytes: blob.size,
            originalSizeBytes: decoded.originalSizeBytes,
          };
        }
        if (
          blob.size <= constraints.maxOutputBytes &&
          (!bestBelowMax || blob.size < bestBelowMax.blob.size)
        ) {
          bestBelowMax = { blob, dim };
        }
      }
      if (bestBelowMax && bestBelowMax.blob.size <= constraints.maxOutputBytes) {
        const dataUrl = await blobToDataUrl(bestBelowMax.blob);
        return {
          blob: bestBelowMax.blob,
          dataUrl,
          width: bestBelowMax.dim,
          height: bestBelowMax.dim,
          mimeType: bestBelowMax.blob.type || mime,
          sizeBytes: bestBelowMax.blob.size,
          originalSizeBytes: decoded.originalSizeBytes,
        };
      }
    }
  }

  throw new ImageProcessingError(
    "COMPRESSION_FAILED",
    "Unable to compress below hard output limit",
  );
}
