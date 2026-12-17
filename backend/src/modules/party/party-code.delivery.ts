import { Inject, Injectable } from '@nestjs/common';
import { brandedEmail } from '../email/email-layout';
import {
  EMAIL_CONFIGURATION,
  type EmailConfiguration,
} from '../email/email.config';
import { EmailService } from '../email/email.service';
import { ServiceUnavailableException } from '../../exceptions';
import type { PartyCodeDelivery } from './party.types';

/**
 * Código de verificação do Orbit Connect pelo e-mail transacional do Orbit.
 * Sem provedor real (`noop`), declara-se desconectado e o fluxo de conta
 * responde "indisponível" em vez de fingir que enviou.
 */
@Injectable()
export class EmailPartyCodeDelivery implements PartyCodeDelivery {
  constructor(
    private readonly email: EmailService,
    @Inject(EMAIL_CONFIGURATION) private readonly config: EmailConfiguration,
  ) {}

  get connected(): boolean {
    return this.config.provider !== 'noop';
  }

  async deliver(recipient: string, code: string): Promise<void> {
    const title = 'Seu código de acesso ao Orbit Connect';
    const text = `Use o código ${code} para entrar no Orbit Connect. Ele vale por 10 minutos. Se não foi você, ignore este e-mail.`;
    const result = await this.email.send({
      category: 'TRANSACTIONAL',
      to: recipient,
      ...brandedEmail(
        title,
        text,
        `<p style="font-size:16px;line-height:1.5">Use o código abaixo para entrar no Orbit Connect. Ele vale por 10 minutos.</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:24px 0">${code}</p>
<p style="font-size:14px;color:#687891">Se não foi você, ignore este e-mail.</p>`,
      ),
    });
    if (result.status === 'FAILED')
      throw new ServiceUnavailableException(
        'Não foi possível enviar o código agora. Tente novamente em instantes.',
        'PARTY_ACCOUNT_UNAVAILABLE',
      );
  }
}
