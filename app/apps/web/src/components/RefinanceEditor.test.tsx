// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { RealBackendClient } from "../api/real-adapter";
import { RefinanceEditor } from "./RefinanceEditor";

afterEach(cleanup);

it("previews the selected balances and retries the same confirmed refinancing intent", async () => {
  const post = vi.fn().mockResolvedValueOnce({
    newLoanPrincipalMinor: "10500", participantTotals: [{ participantId: "person", resultingPercentBps: 10000 }],
  }).mockRejectedValueOnce(new Error("Response lost")).mockResolvedValueOnce({});
  const onSaved = vi.fn().mockResolvedValue(undefined);
  render(<RefinanceEditor
    client={{ http: { request: post } } as unknown as RealBackendClient}
    group={{ id: "g1", name: "Fixture", members: ["person"], private: false }}
    loans={[{ id: "l1", name: "Fixture loan", active: true, group: "g1", balance: 10000,
      principal: 12000, rate: 2, fee: 0, term: 1000, day: 15, months: 12,
      lender: "", rule: "", debtRule: "", type: "annuity" }]}
    person={() => "Fixture participant"} today="2026-12-24" locale="en"
    t={(_, english) => english} onSaved={onSaved}
  />);
  const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fill("Name", "New loan");
  fill("Nominal interest (%)", "4.1");
  fill("Months", "12");
  fill("Refinancing fee", "5");
  fireEvent.click(screen.getByLabelText("Fixture loan"));
  fill("Fixture participant (%)", "100");
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  const confirm = await screen.findByRole("button", { name: "Confirm refinancing" });
  expect(post).toHaveBeenCalledWith("POST", "/loans/refinance/preview", { body: {
    oldDebts: [{ oldLoanId: "l1", label: "Fixture loan", amountMinor: "10000", ownershipBps: { person: 10000 } }],
    feeMinor: "500", feeAllocationMode: "RESULTING_SPLIT",
  } });
  fireEvent.click(confirm);
  expect((await screen.findByRole("alert")).textContent).toContain("Response lost");
  fireEvent.click(confirm);
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(post.mock.calls[1]).toEqual(post.mock.calls[2]);
  expect(post.mock.calls[2]?.[2].body).toMatchObject({ closeOldLoans: false, idempotencyKey: expect.any(String) });
});
