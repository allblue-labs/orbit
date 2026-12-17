# ADR-014 — Mapa Mapbox no Flutter, dados geográficos próprios em PostGIS

- Status: accepted (CN-00.A), **revisada no CN-01**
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
- A migração do CN-01 cria a extensão **somente se** a imagem a oferecer; a
  troca de imagem de banco, restore e backup é decisão conjunta com o Codex
  (PostGIS + pgvector + pg_trgm), com versões idênticas e fixadas por digest.
- Telemetria e cobrança seguem o comportamento padrão do SDK; o Orbit não as
  altera nem contorna. Logo e atribuição permanecem visíveis.

## Consequências

- o custo variável fica restrito a MAU do SDK mobile (gratuito até 25 mil);
- a ordem de implantação importa: imagem de restore e de backup com PostGIS
  antes de criar a extensão em produção; depois de criada, o banco não volta
  para uma imagem sem PostGIS;
- `spatial_ref_sys` fica fora de `public`, preservando o invariante de RLS
  forçada nas tabelas da aplicação;
- tokens públicos (`pk.*`) por ambiente e plataforma, com escopos mínimos e
  restrição por bundle/pacote; nenhum token secreto no aplicativo.

Detalhes: `docs/architecture/connect/10-geospatial-stack-operations-and-costs.md`.
