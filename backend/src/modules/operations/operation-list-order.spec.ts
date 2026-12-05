import { operationListOrder } from './operation.repository';

describe('operationListOrder', () => {
  it('sem recorte de data: abertos e agendados no topo, o mais recente primeiro', () => {
    expect(operationListOrder({})).toEqual([
      { listRank: 'asc' },
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('com recorte de data: cronológica, como a agenda do dia', () => {
    expect(
      operationListOrder({ scheduledFrom: new Date('2026-12-05T00:00:00Z') }),
    ).toEqual([
      { scheduledStart: 'asc' },
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);
  });
});
