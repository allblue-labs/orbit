# ADR-014 — Mapa Mapbox no Flutter, dados geográficos próprios em PostGIS

- Status: accepted (CN-00.A), **revisada no CN-01 e no CN-01.A**
- Data: 2026-12-17

## Contexto

O Connect precisa de mapa público, localização de empresas, áreas de
atendimento, proximidade e distribuição regional. Produção usa CloudNativePG
`17.12 standard` (traz pgvector 0.8.7 e pg_trgm, **sem** PostGIS); local e
staging usam `postgres:17.11-alpine`; o backup/restore usa
`postgres:17.12-trixie`, também sem PostGIS.

## Decisão

- Mapa: SDK oficial Mapbox Maps for Flutter (iOS e Android), inicializado sob
  demanda na aba Explorar, com estilos *Orbit Light* e *Orbit Dark*. A Mapbox
  serve **apenas** para visualização e interação com o mapa. Sem mapa no web.
- **Não utilizar**: Geocoding API (temporária ou permanente), Search Box,
  Directions, Matrix, POIs externos para descoberta de empresas, Mapbox GL JS,
  MapLibre, Geoapify, tiles próprios.
- Coordenadas persistidas vêm só de GPS autorizado ou de posicionamento
  explícito e independente feito pelo usuário no mapa. Navegação manual usa
  uma lista própria de cidades (sem geocodificação) e não grava coordenadas.
- Busca comercial usa exclusivamente a base do Orbit.
- Dados: PostGIS (`geography`, SRID 4326, GiST) no schema dedicado `postgis`,
  com chamadas qualificadas; `search_path` do runtime não muda.
- **CN-01.A:** uma única imagem `orbit-postgres` (PostgreSQL 17.12 +
  PostGIS 3.6.4 + pgvector 0.8.7 + pg_trgm 1.6, construída sobre a imagem
  CNPG de produção e fixada por digest) para banco, restore, backup, staging,
  local e CI, compartilhada com o Toolkit. pgvector e pg_trgm ficam no schema
  `extensions`. A migração `20261217122000` **falha** em imagem sem as
  extensões — a infraestrutura geográfica nunca é registrada como pronta sem
  PostGIS. Contrato: `docs/architecture/connect/12-postgresql-shared-image-contract.md`.
- Telemetria e cobrança seguem o comportamento padrão do SDK; o Orbit não as
  altera nem contorna. Logo e atribuição permanecem visíveis.

## Consequências

- o custo variável fica restrito a MAU do SDK mobile (gratuito até 25 mil;
  depois US$ 4,00 / 3,20 / 2,40 por mil MAU nas faixas oficiais);
- a ordem de implantação importa: imagem publicada, backup/restore com as
  extensões e troca de imagem (staging, depois produção em janela) **antes**
  de implantar a migração `20261217122000`; depois dela, o banco não volta
  para uma imagem sem as extensões;
- `spatial_ref_sys` fica fora de `public`, preservando o invariante de RLS
  forçada nas tabelas da aplicação;
- tokens públicos (`pk.*`) por ambiente e plataforma, com escopos mínimos e
  restrição por bundle/pacote; nenhum token secreto no aplicativo.

Detalhes: `docs/architecture/connect/10-geospatial-stack-operations-and-costs.md`.
