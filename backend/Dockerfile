FROM node:22.23.5-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS dependencies

WORKDIR /app
ENV NODE_ENV=development

RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
# npm 10 ignores some version-scoped overrides when it validates the lockfile.
RUN npm install --global npm@11.18.0 && npm ci

FROM dependencies AS builder
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
# A tipografia dos documentos. `registerFonts` a procura em
# `process.cwd()/assets/fonts`, e o `tsc` não copia arquivo que não é código.
COPY assets ./assets

RUN npx prisma generate
# Type checking the generated Prisma client needs more than Node's default heap in CI.
RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build

FROM builder AS migrator

ARG ORBIT_COMMIT_SHA=unknown
ARG ORBIT_BUILD_TIME=unknown
LABEL org.opencontainers.image.revision=$ORBIT_COMMIT_SHA \
  org.opencontainers.image.created=$ORBIT_BUILD_TIME \
  org.opencontainers.image.source="https://github.com/allbluelabs/orbit"
ENV ORBIT_COMMIT_SHA=$ORBIT_COMMIT_SHA
ENV ORBIT_BUILD_TIME=$ORBIT_BUILD_TIME

# Migrar, provisionar e reconciliar os catálogos obrigatórios são o mesmo passo,
# nesta ordem.
#
# O provisionamento roda **depois** para que uma tabela criada pela migration
# recém-aplicada já receba os GRANTs do papel de runtime — sem passo manual
# depois do `docker compose up`. É idempotente: rodar de novo reconcilia.
#
# A migration popula o catálogo comercial. O script de planos só vincula os
# Price IDs do Stripe disponíveis na primeira inicialização.
#
# O catálogo oficial de artefatos entra pelo seed: os sete
# modelos do Orbit — Ordem de Serviço, PMOC, RVT, Laudo Técnico, Qualidade do
# Ar, Recibo e Orçamento — são o que a operação usa para emitir documento. Sem
# eles a tela de Modelos abre vazia numa instalação nova, e o passo que os
# criava era manual (`npm run seed:artifact-templates`), o que significa que em
# algum ambiente ele não foi dado.
#
# É aqui e não na subida da API por um motivo de segurança: escrever template
# global exige `app_is_platform_admin()` na política de RLS, e o runtime conecta
# com o papel restrito `orbit_app`, sem BYPASSRLS — por decisão da PR-26.6, que
# `DATABASE_ENFORCE_RESTRICTED_ROLE` transforma em erro de inicialização. A
# credencial administrativa existe neste passo, e só nele.
#
# Os papéis de sistema de cada organização são acompanhados ao catálogo pelo
# mesmo motivo: eles são copiados quando a organização nasce, e sem este passo
# uma permissão nova valia só para quem se cadastrasse depois. Foi o que deixou
# o técnico de campo das organizações antigas sem `pmoc.execute`. Só acrescenta.
# Imagens de execução não carregam gerenciadores de pacote: o npm/yarn
# embutidos na base trazem dependências próprias (pacote, sigstore…) que
# o scan de produção acusa e que nada aqui usa em tempo de execução.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
USER node
CMD ["sh", "-c", "DATABASE_ROLE_BOOTSTRAP_ONLY=true node dist/src/scripts/provision-database-roles.js && ./node_modules/.bin/prisma migrate deploy && node dist/src/scripts/provision-database-roles.js && node dist/src/scripts/seed-plan-catalog.js && node dist/src/scripts/seed-artifact-templates.js && node dist/src/scripts/reconcile-team-roles.js"]

FROM builder AS production-dependencies

RUN npm prune --omit=dev

FROM node:22.23.5-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS runner

ARG ORBIT_COMMIT_SHA=unknown
ARG ORBIT_BUILD_TIME=unknown
LABEL org.opencontainers.image.revision=$ORBIT_COMMIT_SHA \
  org.opencontainers.image.created=$ORBIT_BUILD_TIME \
  org.opencontainers.image.source="https://github.com/allbluelabs/orbit"

ENV NODE_ENV=production
ENV PORT=5001
ENV ORBIT_COMMIT_SHA=$ORBIT_COMMIT_SHA
ENV ORBIT_BUILD_TIME=$ORBIT_BUILD_TIME
WORKDIR /app

RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 orbit \
  && useradd --system --uid 1001 --gid orbit orbit \
  && install -d -m 0700 -o orbit -g orbit /app/staging-media

