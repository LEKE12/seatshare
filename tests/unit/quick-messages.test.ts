import { describe, expect, it } from "vitest";
import {
  QUICK_MESSAGES,
  isQuickMessage,
} from "@/features/tripday/quick-messages";

describe("quick messages", () => {
  it("lists the fixed texts per role", () => {
    expect(QUICK_MESSAGES.driver).toEqual([
      "I'm at the pickup",
      "2 minutes away",
      "Running 5 min late",
    ]);
    expect(QUICK_MESSAGES.passenger).toEqual([
      "I'm at the pickup",
      "On my way",
      "Running 2 min late",
    ]);
  });
  it("rejects a text that is not in the list for the role", () => {
    expect(isQuickMessage("driver", "2 minutes away")).toBe(true);
    expect(isQuickMessage("driver", "On my way")).toBe(false);
    expect(isQuickMessage("passenger", "call me on 08012345678")).toBe(false);
  });
});
