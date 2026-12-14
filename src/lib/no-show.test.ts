import { describe, expect, it } from "vitest";
import { canMarkNoShow, noShowAllowedFromMs, parseToleranceMinutes } from "./no-show";

describe("parseToleranceMinutes (gêmeo do trigger)", () => {
  it("número, string de dígitos, ausente e lixo", () => {
    expect(parseToleranceMinutes(5)).toBe(5);
    expect(parseToleranceMinutes(7.9)).toBe(7);
    expect(parseToleranceMinutes(" 10 ")).toBe(10);
    expect(parseToleranceMinutes(null)).toBe(0);
    expect(parseToleranceMinutes("abc")).toBe(0);
    expect(parseToleranceMinutes(-3)).toBe(0);
    expect(parseToleranceMinutes(999)).toBe(240);
  });
});

describe("canMarkNoShow", () => {
  const start = Date.parse("2026-12-07T19:30:00-03:00");
  it("início é o horário em BRT mais a tolerância", () => {
    expect(noShowAllowedFromMs("2026-12-07", "19:30:00", 5)).toBe(start + 5 * 60_000);
  });
  it("antes do horário e dentro da tolerância: não", () => {
    expect(canMarkNoShow("2026-12-07", "19:30:00", 5, start - 60_000)).toBe(false);
    expect(canMarkNoShow("2026-12-07", "19:30:00", 5, start + 4 * 60_000)).toBe(false);
  });
  it("depois da tolerância: sim", () => {
    expect(canMarkNoShow("2026-12-07", "19:30:00", 5, start + 5 * 60_000)).toBe(true);
    expect(canMarkNoShow("2026-12-07", "19:30", 0, start)).toBe(true);
  });
  it("reserva de dias atrás pode; de dias à frente não", () => {
    expect(canMarkNoShow("2026-12-03", "19:30:00", 5, start)).toBe(true);
    expect(canMarkNoShow("2026-12-08", "12:00:00", 0, start)).toBe(false);
  });
});
