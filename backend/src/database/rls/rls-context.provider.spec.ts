import { RequestContext } from '../../context/request-context';
import { RlsContextProvider } from './rls-context.provider';

const base = {
  requestId: 'r',
  userId: null,
  organizationId: null,
  businessUnitId: null,
  businessUnitIds: [],
  roles: [],
  permissions: [],
  ip: null,
  userAgent: null,
  locale: 'pt-BR',
};
const provider = (context: RequestContext) =>
  new RlsContextProvider({ get: () => context } as never);

describe('RlsContextProvider — Party (CN-01)', () => {
  it('projects app.party_id only for a PARTY actor', () => {
    const party = new RequestContext({
      ...base,
      actorType: 'PARTY',
      partyId: 'p' as never,
    });
    expect(provider(party).get()).toMatchObject({
      actorType: 'PARTY',
      partyId: 'p',
      userId: '',
      organizationId: '',
    });
    const internal = new RequestContext({
      ...base,
      userId: 'u' as never,
      partyId: 'p' as never,
    });
    expect(provider(internal).get().partyId).toBe('');
    const anonymous = new RequestContext(base);
    expect(provider(anonymous).get()).toMatchObject({
      actorType: 'ANONYMOUS',
      partyId: '',
    });
  });
});
