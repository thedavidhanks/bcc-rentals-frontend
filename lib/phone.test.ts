import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import {
  formatUSPhone,
  isCompleteUSPhone,
  nextPhoneValue,
  phoneDigits,
  usPhoneSchema,
  US_PHONE_PATTERN,
} from "./phone";

describe("formatUSPhone", () => {
  it.each([
    ["", ""],
    ["4", "(4"],
    ["42", "(42"],
    ["423", "(423) "],
    ["4231", "(423) 1"],
    ["42312", "(423) 12"],
    ["423122", "(423) 122-"],
    ["4231224", "(423) 122-4"],
    ["42312245", "(423) 122-45"],
    ["423122456", "(423) 122-456"],
    ["4231224567", "(423) 122-4567"],
  ])("formats %j as %j", (typed, shown) => {
    expect(formatUSPhone(typed)).toBe(shown);
  });

  it("drops the +1 country code from a paste", () => {
    expect(formatUSPhone("+1 423 122 4567")).toBe("(423) 122-4567");
    expect(formatUSPhone("+1 (423) 122-4567")).toBe("(423) 122-4567");
  });

  it("accepts dotted input", () => {
    expect(formatUSPhone("423.122.4567")).toBe("(423) 122-4567");
  });

  it("caps at 10 digits", () => {
    expect(formatUSPhone("423122456789")).toBe("(423) 122-4567");
  });

  it("strips letters", () => {
    expect(formatUSPhone("4a2b3c")).toBe("(423) ");
    expect(formatUSPhone("abcdefg")).toBe("");
  });

  it("is idempotent on a formatted value", () => {
    expect(formatUSPhone("(423) 122-4567")).toBe("(423) 122-4567");
  });
});

describe("phoneDigits", () => {
  it("strips non-digits, drops one leading 1, caps at 10", () => {
    expect(phoneDigits("+1 (423) 122-4567")).toBe("4231224567");
    expect(phoneDigits("11234")).toBe("1234");
    expect(phoneDigits("4231224567999")).toBe("4231224567");
  });
});

describe("isCompleteUSPhone", () => {
  it("is false at 9 digits and true at 10", () => {
    expect(isCompleteUSPhone("423122456")).toBe(false);
    expect(isCompleteUSPhone("(423) 122-456")).toBe(false);
    expect(isCompleteUSPhone("4231224567")).toBe(true);
    expect(isCompleteUSPhone("(423) 122-4567")).toBe(true);
  });

  it("is false for empty input", () => {
    expect(isCompleteUSPhone("")).toBe(false);
  });
});

describe("nextPhoneValue (backspace handling)", () => {
  it("backspace from '(423) ' goes to '(42'", () => {
    expect(nextPhoneValue("(423) ", "(423)")).toBe("(42");
  });

  it("backspace from '(423) 122-' goes to '(423) 12'", () => {
    expect(nextPhoneValue("(423) 122-", "(423) 122")).toBe("(423) 12");
  });

  it("backspace can clear the whole field", () => {
    let value = "(423) 122-4567";
    for (let i = 0; i < 20 && value; i++) {
      value = nextPhoneValue(value, value.slice(0, -1));
    }
    expect(value).toBe("");
  });

  it("ordinary digit deletion reformats", () => {
    expect(nextPhoneValue("(423) 1", "(423) ")).toBe("(423) ");
    expect(nextPhoneValue("(4", "(")).toBe("");
  });

  it("typing appends digits through the formatter", () => {
    expect(nextPhoneValue("(42", "(423")).toBe("(423) ");
    expect(nextPhoneValue("(423) 122-4567", "(423) 122-45678")).toBe("(423) 122-4567");
  });

  it("deleting a separator mid-value drops the digit before it", () => {
    expect(nextPhoneValue("(423) 122-4567", "(423) 1224567")).toBe("(423) 124-567");
  });
});

describe("usPhoneSchema (shared with customerSchema)", () => {
  it("accepts a formatted 10-digit number", () => {
    expect(usPhoneSchema.safeParse("(423) 122-4567").success).toBe(true);
    expect(US_PHONE_PATTERN.test("(423) 122-4567")).toBe(true);
  });

  it.each(["4231224567", "555-0100", "(423) 122-456", "(423)122-4567", ""])(
    "rejects %j",
    (value) => {
      expect(usPhoneSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe("server-only boundary", () => {
  it("does not import server-only (the booking widget uses it)", () => {
    const src = readFileSync(path.join(__dirname, "phone.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s+["']server-only["']/m);
  });
});
