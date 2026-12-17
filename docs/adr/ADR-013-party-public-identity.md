# ADR-013 — Party é a identidade pública compartilhada do Orbit

- Status: accepted (CN-00.A)
- Data: 2026-12-17

## Contexto

O Orbit Connect e o Toolkit precisam atender pessoas que não pertencem a uma
organização: visitantes que salvam empresas, pedem orçamentos, conversam e,
no Toolkit, usam conteúdo técnico. O `User` interno carrega tenant, papéis e
RBAC; a identidade do Portal do Cliente é vinculada a uma organização e a um
cliente (ADR-005). Nenhuma das duas representa alguém que se relaciona com
várias empresas antes de ser cliente de qualquer uma.

Criar uma identidade por produto duplicaria sessões, recuperação, migração de
convidado para conta, filas e notificações, e a mesma pessoa teria duas
contas públicas no mesmo aplicativo.

## Decisão

Criar **Party**, identidade pública única do Orbit, com módulo próprio
(`backend/src/modules/party/`), tabelas `party_*`, `actorType = PARTY`,
chaves RLS `app.party_id` e `app.party_assurance`, tokens com audiência
`orbit-party` e chave derivada própria.

Um Party nasce como convidado (`GUEST`) com credencial opaca e durável e passa
a `ACCOUNT` sem mudar de ID. A autenticação de conta só é exigida para
confirmar uma contratação e para avaliar. Consultas públicas não exigem
sessão.

O CN-01 implementa a identidade. Connect e Toolkit a consomem pelo contrato
`party-identity 1.0.0` (`docs/architecture/connect/09-shared-party-identity-contract.md`).
Cada produto mantém as próprias tabelas, consentimentos e regras, e registra
um participante de fusão e exclusão.

## Consequências

- autenticação profissional, RBAC, RLS e vínculos empresariais não mudam;
- tokens interno, de portal e de Party não são intercambiáveis;
- filas, idempotência, notificações e instalações sem organização existem uma
  vez só, no módulo Party;
- fusão e exclusão LGPD acontecem numa única transação que chama os
  participantes de cada produto;
- nesta fase Party é exclusivamente mobile; não há sessão nem cookie de Party
  no web.
