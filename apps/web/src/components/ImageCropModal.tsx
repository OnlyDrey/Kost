import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, Upload, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@kost/ui";
import {
  computeSquareCropRect,
  getImageErrorMessage,
  ImageProcessingError,
  processCroppedImage,
  PROFILE_AVATAR_CONSTRAINTS,
  type CropArea,
  type DecodedImageSource,
  type ImageProcessingConstraints,
  type ProcessedImageResult,
} from "../lib/image-processor";

export interface ImageCropModalProps {
  decoded: DecodedImageSource;
  en: boolean;
  title?: string;
  constraints?: ImageProcessingConstraints;
  onCancel: () => void;
  onSave: (result: ProcessedImageResult) => Promise<void> | void;
}

const VIEWPORT_PX = 256;
const PREVIEW_PX = 76;

export function ImageCropModal({
  decoded,
  en,
  title,
  constraints = PROFILE_AVATAR_CONSTRAINTS,
  onCancel,
  onSave,
}: ImageCropModalProps) {
  const t = (nb: string, eng: string) => (en ? eng : nb);
  const dialogRef = useRef<HTMLElement>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const [crop, setCrop] = useState<CropArea>({ offsetX: 0, offsetY: 0, zoom: 1 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current
      ?.querySelector<HTMLElement>("input,button")
      ?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);

  // Render square crop viewport and circular avatar preview whenever crop changes
  useEffect(() => {
    const { sx, sy, sSize } = computeSquareCropRect(
      decoded.width,
      decoded.height,
      crop,
    );

    const drawTo = (canvas: HTMLCanvasElement | null, size: number) => {
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(decoded.source, sx, sy, sSize, sSize, 0, 0, size, size);
    };

    drawTo(stageCanvasRef.current, VIEWPORT_PX);
    drawTo(previewCanvasRef.current, PREVIEW_PX);
  }, [decoded, crop]);

  const adjustZoom = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(3, Number(nextZoom.toFixed(2))));
    setCrop((prev) => ({ ...prev, zoom: clamped }));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: crop.offsetX,
      startOffsetY: crop.offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    // Scale drag delta relative to viewport width so dragging tracks naturally
    const sensitivity = 2 / Math.max(120, VIEWPORT_PX * 0.65);
    setCrop((prev) => ({
      ...prev,
      offsetX: Math.max(-1, Math.min(1, drag.startOffsetX + dx * sensitivity)),
      offsetY: Math.max(-1, Math.min(1, drag.startOffsetY + dy * sensitivity)),
    }));
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const processed = await processCroppedImage(decoded, crop, constraints);
      await onSave(processed);
    } catch (err) {
      if (err instanceof ImageProcessingError) {
        setError(getImageErrorMessage(err.code, en, constraints));
      } else {
        setError(
          err instanceof Error && err.message
            ? err.message
            : t(
                "Kunne ikke laste opp profilbildet. Prøv igjen.",
                "Could not upload profile picture. Please try again.",
              ),
        );
      }
      setBusy(false);
    }
  };

  const origKb = Math.max(1, Math.round(decoded.originalSizeBytes / 1024));
  const origLabel =
    origKb >= 1024 ? `${(origKb / 1024).toFixed(1)} MB` : `${origKb} kB`;

  return createPortal(
    <div
      className="overlay overlay-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className="dialog dialog-center image-crop-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="image-crop-title"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
          if (e.key === "Tab") {
            const nodes = Array.from(
              dialogRef.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not([hidden]):not(:disabled),[tabindex="0"]',
              ) ?? [],
            ).filter((n) => n.getClientRects().length > 0);
            const first = nodes[0];
            const last = nodes.at(-1);
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header>
          <h2 id="image-crop-title">
            {title ?? t("Tilpass profilbilde", "Adjust profile picture")}
          </h2>
          <Button
            className="icon-btn"
            disabled={busy}
            aria-label={t("Lukk", "Close")}
            onClick={onCancel}
          >
            <X size={19} />
          </Button>
        </header>

        <div className="dialog-body image-crop-body">
          <div className="image-crop-workspace">
            <div
              className="image-crop-stage"
              role="application"
              aria-label={t(
                "Dra bildet for å justere utsnittet",
                "Drag image to reposition crop",
              )}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
            >
              <canvas
                ref={stageCanvasRef}
                width={VIEWPORT_PX}
                height={VIEWPORT_PX}
                className="image-crop-canvas"
              />
              <div className="image-crop-circle-mask" aria-hidden="true" />
            </div>

            <div className="image-crop-preview-col">
              <span className="muted image-crop-preview-label">
                {t("Forhåndsvisning", "Preview")}
              </span>
              <div className="image-crop-avatar-preview">
                <canvas
                  ref={previewCanvasRef}
                  width={PREVIEW_PX}
                  height={PREVIEW_PX}
                />
              </div>
              <small className="muted image-crop-meta">
                {decoded.width} × {decoded.height} px · {origLabel}
              </small>
              <small className="muted image-crop-meta">
                {t(
                  "Optimaliseres automatisk før opplasting.",
                  "Automatically optimized before upload.",
                )}
              </small>
            </div>
          </div>

          <div className="image-crop-zoom-row">
            <Button
              tone="ghost"
              className="icon-btn"
              disabled={busy || crop.zoom <= 1}
              aria-label={t("Zoom ut", "Zoom out")}
              onClick={() => adjustZoom(crop.zoom - 0.2)}
            >
              <ZoomOut size={17} />
            </Button>
            <input
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={crop.zoom}
              disabled={busy}
              aria-label={t("Zoom", "Zoom")}
              className="image-crop-slider"
              onChange={(e) => adjustZoom(Number(e.target.value))}
            />
            <Button
              tone="ghost"
              className="icon-btn"
              disabled={busy || crop.zoom >= 3}
              aria-label={t("Zoom inn", "Zoom in")}
              onClick={() => adjustZoom(crop.zoom + 0.2)}
            >
              <ZoomIn size={17} />
            </Button>
            <Button
              tone="secondary"
              disabled={
                busy ||
                (crop.zoom === 1 && crop.offsetX === 0 && crop.offsetY === 0)
              }
              onClick={() => setCrop({ offsetX: 0, offsetY: 0, zoom: 1 })}
            >
              <RotateCcw size={15} />
              {t("Nullstill", "Reset")}
            </Button>
          </div>

          {error && (
            <p className="recovery-feedback recovery-feedback-warn" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer>
          <Button tone="secondary" disabled={busy} onClick={onCancel}>
            {t("Avbryt", "Cancel")}
          </Button>
          <Button
            tone="primary"
            disabled={busy}
            onClick={() => void handleSave()}
          >
            <Upload size={16} />
            {busy
              ? t("Behandler og lagrer…", "Processing and saving…")
              : t("Lagre bilde", "Save image")}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
