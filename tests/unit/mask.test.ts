import { describe, expect, it } from "vitest";
import { maskMessage, OFF_APP_WARNING } from "@/features/chat/mask";

describe("maskMessage", () => {
  it("hides phone numbers and flags off-app phrases", () => {
    const r = maskMessage("call me on 0803 123 4567");
    expect(r.body).toBe("call me on [number hidden]");
    expect(r.reasons).toEqual(
      expect.arrayContaining(["phone_or_account", "off_app"]),
    );
    expect(r.flagged).toBe(true);
  });
  it("hides digits separated by dashes, plus prefixes and account numbers", () => {
    expect(maskMessage("0-8-0-3-1-2-3-4-5-6-7").body).toBe("[number hidden]");
    expect(maskMessage("+234 803 123 4567").body).toBe("[number hidden]");
    expect(maskMessage("acct 0123456789 GTB").body).toBe(
      "acct [number hidden] GTB",
    );
  });
  it("hides numbers with multi-character separators", () => {
    for (const t of [
      "0803 - 123 - 4567",
      "0803  123  4567",
      "(0803) 123-4567",
      "+234 (0) 803 123 4567",
    ]) {
      const r = maskMessage(t);
      expect(r.body).toBe("[number hidden]");
      expect(r.body).not.toMatch(/\d/);
      expect(r.flagged).toBe(true);
    }
  });
  it("masks date-shaped phone numbers", () => {
    for (const t of [
      "0803-12-34 5678",
      "0803-12-34567",
      "0803-12-34-567",
      "1234-56-78 9012",
      "0803-12-34 56:78",
    ]) {
      const r = maskMessage(t);
      expect(r.body).not.toMatch(/\d{4}/);
      expect(r.flagged).toBe(true);
    }
  });
  it("masks ISO date+time text (accepted false positive)", () => {
    const r = maskMessage("meet 2026-12-07 06:45");
    expect(r.flagged).toBe(true);
    expect(r.body).toMatch(/\[number hidden\]/);
  });
  it("hides emails without double-masking their digits", () => {
    const r = maskMessage("ada@example.com");
    expect(r.body).toBe("[email hidden]");
    expect(r.reasons).toEqual(["email"]);
    expect(maskMessage("mail ada.0123456789@example.com").reasons).toEqual([
      "email",
    ]);
  });
  it("flags off-app phrases without changing the text", () => {
    const r = maskMessage("pay me directly");
    expect(r).toEqual({
      body: "pay me directly",
      flagged: true,
      reasons: ["off_app"],
    });
    expect(maskMessage("WhatsApp me").flagged).toBe(true);
  });
  it("leaves ordinary messages alone", () => {
    for (const t of [
      "I will be at the gate in 5 minutes, bus stop 12",
      "Plate KJA 123 AB",
    ]) {
      expect(maskMessage(t)).toEqual({ body: t, flagged: false, reasons: [] });
    }
  });
  it("exports the warning", () => {
    expect(OFF_APP_WARNING).toMatch(/keep chat and payment in SeatShare/);
  });
});