# Imagens de execução não carregam gerenciadores de pacote: o npm/yarn
# embutidos na base trazem dependências próprias (pacote, sigstore…) que
# o scan de produção acusa e que nada aqui usa em tempo de execução.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/dist ./dist
COPY --from=production-dependencies /app/package.json ./package.json
# Sem as fontes na imagem, `registerFonts` cai no apelido de Helvetica e **todo**
# documento premium sai com a tipografia errada — quando não estourava `ENOENT`,
# antes de o apelido existir. São ~430 KB de TTF, e o desenho depende deles.
COPY --from=production-dependencies /app/assets ./assets

USER orbit
EXPOSE 5001

CMD ["node", "dist/src/main.js"]

FROM node:22.23.5-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS backup-build
WORKDIR /app
COPY ops/backup-node/package*.json ./
RUN npm ci --ignore-scripts
COPY src/scripts/backup/orbit-backup.ts ./
RUN ./node_modules/.bin/tsc --target ES2022 --module commonjs --skipLibCheck --strict \
      --outDir /compiled orbit-backup.ts \
  && npm prune --omit=dev --ignore-scripts --offline

FROM golang:1.27.4-alpine AS backup-crypto
WORKDIR /src
COPY ops/backup-crypto/go.mod ops/backup-crypto/go.sum ./
RUN go mod download
COPY ops/backup-crypto/main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /orbit-backup-crypto .

# --- Imagem PostgreSQL compartilhada do Orbit (CN-01.A) ----------------------
# Contrato: docs/architecture/connect/12-postgresql-shared-image-contract.md.
# Base = a mesma imagem CloudNativePG de produção (PostgreSQL 17.12, trixie,
# uid 26, pgvector 0.8.7, contrib com pg_trgm e pgcrypto). Acrescenta só o
# PostGIS 3.6.4 e o entrypoint oficial (Compose, e2e e restauração).
# Reprodutível: dependências Debian do mesmo snapshot da base; PostGIS do
# arquivo permanente do PGDG, em versão exata; nada vem de repositório "vivo".
# Build: deploy/postgres/build-image.sh (SOURCE_DATE_EPOCH fixo).
FROM postgres:17.12-trixie@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9 AS postgres-official

