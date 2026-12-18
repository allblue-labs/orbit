import { transactionalPushMessage } from '../notifications/push-message';
import { connectOpportunityDeepLink } from './connect-request.worker';

describe('aviso de oportunidade do Connect', () => {
  const id = '019a0000-0000-7000-8000-000000000001';

  it('usa o destino canônico /field aceito pelo push', () => {
    const link = connectOpportunityDeepLink(id);
    expect(link).toBe(`/field/connect/opportunities/${id}`);
    expect(
      transactionalPushMessage(
        'Nova solicitação pelo Orbit Connect',
        'Instalação — protocolo CN-ABC123. Responda em até 72 h.',
        {
          connectKind: 'CONNECT_REQUEST_RECEIVED',
          connectOpportunityId: id,
          deepLink: link,
        },
      ).data.deepLink,
    ).toBe(link);
  });
});
