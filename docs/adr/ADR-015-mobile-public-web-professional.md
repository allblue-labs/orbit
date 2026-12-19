# ADR-015 — Jornada pública no mobile, gestão profissional no web

- Status: accepted (CN-00.A)
- Data: 2026-12-17

## Contexto

O rascunho do CN-00 previa descoberta pública e jornadas de consumidor também
no web, com mapa interativo e BFF de convidado. Isso exigiria SDK cartográfico
web, cookies de convidado, CSP para tiles e uma segunda superfície pública a
proteger, para um público que usará sobretudo o celular.

## Decisão

**Orbit Mobile** concentra a experiência pública: mapa, descoberta, pesquisa,
localização, perfis públicos, solicitações, comparação de orçamentos,
comunicação, contratação, sessões de convidado e acesso profissional, além do
Toolkit e das operações existentes. O Public App Shell pertence ao Connect.

**Orbit Web** é exclusivamente o portal profissional: gestão de perfis
empresariais, catálogos, oportunidades, orçamentos e comunicação comercial,
com a autenticação, as rotas e as permissões existentes. Não há descoberta
pública, jornada de consumidor, mapa interativo nem SDK cartográfico no web.

A localização da empresa e as áreas de atendimento são configuradas
visualmente no aplicativo mobile, por membros com
`connect.profile.location.manage`; os endpoints dessas escritas aceitam apenas
a superfície `MOBILE`. O web exibe localização e cobertura como texto.

## Consequências

- nenhuma rota pública nova no web, nenhuma mudança de CSP para mapas;
- Party não tem sessão web nesta fase;
- o perfil empresarial só é publicado depois que a localização foi definida
  pelo app;
- links de compartilhamento de perfil ficam para decisão posterior, porque
  exigiriam uma página pública no web.
