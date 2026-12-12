import { describe, expect, it } from "vitest";

import { layoutDay } from "./lanes";
import type { DaySegment } from "./normalize";

function seg(id: string, start: number, end: number, type = "OPERATION"): DaySegment {
  return {
    occurrence: { occurrenceId: id, eventId: id, type } as DaySegment["occurrence"],
    startMinute: start,
    endMinute: end,
    continuesBefore: false,
    continuesAfter: false,
  };
}

describe("layoutDay", () => {
  it("cinco atendimentos PMOC no mesmo horário viram 1 bloco + \"+4\" na semana", () => {
    const segments = ["a", "b", "c", "d", "e"].map((id) => seg(id, 480, 540));
    const layout = layoutDay(segments, { maxLanes: 2 });
    expect(layout.placed).toHaveLength(1);
    expect(layout.placed[0]).toMatchObject({ lane: 0, lanes: 1, overflowed: true });
    expect(layout.overflow).toHaveLength(1);
    expect(layout.overflow[0]).toMatchObject({ startMinute: 480, lane: 1, lanes: 2 });
    expect(layout.overflow[0].segments).toHaveLength(4);
  });

  it("dois simultâneos cabem lado a lado sem \"+N\"", () => {
    const layout = layoutDay([seg("a", 480, 540), seg("b", 480, 540)], { maxLanes: 2 });
    expect(layout.overflow).toHaveLength(0);
    expect(layout.placed.map((entry) => entry.lane).sort()).toEqual([0, 1]);
  });

  it("usa a altura desenhada: um atendimento longo não espreme o seguinte", () => {
    const long = seg("longo", 480, 1080);
    const later = seg("depois", 600, 660);
    const layout = layoutDay([long, later], {
      maxLanes: 2,
      visualEndMinute: (segment) => segment.startMinute + 30,
    });
    expect(layout.placed.every((entry) => entry.lanes === 1)).toBe(true);
  });

  it("sem limite de altura, eventos sobrepostos dividem a coluna", () => {
    const layout = layoutDay([seg("a", 480, 1080, "VISIT"), seg("b", 600, 660, "VISIT")], {
      maxLanes: 5,
    });
    expect(layout.placed.every((entry) => entry.lanes === 2)).toBe(true);
  });
});
