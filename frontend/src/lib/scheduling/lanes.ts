/**
 * Distribuição de ocorrências simultâneas na grade de horas.
 *
 * ## O problema
 *
 * Um plano PMOC gera um atendimento por equipamento, quase sempre no mesmo
 * horário. Cinco atendimentos às 08:00 viravam cinco faixas numa coluna de
 * ~170px — blocos de 34px de largura, sem título legível, empilhados em escada.
 *
 * ## A regra
 *
 * 1. A faixa é calculada pela **altura desenhada**, não pela duração real.
 *    Atendimentos têm altura limitada na grade (`visualEndMinute`), então um
 *    atendimento de 8h que ocupa 30px não "empurra" o das 10:00 para o lado.
 * 2. Cada grupo de sobreposição usa no máximo `maxLanes` faixas. Se precisar
 *    de mais, as `maxLanes - 1` primeiras são desenhadas e o restante vira um
 *    único bloco "+N", estreito, à direita, que lista os demais ao ser aberto.
 *
 * É posicionamento visual. Quem decide que dois eventos conflitam é o
 * servidor (`GET /scheduling/conflicts`).
 */
import type { DaySegment } from "./normalize";

export interface PlacedSegment {
  readonly segment: DaySegment;
  readonly lane: number;
  readonly lanes: number;
  /**
   * O grupo deste segmento transbordou: `lanes` conta só as faixas visíveis,
   * e a grade reserva uma tira estreita à direita para o "+N".
   */
  readonly overflowed?: boolean;
}

export interface OverflowGroup {
  /** Minuto do dia onde o bloco "+N" é desenhado. */
  readonly startMinute: number;
  readonly lane: number;
  readonly lanes: number;
  readonly segments: readonly DaySegment[];
}

export interface DayLayout {
  readonly placed: readonly PlacedSegment[];
  readonly overflow: readonly OverflowGroup[];
}

export function layoutDay(
  segments: readonly DaySegment[],
  options: {
    maxLanes: number;
    /** Fim visual do segmento (minuto), quando a grade limita a altura. */
    visualEndMinute?: (segment: DaySegment) => number;
  },
): DayLayout {
  const maxLanes = Math.max(1, options.maxLanes);
  const endOf = options.visualEndMinute ?? ((segment) => segment.endMinute);
  const ordered = [...segments].sort(
    (left, right) =>
      left.startMinute - right.startMinute ||
      right.endMinute - left.endMinute,
  );

  const placed: PlacedSegment[] = [];
  const overflow: OverflowGroup[] = [];

  let group: { segment: DaySegment; lane: number; end: number }[] = [];
  let groupEnd = -1;

  const closeGroup = () => {
    if (group.length === 0) return;
    const total = Math.max(...group.map((entry) => entry.lane + 1));
    if (total <= maxLanes) {
      for (const entry of group) {
        placed.push({ segment: entry.segment, lane: entry.lane, lanes: total });
      }
    } else {
      const visibleLanes = maxLanes - 1;
      const hidden: DaySegment[] = [];
      for (const entry of group) {
        if (entry.lane < visibleLanes) {
          placed.push({
            segment: entry.segment,
            lane: entry.lane,
            lanes: visibleLanes,
            overflowed: true,
          });
        } else {
          hidden.push(entry.segment);
        }
      }
      overflow.push({
        startMinute: Math.min(...hidden.map((segment) => segment.startMinute)),
        lane: visibleLanes,
        lanes: maxLanes,
        segments: hidden,
      });
    }
    group = [];
  };

  for (const segment of ordered) {
    /** Garante altura mínima de 1 minuto para eventos instantâneos. */
    const end = Math.max(endOf(segment), segment.startMinute + 1);
    if (segment.startMinute >= groupEnd) {
      closeGroup();
      groupEnd = end;
    } else {
      groupEnd = Math.max(groupEnd, end);
    }

    const taken = new Set(
      group
        .filter((entry) => entry.end > segment.startMinute)
        .map((entry) => entry.lane),
    );
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    group.push({ segment, lane, end });
  }
  closeGroup();

  return { placed, overflow };
}
