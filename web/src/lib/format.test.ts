import { describe, expect, it } from "vitest";
import { formatRupiahExact } from "./format";

describe("formatRupiahExact", () => {
  it("memformat string uang tanpa melewati Number", () => {
    expect(formatRupiahExact("100000.00")).toBe("Rp100.000");
    expect(formatRupiahExact("100000.50")).toBe("Rp100.000,50");
    expect(formatRupiahExact("-2500.00")).toBe("-Rp2.500");
    expect(formatRupiahExact("0.00")).toBe("Rp0");
    expect(formatRupiahExact("123456789012345678.99")).toBe(
      "Rp123.456.789.012.345.678,99",
    );
  });
});
