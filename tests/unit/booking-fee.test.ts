import { describe, expect, it } from "vitest";
import { bookingFeeFor } from "@/features/booking/quote";

describe("bookingFeeFor", () => {
  it("is 0 for a member on a group trip", () => {
    expect(bookingFeeFor(10000, { memberOfTripCompany: true, visibility: "group" })).toBe(0);
  });
  it("is 0 for a member on a both trip", () => {
    expect(bookingFeeFor(10000, { memberOfTripCompany: true, visibility: "both" })).toBe(0);
  });
  it("is the public fee for a non-member on a both trip", () => {
    expect(bookingFeeFor(10000, { memberOfTripCompany: false, visibility: "both" })).toBe(10000);
  });
  it("is the public fee on a public trip, member or not", () => {
    expect(bookingFeeFor(10000, { memberOfTripCompany: true, visibility: "public" })).toBe(10000);
    expect(bookingFeeFor(10000, { memberOfTripCompany: false, visibility: "public" })).toBe(10000);
  });
});
