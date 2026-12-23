import { describe, expect, it } from "vitest";

import { trimCookieText } from "../src/modules/auth/cookie-text.js";

describe("trimCookieText", () => {
  it.each([
    ["", ""],
    [" \t ", ""],
    ["a", "a"],
    [" \ta b\t ", "a b"],
    ["\u00a0a\u00a0", "\u00a0a\u00a0"],
    ["\u2000a\n", "\u2000a\n"],
  ])("trims space and tab only: %j", (text, expected) => {
    expect(trimCookieText(text)).toBe(expected);
  });

  // The header is read before sign-in, so its cost must stay proportional to its length. A
  // quadratic trim needs minutes for this input; a linear one, a few milliseconds.
  it("stays linear on a long run of inner spaces", () => {
    const text = `a${" ".repeat(1_000_000)}b`;
    const started = performance.now();
    expect(trimCookieText(text)).toBe(text);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
