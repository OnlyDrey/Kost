// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/http-client";
import { ClosePeriodModal } from "./ClosePeriodModal";

afterEach(cleanup);

it("blocks failed checks and requires fresh acknowledgement after a stale checklist", async () => {
  const load = vi.fn()
    .mockRejectedValueOnce(new ApiError({ status: 503, code: "UNAVAILABLE", message: "Checklist unavailable" }))
    .mockResolvedValueOnce({ warningCount: 0, warnings: [], canCloseWithConfirmation: true, checklistVersion: "first" })
    .mockResolvedValueOnce({ warningCount: 1, warnings: [{ code: "NEW", message: "Unpaid invoice" }], canCloseWithConfirmation: true, checklistVersion: "second" });
  const confirm = vi.fn()
    .mockRejectedValueOnce(new ApiError({ status: 409, code: "CHECKLIST_CHANGED", message: "Review again" }))
    .mockResolvedValueOnce(undefined);
  render(<ClosePeriodModal periodKey="2026-12" periodLabel="December" en isRealMode
    localMetrics={{ unpaidCount: 0, unknownAmountCount: 0, missingContributionsLabel: "0" }}
    loadChecklist={load} onConfirm={confirm} onClose={() => {}} />);
  const close = () => screen.getByRole("button", { name: "Close period" }) as HTMLButtonElement;
  await screen.findByText("Checklist unavailable");
  expect(close().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(close().disabled).toBe(false));
  fireEvent.click(close());
  await screen.findByText("Unpaid invoice");
  expect(confirm.mock.calls).toEqual([["first"]]);
  await waitFor(() => expect(close().disabled).toBe(false));
  fireEvent.click(close());
  expect(confirm.mock.calls).toEqual([["first"], ["second"]]);
});
