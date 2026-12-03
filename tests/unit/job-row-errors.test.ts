import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobDeps } from "@/features/jobs/run";

const h = vi.hoisted(() => ({
  notifyTripEnded: vi.fn(),
  notifyDriverCancel: vi.fn(),
  notify: vi.fn(),
  refundedKobo: vi.fn(),
}));
vi.mock("@/features/tripday/end", () => ({ notifyTripEnded: h.notifyTripEnded }));
vi.mock("@/features/cancel/notify-cancel", () => ({ notifyDriverCancel: h.notifyDriverCancel }));
vi.mock("@/features/notify/notify", () => ({ notify: h.notify }));
vi.mock("@/features/requests/refund-total", () => ({ refundedKobo: h.refundedKobo }));

import { autoEndJob } from "@/features/jobs/auto-end";
import { driverNoShowsJob } from "@/features/jobs/driver-no-shows";
import { expireRequestsJob } from "@/features/jobs/expire-requests";
import { lowBalanceJob } from "@/features/jobs/invoices";

const NOW = new Date("2027-03-01T09:00:00Z");

/** A query builder whose every filter returns itself and resolves to `result`. */
function query(result: { data: unknown; error: null | { message: string } }) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "not", "is", "lt", "order", "limit"]) q[m] = () => q;
  q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return q;
}

function deps(rpcData: unknown, from: (table: string) => unknown = () => query({ data: [], error: null })): JobDeps {
  return {
    db: { rpc: async () => ({ data: rpcData, error: null }), from } as unknown as JobDeps["db"],
    notifier: { push: async () => {}, sms: async () => {} },
    payments: {} as JobDeps["payments"],
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const f of Object.values(h)) f.mockReset();
});

describe("one failing row does not stop a job's run", () => {
  it("auto-end notifies every ended instance even when one throws", async () => {
    h.notifyTripEnded.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const n = await autoEndJob.run(deps([{ instance_id: "a" }, { instance_id: "b" }, { instance_id: "c" }]), NOW);
    expect(h.notifyTripEnded).toHaveBeenCalledTimes(3);
    expect(n).toBe(3);
  });

  it("driver-no-shows notifies every cancelled instance even when one throws", async () => {
    h.notifyDriverCancel.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const n = await driverNoShowsJob.run(deps([{ instance_id: "a" }, { instance_id: "b" }]), NOW);
    expect(h.notifyDriverCancel).toHaveBeenCalledTimes(2);
    expect(n).toBe(2);
  });

  it("expire-requests notifies every passenger even when one refund lookup throws", async () => {
    h.refundedKobo.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(1000);
    const rows = [
      { id: "b1", payment_id: "p1", passenger_id: "u1" },
      { id: "b2", payment_id: "p2", passenger_id: "u2" },
    ];
    const n = await expireRequestsJob.run(deps(2, () => query({ data: rows, error: null })), NOW);
    expect(n).toBe(2);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify.mock.calls[0][1]).toBe("u2");
  });

  it("low-balance warns every company even when one company's admin lookup fails", async () => {
    let call = 0;
    const from = () =>
      call++ === 0 ? query({ data: null, error: { message: "db down" } }) : query({ data: [{ user_id: "adm2" }], error: null });
    const n = await lowBalanceJob.run(
      deps([{ company_id: "c1", available_kobo: 5 }, { company_id: "c2", available_kobo: 5 }], from),
      NOW,
    );
    expect(n).toBe(2);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify.mock.calls[0][1]).toBe("adm2");
  });
});