FROM ghcr.io/cloudnative-pg/postgresql:17.12-202611300810-standard-trixie@sha256:1c5cf41945f978ab5d0147b48f73f5b39baa06c6c7e369726a25645c69db834f AS orbit-postgres
ARG DEBIAN_SNAPSHOT=20261123T000000Z
ARG POSTGIS_VERSION=3.6.4+dfsg-2.pgdg13+1
ARG PGVECTOR_VERSION=0.8.7-2.pgdg13+1
ARG NSS_WRAPPER_VERSION=1.1.16-1
USER root
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
RUN set -eux; \
  mkdir /tmp/apt-sources; mv /etc/apt/sources.list.d/* /tmp/apt-sources/; \
  printf '%s\n' \
    'Types: deb' \
    "URIs: http://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT}" \
    'Suites: trixie trixie-updates' 'Components: main' \
    'Signed-By: /usr/share/keyrings/debian-archive-keyring.pgp' 'Check-Valid-Until: no' '' \
    'Types: deb' \
    "URIs: http://snapshot.debian.org/archive/debian-security/${DEBIAN_SNAPSHOT}" \
    'Suites: trixie-security' 'Components: main' \
    'Signed-By: /usr/share/keyrings/debian-archive-keyring.pgp' 'Check-Valid-Until: no' '' \
    'Types: deb' \
    'URIs: https://apt-archive.postgresql.org/pub/repos/apt' \
    'Suites: trixie-pgdg-archive' 'Components: main' \
    'Signed-By: /usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg' \
    > /etc/apt/sources.list.d/orbit-pinned.sources; \
  printf '%s\n' \
    'Package: *' 'Pin: origin apt-archive.postgresql.org' 'Pin-Priority: -1' '' \
    'Package: postgresql-17-postgis-3 postgresql-17-postgis-3-scripts' \
    "Pin: version ${POSTGIS_VERSION}" 'Pin-Priority: 1001' \
    > /etc/apt/preferences.d/orbit-pinned; \
  apt-get -o Acquire::Retries=5 update; \
  apt-get install -y --no-install-recommends \
    "postgresql-17-postgis-3=${POSTGIS_VERSION}" \
    "postgresql-17-postgis-3-scripts=${POSTGIS_VERSION}" \
    "libnss-wrapper=${NSS_WRAPPER_VERSION}"; \
  test "$(dpkg-query -W -f='${Version}' postgresql-17)" = '17.12-1.pgdg13+1'; \
  test "$(dpkg-query -W -f='${Version}' postgresql-17-pgvector)" = "${PGVECTOR_VERSION}"; \
  test -f /usr/share/postgresql/17/extension/pg_trgm.control; \
  apt-mark hold postgresql-17 postgresql-client-17 postgresql-17-pgvector \
    postgresql-17-postgis-3 postgresql-17-postgis-3-scripts >/dev/null; \
  rm /etc/apt/sources.list.d/orbit-pinned.sources /etc/apt/preferences.d/orbit-pinned; \
  mv /tmp/apt-sources/* /etc/apt/sources.list.d/; rmdir /tmp/apt-sources; \
  rm -rf /var/lib/apt/lists/* /var/cache/apt/*.bin /var/log/apt /var/log/dpkg.log \
    /var/log/alternatives.log /var/cache/ldconfig/aux-cache /var/cache/debconf/*-old \
    /var/lib/dpkg/*-old; \
  # 1777 como na imagem oficial: volumes e tmpfs novos herdam este modo e o
  # entrypoint cria/fecha o PGDATA (0700) com o usuário que estiver rodando.
  install -d -o postgres -g postgres -m 1777 /var/lib/postgresql/data; \
  install -d -o postgres -g postgres -m 0755 /docker-entrypoint-initdb.d; \
  # Socket local gravável por qualquer uid, como na imagem oficial (a
  # restauração roda como 1001). O CNPG usa o próprio diretório de socket.
  chmod 3777 /var/run/postgresql; \
  # Igual à imagem oficial: initdb local escuta em todas as interfaces do
  # contêiner. No CNPG o operador escreve a própria configuração.
  sed -ri "s!^#?(listen_addresses)\\s*=\\s*\\S+.*!\\1 = '*'!" /usr/share/postgresql/17/postgresql.conf.sample; \
  grep -F "listen_addresses = '*'" /usr/share/postgresql/17/postgresql.conf.sample
COPY --from=postgres-official /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Só o caminho do entrypoint lê estas variáveis; no CNPG o operador define
# o próprio comando e o próprio PGDATA. LANG alinha o initdb local e o da
# restauração com o C.UTF-8 de produção.
ENV LANG=C.UTF-8 \
    PGDATA=/var/lib/postgresql/data
LABEL org.opencontainers.image.title="orbit-postgres" \
      org.opencontainers.image.description="PostgreSQL 17.12 + PostGIS 3.6.4 + pgvector 0.8.7 + pg_trgm (Orbit)" \
      org.opencontainers.image.version="17.12-postgis3.6.4-pgvector0.8.7-r1"
USER 26
STOPSIGNAL SIGINT
EXPOSE 5432
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["postgres"]

# Backup e verificação de restauração usam exatamente o mesmo servidor e as
# mesmas extensões do banco.
FROM orbit-postgres AS pg-tools

FROM pg-tools AS backup
USER root
ARG ORBIT_COMMIT_SHA=unknown
ARG ORBIT_BUILD_TIME=unknown
LABEL org.opencontainers.image.revision=$ORBIT_COMMIT_SHA \
      org.opencontainers.image.created=$ORBIT_BUILD_TIME
ENV NODE_ENV=production
ENV ORBIT_COMMIT_SHA=$ORBIT_COMMIT_SHA
WORKDIR /app
# O gosu da imagem oficial só serve ao entrypoint do Postgres, que este
# contêiner não usa (roda como 1001 com o próprio entrypoint); compilado com
# um Go antigo, ele só traria vulnerabilidades.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
  && rm -f /usr/local/bin/gosu \
  && mkdir -p /scratch && chown 1001:1001 /scratch
COPY --from=backup-build /usr/local/bin/node /usr/local/bin/
COPY --from=backup-build /app/node_modules ./node_modules
COPY --from=backup-build /compiled/orbit-backup.js ./orbit-backup.js
COPY --from=backup-crypto /orbit-backup-crypto /usr/local/bin/
RUN node --version && pg_dump --version && pg_restore --version && psql --version
USER 1001:1001
ENTRYPOINT ["node", "orbit-backup.js"]
CMD ["backup"]

FROM runner AS final
