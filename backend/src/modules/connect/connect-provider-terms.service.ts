import { Injectable } from '@nestjs/common';
import {
  ConflictException,
  ForbiddenException,
  ValidationException,
} from '../../exceptions';
import { generateUuidV7 } from '../../utils';
import type { ConnectProviderTermsReadModel } from './connect-conversation.contracts';
import { ConnectConversationRepository } from './connect-conversation.repository';
import type { ConnectActor } from './connect-profile.service';

/**
 * Termos do prestador do Orbit Connect: aceite versionado por organização.
 *
 * O mecanismo é este; o **texto** não. B-06 continua bloqueado até a
 * aprovação e publicação dos textos definitivos. Enquanto
 * `CONNECT_PROVIDER_TERMS_VERSION` e `CONNECT_PROVIDER_TERMS_SHA256` não
 * estiverem definidos, não há versão publicada: aceitar é recusado e nada é
 * exigido. `CONNECT_PROVIDER_TERMS_REQUIRED=true` passa a exigir o aceite da
 * versão vigente antes de agir comercialmente (hoje: enviar mensagem).
 *
 * Histórico e auditoria: cada aceite é uma linha imutável (sem UPDATE nem
 * DELETE para o runtime) com versão, hash do texto aceito, usuário e data.
 * Uma versão nova não apaga a anterior; exige um aceite novo.
 */
@Injectable()
export class ConnectProviderTermsService {
  constructor(private readonly repository: ConnectConversationRepository) {}

  current(environment: NodeJS.ProcessEnv = process.env): {
    version: string | null;
    sha256: string | null;
    required: boolean;
  } {
    const version = environment.CONNECT_PROVIDER_TERMS_VERSION?.trim() || null;
    const sha256 =
      environment.CONNECT_PROVIDER_TERMS_SHA256?.trim().toLowerCase() || null;
    const published =
      Boolean(version && /^[A-Za-z0-9._-]{1,40}$/.test(version)) &&
      Boolean(sha256 && /^[a-f0-9]{64}$/.test(sha256));
    return {
      version: published ? version : null,
      sha256: published ? sha256 : null,
      required:
        published &&
        (environment.CONNECT_PROVIDER_TERMS_REQUIRED ?? 'false').trim() ===
          'true',
    };
  }

  async status(actor: ConnectActor): Promise<ConnectProviderTermsReadModel> {
    const history = await this.repository.transaction((tx) =>
      this.repository.termsHistory(tx, actor.organizationId),
    );
    const current = this.current();
    const accepted = current.version
      ? history.find((row) => row.version === current.version)
      : undefined;
    return {
      currentVersion: current.version,
      published: current.version !== null,
      required: current.required,
      accepted: Boolean(accepted),
      acceptedAt: accepted?.acceptedAt.toISOString() ?? null,
      history: history.map((row) => ({
        version: row.version,
        acceptedAt: row.acceptedAt.toISOString(),
        acceptedByUserId: row.userId,
      })),
    };
  }

  async accept(
    actor: ConnectActor,
    version: string,
    idempotencyKey: string | undefined,
  ): Promise<ConnectProviderTermsReadModel> {
    const key = idempotencyKey?.trim() ?? '';
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key))
      throw new ValidationException(
        'Envie o cabeçalho Idempotency-Key (8 a 100 caracteres).',
        { field: 'Idempotency-Key' },
      );
    const current = this.current();
    if (!current.version || !current.sha256)
      throw new ConflictException(
        'Os termos do prestador ainda não foram publicados.',
        'CONNECT_PROVIDER_TERMS_NOT_PUBLISHED',
      );
    if (version !== current.version)
      throw new ConflictException(
        'Esta versão dos termos não é a vigente. Atualize a página.',
        'CONNECT_PROVIDER_TERMS_VERSION_INVALID',
      );
    await this.repository.transaction((tx) =>
      this.repository.acceptTerms(tx, {
        id: generateUuidV7(),
        organizationId: actor.organizationId,
        userId: actor.userId,
        version: current.version!,
        sha256: current.sha256!,
        key,
      }),
    );
    return this.status(actor);
  }

  /** Exigência para agir comercialmente (só quando publicada e exigida). */
  async assertAccepted(organizationId: string): Promise<void> {
    const current = this.current();
    if (!current.required || !current.version) return;
    const history = await this.repository.transaction((tx) =>
      this.repository.termsHistory(tx, organizationId),
    );
    if (!history.some((row) => row.version === current.version))
      throw new ForbiddenException(
        'Aceite os termos do prestador do Orbit Connect para continuar.',
        'CONNECT_PROVIDER_TERMS_REQUIRED',
      );
  }
}
