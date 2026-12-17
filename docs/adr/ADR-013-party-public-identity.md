# ADR-013 — Party é a identidade pública do Orbit Connect

- Status: accepted (CN-00.A), **revisada no CN-01**
- Data: 2026-12-17

## Contexto

O Orbit Connect atende pessoas que não pertencem a uma organização: quem
procura serviços no mapa, guarda escolhas e, nas próximas etapas, pede
orçamentos. O `User` interno carrega tenant, papéis e RBAC; a identidade do
Portal do Cliente é vinculada a uma organização e a um cliente (ADR-005).
Nenhuma das duas representa alguém que se relaciona com várias empresas antes
de ser cliente de qualquer uma.

A versão do CN-00.A previa o Party como identidade compartilhada com o
Toolkit. A decisão de produto do CN-01 é outra: o Connect é a **única**
funcionalidade pública. O Toolkit é exclusivo de profissionais autorizados de
empresas com teste de 15 dias válido ou assinatura que conceda o recurso
(inclusive Essencial) e usa a autenticação, o contexto organizacional, o RBAC
e os entitlements existentes.

## Decisão

- **Party** é a identidade pública do Orbit Connect, com módulo próprio
  (`backend/src/modules/party/`), tabelas `party_*`, `actorType = PARTY`,
  chave RLS `app.party_id` e JWT com chave, emissor e audiência próprios.
- Navegação pública não exige sessão. A sessão de visitante nasce só para
  persistir uma escolha ou uma interação; credencial opaca, rotativa e
  revogável, com detecção de reuso.
- Visitante vira conta por código de e-mail, em transação idempotente:
  anexa o e-mail ao próprio Party ou o funde na conta existente.
- Exclusão a pedido do titular e trilha de auditoria pseudônima.
- Atestação (Play Integrity, App Attest) preparada e verificável, com modo
  `observe` por padrão; nada simula atestação válida.
- O Toolkit **não** usa Party. Não há registro de participantes nem
  abstrações para consumidores hipotéticos; um segundo consumidor exigiria
  nova ADR e versão major do contrato.

Contrato: `docs/architecture/connect/09-shared-party-identity-contract.md`
(`party-identity 2.0.0`).

## Consequências

- autenticação profissional, RBAC, RLS de tenant e vínculos empresariais não
  mudam; com `PARTY_IDENTITY_ENABLED` desligado nenhuma rota Party existe;
- tokens interno, de portal e de Party não são intercambiáveis;
- nenhum ator profissional enxerga linhas do Party (nenhuma política para
  `INTERNAL_USER`, nem para administrador da plataforma);
- tabelas futuras do Connect com dados do Party entram na função de exclusão
  na mesma migration que as cria;
- nesta fase Party é exclusivamente mobile; não há sessão nem cookie de Party
  no web.
