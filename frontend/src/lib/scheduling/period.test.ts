import { describe, expect, it } from "vitest";

import {
  customPeriod,
  describePeriod,
  MAX_PERIOD_DAYS,
  periodGridDays,
  periodLength,
  periodWindow,
  presetPeriod,
  shiftPeriod,
} from "./period";

const TZ = "America/Recife";
/** Quinta-feira, 10/12/2026, 15h em Recife. */
const NOW = new Date("2026-12-10T18:00:00Z");

describe("período da agenda", () => {
  it("7 dias é a semana atual, de domingo a sábado", () => {
    const period = presetPeriod("WEEK", NOW, TZ);
    expect(period).toEqual({ kind: "WEEK", start: "2026-12-06", end: "2026-12-12" });
    expect(periodLength(period)).toBe(7);
  });

  it("15 dias começa no domingo da semana atual", () => {
    const period = presetPeriod("FORTNIGHT", NOW, TZ);
    expect(period.start).toBe("2026-12-06");
    expect(period.end).toBe("2026-12-20");
    expect(periodLength(period)).toBe(15);
  });

  it("1 mês é o mês do calendário e anda de mês em mês", () => {
    const period = presetPeriod("MONTH", NOW, TZ);
    expect(period).toEqual({ kind: "MONTH", start: "2026-12-01", end: "2026-12-31" });
    expect(shiftPeriod(period, 1, TZ)).toEqual({
      kind: "MONTH",
      start: "2027-01-01",
      end: "2027-01-31",
    });
    expect(shiftPeriod(period, -1, TZ).end).toBe("2026-11-30");
  });

  it("avança e recua pelo tamanho do próprio período", () => {
    const week = presetPeriod("WEEK", NOW, TZ);
    expect(shiftPeriod(week, 1, TZ)).toMatchObject({ start: "2026-12-13", end: "2026-12-19" });
    const custom = customPeriod("2026-12-01", "2026-12-10", TZ);
    expect(shiftPeriod(custom, -1, TZ)).toMatchObject({ start: "2026-11-21", end: "2026-11-30" });
  });

  it("intervalo manual ordena as pontas e respeita o limite", () => {
    expect(customPeriod("2026-12-20", "2026-12-01", TZ)).toMatchObject({
      start: "2026-12-01",
      end: "2026-12-20",
    });
    const long = customPeriod("2026-01-01", "2028-01-01", TZ);
    expect(periodLength(long)).toBe(MAX_PERIOD_DAYS);
  });

  it("a janela vai da meia-noite local do início à do dia seguinte ao fim", () => {
    const window = periodWindow(presetPeriod("WEEK", NOW, TZ), TZ);
    expect(window.from.toISOString()).toBe("2026-12-06T03:00:00.000Z");
    expect(window.to.toISOString()).toBe("2026-12-13T03:00:00.000Z");
    expect(window.days).toHaveLength(7);
  });

  it("a grade de semanas fecha em linhas de sete", () => {
    const days = periodGridDays(presetPeriod("FORTNIGHT", NOW, TZ), TZ);
    expect(days).toHaveLength(21);
    expect(days[0]).toBe("2026-12-06");
    expect(days.at(-1)).toBe("2026-12-26");
  });

  it("descreve o período em português", () => {
    expect(describePeriod(presetPeriod("MONTH", NOW, TZ), TZ)).toBe("Dezembro de 2026");
    expect(describePeriod(presetPeriod("WEEK", NOW, TZ), TZ)).toMatch(/^06 de dez\.? – 12 de dez\.? de 2026$/);
  });
});
