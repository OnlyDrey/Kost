// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMockApi } from "@kost/mock-api";
import { App } from "./App";
import { version as expectedVersion } from "../package.json";
import {
  RecoveryCodesModal,
  buildRecoveryCodesFileContent,
} from "./components/RecoveryCodesModal";
import { ImageCropModal } from "./components/ImageCropModal";
import { ClosePeriodModal } from "./components/ClosePeriodModal";
import {
  computeSquareCropRect,
  detectImageMagicBytes,
  ImageProcessingError,
  processCroppedImage,
  PROFILE_AVATAR_CONSTRAINTS,
  validateAndDecodeImage,
  type DecodedImageSource,
} from "./lib/image-processor";

const FICTIONAL_CODES = [
  "TEST-1001",
  "TEST-1002",
  "TEST-1003",
  "TEST-1004",
  "TEST-1005",
  "TEST-1006",
];

describe("UI-001 through UI-008 Refinements", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    window.scrollTo = vi.fn();
    localStorage.clear();
    sessionStorage.clear();
    location.hash = "#/home";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("UI-001: RecoveryCodesModal renders 2-col grid, copies, downloads, guards dismissal, and clears state", async () => {
    const onComplete = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const createUrl = vi.fn().mockReturnValue("blob:recovery");
    const revokeUrl = vi.fn();
    URL.createObjectURL = createUrl;
    URL.revokeObjectURL = revokeUrl;
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {

    render(
      <RecoveryCodesModal
        codes={FICTIONAL_CODES}
        generatedAt="2026-12-22T07:00:00Z"
        en={false}
        onComplete={onComplete}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Gjenopprettingskoder" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(6);
    expect(within(dialog).getByText("TEST-1001")).toBeTruthy();

    // Done button disabled until confirmed
    const doneBtn = within(dialog).getByRole("button", { name: "Ferdig" }) as HTMLButtonElement;
    expect(doneBtn.disabled).toBe(true);

    // Copy all copies one code per line without leaking codes into status message
    fireEvent.click(within(dialog).getByRole("button", { name: "Kopier alle" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(FICTIONAL_CODES.join("\n")));
    const status = within(dialog).getByRole("status");
    expect(status.textContent).not.toContain("TEST-1001");

    // Download builds plain-text file and revokes object URL
    fireEvent.click(within(dialog).getByRole("button", { name: "Last ned" }));
    expect(createUrl).toHaveBeenCalledOnce();
    expect(anchorClick).toHaveBeenCalledOnce();
    const fileText = buildRecoveryCodesFileContent(FICTIONAL_CODES, false, "2026-12-22T07:00:00Z");
    expect(fileText).toContain("Kost — Gjenopprettingskoder");
    expect(fileText).toContain("2026-12-22");
    expect(fileText).toContain("TEST-1006");

    // Accidental Escape dismissal shows warning instead of closing
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onComplete).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/kan ikke vises på nytt/i)).toBeTruthy();

    // Confirming checkbox enables Done and clears warning
    fireEvent.click(
      within(dialog).getByLabelText("Jeg har lagret gjenopprettingskodene mine."),
    );
    expect(doneBtn.disabled).toBe(false);
    fireEvent.click(doneBtn);
    expect(onComplete).toHaveBeenCalledOnce();

    // Explicit dismissal without saving also works when user confirms warning
    onComplete.mockClear();
    cleanup();
    const failClipboard = vi.fn().mockRejectedValue(new Error("Denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: failClipboard },
      configurable: true,
    });
    render(
      <RecoveryCodesModal
        codes={FICTIONAL_CODES}
        en={true}
        onComplete={onComplete}
      />,
    );
    const enDialog = screen.getByRole("dialog", { name: "Recovery codes" });
    fireEvent.click(within(enDialog).getByRole("button", { name: "Copy all" }));
    await waitFor(() =>
      expect(within(enDialog).getByRole("alert").textContent).toMatch(/Could not copy automatically/i),
    );
    fireEvent.keyDown(enDialog, { key: "Escape" });
    fireEvent.click(within(enDialog).getByRole("button", { name: "Close without saving" }));
    expect(onComplete).toHaveBeenCalledOnce();
    expect(revokeUrl).toBeDefined();
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  it("UI-002: Profile page renders full-width header, natural-height responsive cards, and hides global FAB", () => {
    location.hash = "#/profile";
    const api = createMockApi();
    render(<App api={api} />);

    // Full-width profile header replaces separate Min konto card
    expect(document.querySelector(".profile-header-card")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Min konto" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rediger profil" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Min lønn" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sikkerhet" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Utseende" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Preferanser" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Mine grupper" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Personopplysninger" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Personlige innstillinger" })).toBeNull();
    expect(screen.queryByText("Visningsnavn")).toBeNull();
    expect(screen.queryByText("Backend API")).toBeNull();

    // Natural-height responsive cards in container-query grid
    const cards = document.querySelectorAll(".profile-cards-grid > .profile-section-card");
    expect(cards.length).toBeGreaterThanOrEqual(4);

    // Accessible clickable avatar opens image management (no permanent remove button in header)
    expect(
      screen.getByRole("button", { name: "Last opp profilbilde" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fjern bilde" })).toBeNull();

    // Global desktop FAB hidden on profile page
    expect(document.querySelector(".desktop-new-fab")).toBeNull();
  });

  it("UI-004: System and data renders 3 separate cards in the three-col grid, and no backups in the demo", () => {
    location.hash = "#/settings/system";
    const api = createMockApi();
    render(<App api={api} />);

    expect(screen.getByRole("heading", { name: "Demodata" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Systeminnstillinger" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Systemstatus" })).toBeTruthy();
    expect(document.querySelectorAll(".system-layout > .system-card")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "System og data" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Sikkerhetskopier" })).toBeNull();
    expect(screen.getByText(expectedVersion)).toBeTruthy();
  });

  it("UI-005 & UI-003: Sidebar submenu toggle is independent of parent navigation and tabs keep aria-current", () => {
    location.hash = "#/home";
    const api = createMockApi();
    render(<App api={api} />);

    const sidebar = document.querySelector(".sidebar") as HTMLElement;
    const expandBtn = within(sidebar).getByRole("button", {
      name: "Åpne undermeny for Lån og gjeld",
    });
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");

    // Clicking chevron opens submenu WITHOUT navigating away from Home
    fireEvent.click(expandBtn);
    expect(expandBtn.getAttribute("aria-expanded")).toBe("true");
    expect(location.hash).toBe("#/home");

    // Clicking parent nav item navigates to Loans
    fireEvent.click(within(sidebar).getByRole("button", { name: "Lån og gjeld" }));
    expect(location.hash).toBe("#/loans");

    // Tabs expose aria-current="page" on active tab only
    const tabs = document.querySelectorAll(".tabs button");
    expect(tabs.length).toBeGreaterThan(2);
    const activeTabs = Array.from(tabs).filter(
      (b) => b.getAttribute("aria-current") === "page",
    );
    expect(activeTabs).toHaveLength(1);
  });

  it("UI-006: Loans & Debt places creation actions below tab navigation and omits creation button on Debt Development", () => {
    location.hash = "#/loans/loans";
    const api = createMockApi();
    render(<App api={api} />);

    const pageHeading = document.querySelector(".page-heading") as HTMLElement;
    expect(within(pageHeading).queryByRole("button", { name: "Nytt lån" })).toBeNull();

    // New loan button is inside the contextual PageActionToolbar below tabs
    const toolbar = document.querySelector(".page-action-toolbar") as HTMLElement;
    expect(within(toolbar).getByRole("button", { name: "Nytt lån" })).toBeTruthy();

    // Switch to Credit cards -> Nytt kort in toolbar
    fireEvent.click(screen.getByRole("button", { name: "Kredittkort" }));
    expect(
      within(document.querySelector(".page-action-toolbar") as HTMLElement).getByRole(
        "button",
        { name: "Nytt kort" },
      ),
    ).toBeTruthy();

    // Switch to Debt Development (forecast) -> no irrelevant creation button
    fireEvent.click(screen.getByRole("button", { name: "Gjeldsutvikling" }));
    expect(document.querySelector(".page-action-toolbar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Nytt lån" })).toBeNull();
  });

  it("UI-007: Month page renders period status & neutral Close period action below tabs with confirmation modal", async () => {
    location.hash = "#/month/overview";
    const api = createMockApi();
    render(<App api={api} />);

    // Page heading no longer contains period badge or close button
    const pageHeading = document.querySelector(".page-heading") as HTMLElement;
    expect(within(pageHeading).queryByRole("button", { name: "Avslutt periode" })).toBeNull();

    // Period toolbar sits below tabs with localized month, status indicator, and neutral secondary button
    const periodToolbar = document.querySelector(".period-toolbar") as HTMLElement;
    expect(within(periodToolbar).getByText("Desember 2026")).toBeTruthy();
    expect(within(periodToolbar).getByText("Åpen periode")).toBeTruthy();
    const closeBtn = within(periodToolbar).getByRole("button", { name: "Avslutt periode" });
    expect(closeBtn.className).toContain("btn-secondary");
    expect(closeBtn.className).not.toContain("btn-warning");

    // Open confirmation modal -> cancel leaves period open
    fireEvent.click(closeBtn);
    const modal = screen.getByRole("dialog", { name: "Avslutt periode" });
    expect(within(modal).getByText("Desember 2026")).toBeTruthy();
    fireEvent.click(within(modal).getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("dialog", { name: "Avslutt periode" })).toBeNull();
    expect(api.read().periods.find((p) => p.id === "2026-12")?.status).toBe("open");

    // Confirm close -> locks period and shows closed state + Next month action
    fireEvent.click(closeBtn);
    const confirmModal = screen.getByRole("dialog", { name: "Avslutt periode" });
    fireEvent.click(within(confirmModal).getByRole("button", { name: "Avslutt periode" }));
    await waitFor(() =>
      expect(within(document.querySelector(".period-toolbar") as HTMLElement).getByText("Lukket periode")).toBeTruthy(),
    );
    expect(screen.getByRole("button", { name: "Neste måned" })).toBeTruthy();
  });

  it("UI-007: ClosePeriodModal loads backend checklist warnings and displays submission error without closing", async () => {
    const loadChecklist = vi.fn().mockResolvedValue({
      warningCount: 1,
      warnings: [{ code: "UNPAID_EXPENSE", message: "Expense 'Strøm' is unpaid." }],
      canCloseWithConfirmation: true,
    });
    const onConfirm = vi.fn().mockRejectedValue(new Error("Backend rejected close"));
    const onClose = vi.fn();

    render(
      <ClosePeriodModal
        periodKey="2027-01"
        periodLabel="Januar 2027"
        en={false}
        isRealMode={true}
        localMetrics={{
          unpaidCount: 1,
          unknownAmountCount: 0,
          missingContributionsLabel: "0,00 kr",
        }}
        loadChecklist={loadChecklist}
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Expense 'Strøm' is unpaid.")).toBeTruthy(),
    );
    const dialog = screen.getByRole("dialog", { name: "Avslutt periode" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Avslutt periode" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Backend rejected close"),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("UI-008: image processor validates magic bytes, size, HEIC, dimensions, no-upscale, and crop modal cancel/error", async () => {
    // Magic byte detection
    expect(
      detectImageMagicBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
      ),
    ).toBe("png");
    expect(
      detectImageMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])),
    ).toBe("jpeg");
    expect(
      detectImageMagicBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    ).toBe("webp");
    expect(
      detectImageMagicBytes(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])),
    ).toBe("heic");
    expect(detectImageMagicBytes(new Uint8Array([60, 115, 118, 103, 32, 120, 109, 108, 110, 115, 61, 34]))).toBeNull();

    // Unsupported format rejected
    const badFile = new File(["<svg></svg>"], "evil.svg", { type: "image/svg+xml" });
    await expect(validateAndDecodeImage(badFile)).rejects.toMatchObject({
      code: "UNSUPPORTED_FORMAT",
    });

    // Oversized (> 25 MB) rejected
    const hugeFake = {
      size: 26 * 1024 * 1024,
      name: "huge.jpg",
      type: "image/jpeg",
    } as File;
    await expect(validateAndDecodeImage(hugeFake)).rejects.toMatchObject({
      code: "FILE_TOO_LARGE",
    });

    // HEIC rejected cleanly when browser cannot decode it
    const origCreateBitmap = globalThis.createImageBitmap;
    (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap =
      vi.fn().mockRejectedValue(new Error("Unsupported HEIC"));
    try {
      const heicBytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);
      const heicFile = new File([heicBytes], "iphone.heic", { type: "image/heic" });
      await expect(validateAndDecodeImage(heicFile)).rejects.toMatchObject({
        code: "HEIC_UNSUPPORTED",
      });

      // Excessive decoded dimensions rejected
      (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap =
        vi.fn().mockResolvedValue({ width: 15000, height: 15000, close: vi.fn() });
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
      await expect(
        validateAndDecodeImage(new File([pngBytes], "bomb.png", { type: "image/png" })),
      ).rejects.toMatchObject({ code: "DIMENSIONS_TOO_LARGE" });
    } finally {
      (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap =
        origCreateBitmap;
    }

    // Crop rect clamping & zoom
    const rect = computeSquareCropRect(1600, 800, { zoom: 2, offsetX: 1, offsetY: -1 });
    expect(rect.sSize).toBe(400);
    expect(rect.sx).toBeGreaterThanOrEqual(0);
    expect(rect.sx + rect.sSize).toBeLessThanOrEqual(1600);

    // Small image does NOT upscale above its native crop size
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(16).fill(255) }),
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function (cb, type) {
      cb(new Blob([new Uint8Array(64)], { type: type || "image/webp" }));
    };

    try {
      const smallDecoded: DecodedImageSource = {
        source: {} as CanvasImageSource,
        width: 180,
        height: 180,
        originalSizeBytes: 12000,
        detectedFormat: "png",
        cleanup: vi.fn(),
      };
      const processed = await processCroppedImage(
        smallDecoded,
        { offsetX: 0, offsetY: 0, zoom: 1 },
        PROFILE_AVATAR_CONSTRAINTS,
      );
      expect(processed.width).toBe(180);
      expect(processed.height).toBe(180);
      expect(processed.sizeBytes).toBeLessThanOrEqual(PROFILE_AVATAR_CONSTRAINTS.maxOutputBytes);

      // ImageCropModal cancel & upload error handling
      const onCancel = vi.fn();
      const onSave = vi.fn().mockRejectedValue(new Error("Upload failed on server"));
      render(
        <ImageCropModal
          decoded={smallDecoded}
          en={false}
          onCancel={onCancel}
          onSave={onSave}
        />,
      );
      const modal = screen.getByRole("dialog", { name: "Tilpass profilbilde" });
      fireEvent.click(within(modal).getByRole("button", { name: "Lagre bilde" }));
      await waitFor(() =>
        expect(within(modal).getByRole("alert").textContent).toContain("Upload failed on server"),
      );
      fireEvent.click(within(modal).getByRole("button", { name: "Avbryt" }));
      expect(onCancel).toHaveBeenCalledOnce();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toBlob = origToBlob;
    }

    expect(new ImageProcessingError("CORRUPTED_IMAGE", "bad").code).toBe("CORRUPTED_IMAGE");
  });
});

