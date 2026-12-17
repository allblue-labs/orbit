import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import type { UUID } from '../../contracts';
import { isJwtValidationError } from '../../errors';
import { UnauthorizedException } from '../../exceptions';
import { PartyRepository } from './party.repository';
import { PartyTokenService } from './party-token.service';
import type { PartyActor } from './party.types';

export interface PartyRequest extends Request {
  partyActor?: PartyActor;
  actorType?: 'PARTY';
  partyId?: UUID;
}

/**
 * Autentica um Party.
 *
 * Aceita apenas o JWT do Party (chave, emissor e audiência próprios) e confere
 * no banco que a sessão segue viva e pertence ao mesmo Party do token. Não
 * preenche `user`, `organizationId` nem permissões: nenhuma rota profissional
 * reconhece este ator, e o contexto de RLS leva só `app.party_id`.
 */
@Injectable()
export class PartyGuard implements CanActivate {
  constructor(
    private readonly tokens: PartyTokenService,
    private readonly repository: PartyRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<PartyRequest>();
    const header = request.header('authorization');
    if (!header?.startsWith('Bearer ')) throw this.unauthorized();
    try {
      const claims = await this.tokens.verifyAccess(header.slice(7));
      if (claims.type !== 'party_access' || claims.actorType !== 'PARTY')
        throw this.unauthorized();
      const session = await this.repository.resolveSession(
        claims.sid,
        claims.sub,
      );
      if (!session) throw this.unauthorized();
      const actor: PartyActor = {
        actorType: 'PARTY',
        partyId: session.partyId as UUID,
        sessionId: session.sessionId as UUID,
        kind: session.partyKind,
        assurance: session.assurance,
      };
      request.partyActor = actor;
      request.actorType = 'PARTY';
      request.partyId = actor.partyId;
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      if (isJwtValidationError(error)) throw this.unauthorized();
      throw error;
    }
  }

  private unauthorized(): UnauthorizedException {
    return new UnauthorizedException(
      'Sua sessão expirou. Continue explorando normalmente.',
      'PARTY_SESSION_INVALID',
    );
  }
}
