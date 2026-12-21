import { describe, expect, it } from "vitest";
import {
  decimalSign,
  parseCountedCash,
  parseDraftBody,
  parseRedactInput,
  parseSourceText,
} from "./validation";

describe("parseCountedCash", () => {
  it("menerima nominal bulat, titik, dan koma tanpa pembulatan", () => {
    expect(parseCountedCash("100000")).toEqual({ ok: true, value: "100000" });
    expect(parseCountedCash("100000.50")).toEqual({ ok: true, value: "100000.50" });
    expect(parseCountedCash("100000,5")).toEqual({ ok: true, value: "100000.5" });
    expect(parseCountedCash(" 00012.30 ")).toEqual({ ok: true, value: "12.30" });
    expect(parseCountedCash("0")).toEqual({ ok: true, value: "0" });
  });

  it("menolak kosong, negatif, bukan angka, dan lebih dari dua desimal", () => {
    for (const raw of ["", "  ", "-1", "12.345", "1.2.3", "1,2,3", "abc", "1e5", "1 000", ".5", "5.", "+5"]) {
      expect(parseCountedCash(raw).ok, raw).toBe(false);
    }
  });

  it("menolak nominal >= 10^18 secara eksak", () => {
    expect(parseCountedCash("999999999999999999").ok).toBe(true);
    expect(parseCountedCash("999999999999999999.99").ok).toBe(true);
    expect(parseCountedCash("1000000000000000000").ok).toBe(false);
    expect(parseCountedCash("0001000000000000000000").ok).toBe(false);
  });
});

describe("parseRedactInput dan validasi teks", () => {
  it("memecah nilai redact per baris dan menolak batas", () => {
    expect(parseRedactInput("Budi\n\n  Sari  ")).toEqual({ ok: true, values: ["Budi", "Sari"] });
    expect(parseRedactInput("")).toEqual({ ok: true, values: [] });
    expect(parseRedactInput(Array.from({ length: 501 }, (_, i) => `n${i}`).join("\n")).ok).toBe(false);
    expect(parseRedactInput("x".repeat(257)).ok).toBe(false);
    expect(parseRedactInput("x".repeat(256)).ok).toBe(true);
  });

  it("membatasi teks sumber dan body 20.000 karakter", () => {
    expect(parseSourceText("   ").ok).toBe(false);
    expect(parseSourceText("a".repeat(20000)).ok).toBe(true);
    expect(parseSourceText("a".repeat(20001)).ok).toBe(false);
    expect(parseDraftBody(" ").ok).toBe(false);
    expect(parseDraftBody("a".repeat(20000)).ok).toBe(true);
    expect(parseDraftBody("a".repeat(20001)).ok).toBe(false);
  });
});

describe("decimalSign", () => {
  it("mengenali negatif, nol, dan positif", () => {
    expect(decimalSign("-0.01")).toBe(-1);
    expect(decimalSign("-2500.00")).toBe(-1);
    expect(decimalSign("0.00")).toBe(0);
    expect(decimalSign("-0.00")).toBe(0);
    expect(decimalSign("12.50")).toBe(1);
  });
});
