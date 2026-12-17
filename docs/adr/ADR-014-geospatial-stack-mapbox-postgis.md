# ADR-014 — Mapa Mapbox no Flutter, dados geográficos próprios em PostGIS

- Status: accepted (CN-00.A)
- Data: 2026-12-17

## Contexto

O Connect precisa de mapa público, localização de empresas, áreas de
atendimento, proximidade e distribuição regional. O Orbit não tem SDK
cartográfico nem PostGIS (produção usa CloudNativePG `17.12 standard`; local e
staging usam `postgres:17.11-alpine`; o backup usa `postgres:17.12-trixie`).

## Decisão

- Mapa: Mapbox Maps SDK for Flutter, com estilos *Orbit Light* e *Orbit Dark*
  no Mapbox Studio. Sem mapa no web.
- Busca de endereço: Mapbox Geocoding API em modo **temporário**, opcional,
  por proxy da API Orbit; resultados só movem a câmera e nunca são
  armazenados, cacheados ou registrados em log.
- Dados: localização empresarial definida no mapa ou por GPS autorizado;
  endereços digitados pelos usuários; somente coordenadas confirmadas pelo
  usuário são persistidas, em PostGIS (`geography`, SRID 4326, índices GiST),
  no schema dedicado `postgis`.
- Descoberta, proximidade, cobertura, elegibilidade e matching executam no
  backend Orbit sobre esses dados. Redis faz cache das consultas próprias.
  GeoJSON é o formato de troca.
- Não utilizar MapLibre, Geoapify, Mapbox GL JS, tiles próprios,
  geocodificação permanente, Search Box, Directions, Matrix nem POIs externos.
- PostGIS é instalado na mesma major do PostgreSQL (17), com a mesma minor do
  PostGIS em produção, staging, local e imagem de backup.

## Consequências

- o custo variável fica restrito a MAU do SDK mobile e, opcionalmente, à
  geocodificação temporária;
- a ordem de implantação importa: imagem de backup e restore com PostGIS antes
  de `CREATE EXTENSION`; depois da extensão criada, a imagem do banco não volta
  para uma variante sem PostGIS;
- `spatial_ref_sys` fica fora de `public`, preservando o invariante de RLS
  forçada nas tabelas da aplicação;
- tokens separados por plataforma e ambiente, escopos mínimos, atribuição
  visível e opção de desativar telemetria são obrigatórios.

Detalhes: `docs/architecture/connect/10-geospatial-stack-operations-and-costs.md`.
