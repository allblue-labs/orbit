import type { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { EmailService } from '../email/email.service';
import type { EmailConfiguration } from '../email/email.config';
import type { EmailTransportRepository } from '../email/email-transport.repository';
import { ServiceUnavailableException } from '../../exceptions';
import { EmailPartyCodeDelivery } from './party-code.delivery';

// O código do Orbit Connect sai pelo mesmo EmailService/SES do Orbit — sem
// provedor paralelo. Aqui só o cliente SES é dublê; rota, supressão e
// rastreio de envio são os reais.
const config: EmailConfiguration = {
  provider: 'ses',
  from: 'no-reply@example.test',
  region: 'us-east-1',
  routes: {
    TRANSACTIONAL: { from: 'acesso@example.test' },
    INFORMATIONAL: { from: 'novidades@example.test' },
    SUPPORT: { from: 'suporte@example.test' },
  },
};

function fixture(
  options: {
    provider?: 'ses' | 'noop';
    suppressed?: boolean;
    sesFails?: boolean;
  } = {},
) {
  const repository = {
    acceptedDelivery: jest.fn().mockResolvedValue(null),
    prepare: jest
      .fn()
      .mockResolvedValue(
        options.suppressed ? null : '00000000-0000-7000-8000-0000000000c1',
      ),
    accepted: jest.fn().mockResolvedValue(undefined),
    failed: jest.fn().mockResolvedValue(undefined),
  };
  const send = jest.fn<Promise<{ MessageId: string }>, [SendEmailCommand]>();
  if (options.sesFails) send.mockRejectedValue(new Error('ses down'));
  else send.mockResolvedValue({ MessageId: 'ses-message-id' });
  const client = { send, destroy: jest.fn() };
  const effective = { ...config, provider: options.provider ?? 'ses' };
  const email = new EmailService(
    effective,
    client as unknown as SESv2Client,
    repository as unknown as EmailTransportRepository,
  );
  return {
    delivery: new EmailPartyCodeDelivery(email, effective),
    client,
    repository,
  };
}

async function expectUnavailable(pending: Promise<void>): Promise<void> {
  const error = await pending.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ServiceUnavailableException);
  expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
    code: 'PARTY_ACCOUNT_UNAVAILABLE',
  });
}

describe('EmailPartyCodeDelivery', () => {
  it('envia o código pelo remetente transacional do Orbit, com rastreio', async () => {
    const { delivery, client, repository } = fixture();
    expect(delivery.connected).toBe(true);
    await delivery.deliver('Pessoa@Example.Test', '482913');

    expect(repository.prepare).toHaveBeenCalledTimes(1);
    expect(repository.accepted).toHaveBeenCalledTimes(1);
    const input = client.send.mock.calls[0]![0].input;
    expect(input.FromEmailAddress).toBe('acesso@example.test');
    expect(input.Destination?.ToAddresses).toEqual(['pessoa@example.test']);
    expect(input.EmailTags).toContainEqual({
      Name: 'orbit_category',
      Value: 'TRANSACTIONAL',
    });
    const simple = input.Content!.Simple!;
    expect(simple.Subject!.Data).toBe('Seu código de acesso ao Orbit Connect');
    expect(simple.Body!.Text!.Data).toContain('482913');
    expect(simple.Body!.Html!.Data).toContain('482913');
  });

  it('destinatário suprimido (bounce/complaint) não recebe e o fluxo fica indisponível', async () => {
    const { delivery, client } = fixture({ suppressed: true });
    await expectUnavailable(delivery.deliver('x@example.test', '111111'));
    expect(client.send).not.toHaveBeenCalled();
  });

  it('falha do SES vira indisponível, nunca "enviado"', async () => {
    const { delivery } = fixture({ sesFails: true });
    await expectUnavailable(delivery.deliver('x@example.test', '222222'));
  });

  it('sem provedor real (noop) declara-se desconectado', () => {
    expect(fixture({ provider: 'noop' }).delivery.connected).toBe(false);
  });
});
