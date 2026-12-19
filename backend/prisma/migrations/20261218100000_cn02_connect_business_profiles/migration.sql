-- CN-02 — Presença comercial no Orbit Connect.
--
-- Três zonas, nunca misturadas:
--   * interno/rascunho: connect_business_profiles e filhos, por organização e
--     unidade (RLS de tenant), editáveis por quem tem connect.profile.*;
--   * projeção pública: connect_profile_publications + connect_publication_points,
--     snapshot com lista positiva de campos, gravado só na publicação;
--   * leitura pública: apenas pelas funções app_connect_public_*, que conferem
--     ao vivo estado do perfil, elegibilidade e situação da organização.
--
-- Geometria em postgis.geography SRID 4326 (metros nas medidas), sempre
-- qualificada: o search_path do runtime não muda (contrato 12).

-- ---------------------------------------------------------------------------
-- Papel dono das funções públicas (padrão orbit_*_definer: sem login, sem
-- BYPASSRLS; enxerga só o que as políticas TO orbit_connect_definer liberam).
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'orbit_connect_definer') THEN
    CREATE ROLE orbit_connect_definer NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO orbit_connect_definer;
GRANT USAGE ON SCHEMA postgis TO orbit_connect_definer;
GRANT SELECT ON postgis.spatial_ref_sys TO orbit_connect_definer;

-- ---------------------------------------------------------------------------
-- Regiões de referência do Orbit (municípios). Dado próprio, sem
-- geocodificação: o centro das capitais já usado pelo app e uma área
-- APROXIMADA (círculo da mancha urbana). Substituível por limites oficiais
-- do IBGE carregados como dado, sem mudar o contrato.
-- ---------------------------------------------------------------------------
CREATE TABLE connect_regions (
  code varchar(60) PRIMARY KEY,
  kind varchar(20) NOT NULL DEFAULT 'MUNICIPALITY',
  name varchar(120) NOT NULL,
  state_code char(2) NOT NULL,
  centroid postgis.geography(Point, 4326) NOT NULL,
  area postgis.geography(MultiPolygon, 4326) NOT NULL,
  geometry_precision varchar(20) NOT NULL DEFAULT 'APPROXIMATE',
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT connect_regions_kind_check CHECK (kind IN ('MUNICIPALITY')),
  CONSTRAINT connect_regions_precision_check CHECK (geometry_precision IN ('APPROXIMATE', 'OFFICIAL')),
  CONSTRAINT connect_regions_code_check CHECK (code ~ '^[a-z0-9-]{3,60}$')
);
CREATE INDEX connect_regions_area_gix ON connect_regions USING gist (area);

INSERT INTO connect_regions (code, name, state_code, centroid, area)
SELECT r.code, r.name, r.uf,
       postgis.ST_SetSRID(postgis.ST_MakePoint(r.lng, r.lat), 4326)::postgis.geography,
       postgis.ST_Multi(postgis.ST_Buffer(
         postgis.ST_SetSRID(postgis.ST_MakePoint(r.lng, r.lat), 4326)::postgis.geography,
         r.radius_km * 1000.0, 'quad_segs=16')::postgis.geometry)::postgis.geography
FROM (VALUES
  ('aracaju-se', 'Aracaju', 'SE', -10.9472, -37.0731, 12),
  ('belem-pa', 'Belém', 'PA', -1.4558, -48.4902, 14),
  ('belo-horizonte-mg', 'Belo Horizonte', 'MG', -19.9167, -43.9345, 15),
  ('boa-vista-rr', 'Boa Vista', 'RR', 2.8235, -60.6758, 10),
  ('brasilia-df', 'Brasília', 'DF', -15.7939, -47.8828, 25),
  ('campo-grande-ms', 'Campo Grande', 'MS', -20.4697, -54.6201, 15),
  ('cuiaba-mt', 'Cuiabá', 'MT', -15.6014, -56.0979, 12),
  ('curitiba-pr', 'Curitiba', 'PR', -25.4284, -49.2733, 14),
  ('florianopolis-sc', 'Florianópolis', 'SC', -27.5954, -48.548, 18),
  ('fortaleza-ce', 'Fortaleza', 'CE', -3.7319, -38.5267, 15),
  ('goiania-go', 'Goiânia', 'GO', -16.6869, -49.2648, 15),
  ('joao-pessoa-pb', 'João Pessoa', 'PB', -7.1195, -34.845, 11),
  ('macapa-ap', 'Macapá', 'AP', 0.0349, -51.0694, 10),
  ('maceio-al', 'Maceió', 'AL', -9.6658, -35.7353, 13),
  ('manaus-am', 'Manaus', 'AM', -3.119, -60.0217, 18),
  ('natal-rn', 'Natal', 'RN', -5.7945, -35.211, 11),
  ('palmas-to', 'Palmas', 'TO', -10.184, -48.3336, 12),
  ('porto-alegre-rs', 'Porto Alegre', 'RS', -30.0346, -51.2177, 14),
  ('porto-velho-ro', 'Porto Velho', 'RO', -8.7612, -63.9004, 12),
  ('recife-pe', 'Recife', 'PE', -8.0476, -34.877, 10),
  ('rio-branco-ac', 'Rio Branco', 'AC', -9.9747, -67.8243, 10),
  ('rio-de-janeiro-rj', 'Rio de Janeiro', 'RJ', -22.9068, -43.1729, 25),
  ('salvador-ba', 'Salvador', 'BA', -12.9777, -38.5016, 16),
  ('sao-luis-ma', 'São Luís', 'MA', -2.5307, -44.3068, 14),
  ('sao-paulo-sp', 'São Paulo', 'SP', -23.5505, -46.6333, 25),
  ('teresina-pi', 'Teresina', 'PI', -5.092, -42.8038, 13),
  ('vitoria-es', 'Vitória', 'ES', -20.3155, -40.3128, 8)
) AS r(code, name, uf, lat, lng, radius_km);

-- ---------------------------------------------------------------------------
-- Perfil comercial (rascunho interno), um por unidade de negócio.
-- ---------------------------------------------------------------------------
CREATE TABLE connect_business_profiles (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  business_unit_id uuid NOT NULL,
  slug varchar(80) NOT NULL,
  slug_locked boolean NOT NULL DEFAULT false,
  status varchar(20) NOT NULL DEFAULT 'DRAFT',
  display_name varchar(120) NOT NULL,
  headline varchar(160),
  description varchar(2000),
  logo_ref text,
  brand_color varchar(7),
  segments varchar(40)[] NOT NULL DEFAULT '{}',
  specialties varchar(40)[] NOT NULL DEFAULT '{}',
  service_mode varchar(20) NOT NULL DEFAULT 'ON_SITE',
  accepting_requests boolean NOT NULL DEFAULT false,
  business_hours jsonb NOT NULL DEFAULT '{"weekly":[],"emergency24h":false}'::jsonb,
  taxonomy_version varchar(20) NOT NULL,
  version integer NOT NULL DEFAULT 1,
  eligible_until timestamptz(3),
  eligibility_checked_at timestamptz(3),
  eligibility_reason varchar(40),
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at timestamptz(3),
  paused_at timestamptz(3),
  unpublished_at timestamptz(3),
  CONSTRAINT connect_business_profiles_unit_key UNIQUE (business_unit_id),
  CONSTRAINT connect_business_profiles_slug_key UNIQUE (slug),
  CONSTRAINT connect_business_profiles_scope_key UNIQUE (id, organization_id, business_unit_id),
  CONSTRAINT connect_business_profiles_unit_fk FOREIGN KEY (business_unit_id, organization_id)
    REFERENCES business_units(id, organization_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT connect_business_profiles_status_check CHECK (status IN ('DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED')),
  CONSTRAINT connect_business_profiles_mode_check CHECK (service_mode IN ('ON_SITE', 'STOREFRONT', 'BOTH')),
  CONSTRAINT connect_business_profiles_slug_check CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])$'),
  CONSTRAINT connect_business_profiles_color_check CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-F]{6}$'),
  CONSTRAINT connect_business_profiles_version_check CHECK (version >= 1),
  CONSTRAINT connect_business_profiles_hours_check CHECK (jsonb_typeof(business_hours) = 'object')
);
CREATE INDEX connect_business_profiles_org_idx ON connect_business_profiles (organization_id, status);
CREATE INDEX connect_business_profiles_eligibility_idx ON connect_business_profiles (eligible_until)
  WHERE status IN ('PUBLISHED', 'PAUSED');

-- Serviços do catálogo HVAC-R (código canônico da taxonomia, nunca texto livre).
CREATE TABLE connect_profile_services (
  id uuid PRIMARY KEY,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  service_code varchar(60) NOT NULL,
  equipment_types varchar(40)[] NOT NULL DEFAULT '{}',
  description varchar(600),
  conditions varchar(600),
  commercial_mode varchar(20) NOT NULL DEFAULT 'ON_QUOTE',
  price_from_cents integer,
  position smallint NOT NULL DEFAULT 0,
  CONSTRAINT connect_profile_services_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_profile_services_code_key UNIQUE (profile_id, service_code),
  CONSTRAINT connect_profile_services_code_check CHECK (service_code ~ '^[A-Z][A-Z0-9_]{2,59}$'),
  CONSTRAINT connect_profile_services_mode_check CHECK (commercial_mode IN ('ON_QUOTE', 'VISIT_FEE', 'STARTING_AT', 'CONTRACT')),
  CONSTRAINT connect_profile_services_price_check CHECK (
    (commercial_mode IN ('VISIT_FEE', 'STARTING_AT') AND price_from_cents BETWEEN 0 AND 100000000)
    OR (commercial_mode IN ('ON_QUOTE', 'CONTRACT') AND price_from_cents IS NULL))
);
CREATE INDEX connect_profile_services_code_idx ON connect_profile_services (service_code);

-- Certificações DECLARADAS pela empresa. A verificação é do Orbit, nunca da
-- empresa: o gatilho abaixo devolve qualquer escrita do tenant a DECLARED.
CREATE TABLE connect_profile_certifications (
  id uuid PRIMARY KEY,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  kind varchar(40) NOT NULL,
  title varchar(160) NOT NULL,
  issuer varchar(160),
  identifier varchar(80),
  valid_until date,
  evidence_file_id uuid REFERENCES storage_files(id) ON DELETE SET NULL,
  verification_status varchar(20) NOT NULL DEFAULT 'DECLARED',
  verified_at timestamptz(3),
  position smallint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_profile_certifications_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_profile_certifications_kind_check CHECK (kind ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  CONSTRAINT connect_profile_certifications_status_check CHECK (verification_status IN ('DECLARED', 'VERIFIED', 'REJECTED'))
);

CREATE OR REPLACE FUNCTION app_connect_certification_declared() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT app_is_platform_admin() THEN
    NEW.verification_status := 'DECLARED';
    NEW.verified_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER connect_profile_certifications_declared
  BEFORE INSERT OR UPDATE ON connect_profile_certifications
  FOR EACH ROW EXECUTE FUNCTION app_connect_certification_declared();

-- Pontos comerciais. STOREFRONT = estabelecimento público (ponto e endereço
-- exatos públicos). SERVICE_BASE = base privada: nunca expõe endereço; no
-- mapa aparece aproximada (~1 km) ou não aparece.
CREATE TABLE connect_profile_locations (
  id uuid PRIMARY KEY,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  kind varchar(20) NOT NULL,
  label varchar(80) NOT NULL,
  public_display varchar(20) NOT NULL,
  point postgis.geography(Point, 4326) NOT NULL,
  source varchar(20) NOT NULL,
  accuracy_m numeric(8, 2),
  address_text varchar(240),
  set_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  position smallint NOT NULL DEFAULT 0,
  CONSTRAINT connect_profile_locations_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_profile_locations_kind_check CHECK (kind IN ('STOREFRONT', 'SERVICE_BASE')),
  CONSTRAINT connect_profile_locations_display_check CHECK (
    (kind = 'STOREFRONT' AND public_display = 'EXACT')
    OR (kind = 'SERVICE_BASE' AND public_display IN ('APPROXIMATE', 'HIDDEN'))),
  CONSTRAINT connect_profile_locations_source_check CHECK (source IN ('MAP_PIN', 'DEVICE_GPS')),
  CONSTRAINT connect_profile_locations_accuracy_check CHECK (
    source <> 'DEVICE_GPS' OR (accuracy_m IS NOT NULL AND accuracy_m > 0 AND accuracy_m <= 100)),
  CONSTRAINT connect_profile_locations_storefront_address_check CHECK (
    kind <> 'STOREFRONT' OR length(trim(coalesce(address_text, ''))) >= 5),
  -- Território brasileiro (caixa envolvente com margem marítima).
  CONSTRAINT connect_profile_locations_brazil_check CHECK (
    postgis.ST_X(point::postgis.geometry) BETWEEN -74.5 AND -28.0
    AND postgis.ST_Y(point::postgis.geometry) BETWEEN -34.5 AND 6.0)
);
CREATE INDEX connect_profile_locations_point_gix ON connect_profile_locations USING gist (point);
CREATE INDEX connect_profile_locations_profile_idx ON connect_profile_locations (profile_id, position);

-- Áreas de cobertura: raio, polígono desenhado no mapa ou região cadastrada.
-- `area` é sempre calculada no servidor (MultiPolygon geography, metros).
CREATE TABLE connect_coverage_areas (
  id uuid PRIMARY KEY,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  kind varchar(20) NOT NULL,
  label varchar(80) NOT NULL,
  center postgis.geography(Point, 4326),
  radius_m integer,
  region_code varchar(60) REFERENCES connect_regions(code) ON DELETE RESTRICT,
  area postgis.geography(MultiPolygon, 4326) NOT NULL,
  position smallint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_coverage_areas_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_coverage_areas_kind_check CHECK (kind IN ('RADIUS', 'POLYGON', 'REGION')),
  CONSTRAINT connect_coverage_areas_shape_check CHECK (
    (kind = 'RADIUS' AND center IS NOT NULL AND radius_m BETWEEN 1000 AND 150000 AND region_code IS NULL)
    OR (kind = 'POLYGON' AND center IS NULL AND radius_m IS NULL AND region_code IS NULL)
    OR (kind = 'REGION' AND center IS NULL AND radius_m IS NULL AND region_code IS NOT NULL)),
  CONSTRAINT connect_coverage_areas_valid_check CHECK (postgis.ST_IsValid(area::postgis.geometry)),
  -- 20 000 km² por área: o bastante para uma região metropolitana, não um estado.
  CONSTRAINT connect_coverage_areas_size_check CHECK (postgis.ST_Area(area) <= 20000000000)
);
CREATE INDEX connect_coverage_areas_area_gix ON connect_coverage_areas USING gist (area);
CREATE INDEX connect_coverage_areas_profile_idx ON connect_coverage_areas (profile_id, position);

-- ---------------------------------------------------------------------------
-- Projeção pública: o que foi publicado, congelado. Exatamente uma LIVE por
-- perfil. O snapshot é montado pelo mapper de lista positiva no backend.
-- ---------------------------------------------------------------------------
CREATE TABLE connect_profile_publications (
  id uuid PRIMARY KEY,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  sequence integer NOT NULL,
  profile_version integer NOT NULL,
  state varchar(20) NOT NULL DEFAULT 'LIVE',
  slug varchar(80) NOT NULL,
  snapshot jsonb NOT NULL,
  service_codes varchar(60)[] NOT NULL,
  -- Exata: só para o matching futuro (CN-06), nunca servida.
  coverage postgis.geography(MultiPolygon, 4326) NOT NULL,
  -- Pública: centros de raio deslocados para a grade de ~2 km, para que o
  -- círculo não revele o endereço de quem o centrou na própria base.
  public_coverage postgis.geography(MultiPolygon, 4326) NOT NULL,
  published_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  withdrawn_at timestamptz(3),
  CONSTRAINT connect_profile_publications_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_profile_publications_sequence_key UNIQUE (profile_id, sequence),
  CONSTRAINT connect_profile_publications_state_check CHECK (state IN ('LIVE', 'SUPERSEDED', 'WITHDRAWN')),
  CONSTRAINT connect_profile_publications_snapshot_check CHECK (jsonb_typeof(snapshot) = 'object')
);
CREATE UNIQUE INDEX connect_profile_publications_live_key ON connect_profile_publications (profile_id) WHERE state = 'LIVE';
CREATE INDEX connect_profile_publications_slug_idx ON connect_profile_publications (slug) WHERE state = 'LIVE';
CREATE INDEX connect_profile_publications_coverage_gix ON connect_profile_publications USING gist (coverage);
CREATE INDEX connect_profile_publications_services_gin ON connect_profile_publications USING gin (service_codes);

CREATE TABLE connect_publication_points (
  id uuid PRIMARY KEY,
  publication_id uuid NOT NULL REFERENCES connect_profile_publications(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  display varchar(20) NOT NULL,
  label varchar(80),
  point postgis.geography(Point, 4326) NOT NULL,
  CONSTRAINT connect_publication_points_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_publication_points_display_check CHECK (display IN ('EXACT', 'APPROXIMATE', 'AREA'))
);
CREATE INDEX connect_publication_points_point_gix ON connect_publication_points USING gist (point);
CREATE INDEX connect_publication_points_publication_idx ON connect_publication_points (publication_id);

-- Auditoria das transições (append-only: só SELECT e INSERT têm política).
CREATE TABLE connect_profile_transitions (
  id uuid PRIMARY KEY,
  profile_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  business_unit_id uuid NOT NULL,
  action varchar(30) NOT NULL,
  from_status varchar(20),
  to_status varchar(20) NOT NULL,
  publication_id uuid REFERENCES connect_profile_publications(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reason varchar(300),
  idempotency_key varchar(160),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT connect_profile_transitions_profile_fk FOREIGN KEY (profile_id, organization_id, business_unit_id)
    REFERENCES connect_business_profiles(id, organization_id, business_unit_id) ON DELETE CASCADE,
  CONSTRAINT connect_profile_transitions_action_check CHECK (action IN
    ('CREATED', 'PUBLISHED', 'REPUBLISHED', 'PAUSED', 'RESUMED', 'UNPUBLISHED')),
  CONSTRAINT connect_profile_transitions_status_check CHECK (to_status IN ('DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED'))
);
CREATE INDEX connect_profile_transitions_profile_idx ON connect_profile_transitions (profile_id, created_at DESC);
-- Repetição da mesma transição (rede instável) devolve o resultado já gravado.
CREATE UNIQUE INDEX connect_profile_transitions_idempotency_key ON connect_profile_transitions (profile_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Centro da célula de uma grade regular (graus). Determinístico: o mesmo
-- ponto cai sempre na mesma célula, e a célula não aponta o ponto real.
CREATE OR REPLACE FUNCTION app_connect_snap(p_point postgis.geography, p_grid double precision)
RETURNS postgis.geography LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT postgis.ST_SetSRID(postgis.ST_MakePoint(
           floor(postgis.ST_X(p_point::postgis.geometry) / p_grid) * p_grid + p_grid / 2,
           floor(postgis.ST_Y(p_point::postgis.geometry) / p_grid) * p_grid + p_grid / 2), 4326)::postgis.geography
$$;

-- ---------------------------------------------------------------------------
-- RLS: tenant + unidade em todo dado interno; FORCE em todas.
-- ---------------------------------------------------------------------------
ALTER TABLE connect_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_regions FORCE ROW LEVEL SECURITY;
CREATE POLICY connect_regions_read ON connect_regions FOR SELECT USING (active);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'connect_business_profiles', 'connect_profile_services', 'connect_profile_certifications',
    'connect_profile_locations', 'connect_coverage_areas', 'connect_profile_publications',
    'connect_publication_points'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL USING (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids()))) WITH CHECK (app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())))',
      t || '_tenant', t);
  END LOOP;
END $$;

ALTER TABLE connect_profile_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_profile_transitions FORCE ROW LEVEL SECURITY;
CREATE POLICY connect_profile_transitions_read ON connect_profile_transitions FOR SELECT USING (
  app_is_platform_admin() OR (organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids())));
CREATE POLICY connect_profile_transitions_append ON connect_profile_transitions FOR INSERT WITH CHECK (
  organization_id = app_current_organization_id() AND business_unit_id = ANY(app_current_business_unit_ids()));

-- Leitura pública e varredura de elegibilidade: só o papel definer, só o
-- necessário. Organização e unidade: leitura de linha para o filtro de
-- situação (as funções devolvem apenas campos públicos).
GRANT SELECT ON connect_regions, connect_business_profiles, connect_profile_publications,
  connect_publication_points, organizations, business_units TO orbit_connect_definer;
GRANT UPDATE (eligible_until, eligibility_reason) ON connect_business_profiles TO orbit_connect_definer;
CREATE POLICY connect_regions_definer ON connect_regions FOR SELECT TO orbit_connect_definer USING (true);
CREATE POLICY connect_business_profiles_definer ON connect_business_profiles FOR SELECT TO orbit_connect_definer USING (true);
CREATE POLICY connect_business_profiles_definer_invalidate ON connect_business_profiles FOR UPDATE TO orbit_connect_definer USING (true) WITH CHECK (true);
CREATE POLICY connect_profile_publications_definer ON connect_profile_publications FOR SELECT TO orbit_connect_definer USING (state = 'LIVE');
CREATE POLICY connect_publication_points_definer ON connect_publication_points FOR SELECT TO orbit_connect_definer USING (true);
CREATE POLICY organizations_connect_definer ON organizations FOR SELECT TO orbit_connect_definer USING (true);
CREATE POLICY business_units_connect_definer ON business_units FOR SELECT TO orbit_connect_definer USING (true);

-- ---------------------------------------------------------------------------
-- Visibilidade pública, conferida AO VIVO em toda leitura (sem cache que a
-- substitua): perfil PUBLISHED, publicação LIVE, elegibilidade dentro da
-- validade, organização não suspensa/excluída/em expurgo, unidade ativa.
-- Também é o contrato de revalidação dos fluxos de solicitação (CN-03).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_connect_profile_discoverable(p_profile_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1
      FROM connect_business_profiles p
      JOIN connect_profile_publications pub ON pub.profile_id = p.id AND pub.state = 'LIVE'
      JOIN organizations o ON o.id = p.organization_id
      JOIN business_units u ON u.id = p.business_unit_id
     WHERE p.id = p_profile_id
       AND p.status = 'PUBLISHED'
       AND p.eligible_until > statement_timestamp()
       AND o.deleted_at IS NULL AND o.status <> 'SUSPENDED' AND o.data_purge_started_at IS NULL
       AND u.deleted_at IS NULL AND u.status = 'ACTIVE')
$$;

CREATE OR REPLACE FUNCTION app_connect_public_viewport(
  p_min_lng double precision, p_min_lat double precision,
  p_max_lng double precision, p_max_lat double precision,
  p_service text, p_limit integer
) RETURNS TABLE (
  "profileId" uuid, "slug" text, "name" text, "display" text,
  "longitude" double precision, "latitude" double precision,
  "summary" jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.id, pub.slug::text, pub.snapshot->>'displayName', pt.display::text,
         postgis.ST_X(pt.point::postgis.geometry), postgis.ST_Y(pt.point::postgis.geometry),
         pub.snapshot->'summary'
    FROM connect_publication_points pt
    JOIN connect_profile_publications pub ON pub.id = pt.publication_id AND pub.state = 'LIVE'
    JOIN connect_business_profiles p ON p.id = pub.profile_id
    JOIN organizations o ON o.id = p.organization_id
    JOIN business_units u ON u.id = p.business_unit_id
   WHERE p.status = 'PUBLISHED'
     AND p.eligible_until > statement_timestamp()
     AND o.deleted_at IS NULL AND o.status <> 'SUSPENDED' AND o.data_purge_started_at IS NULL
     AND u.deleted_at IS NULL AND u.status = 'ACTIVE'
     AND postgis.ST_Intersects(pt.point, postgis.ST_MakeEnvelope(
           greatest(p_min_lng, -180), greatest(p_min_lat, -90),
           least(p_max_lng, 180), least(p_max_lat, 90), 4326)::postgis.geography)
     AND (p_service IS NULL OR p_service = ANY (pub.service_codes))
   ORDER BY pub.published_at DESC, pt.id
   LIMIT least(greatest(coalesce(p_limit, 300), 1), 300)
$$;

CREATE OR REPLACE FUNCTION app_connect_public_profile(p_slug text)
RETURNS TABLE (
  "profileId" uuid, "publicationId" uuid, "sequence" integer, "snapshot" jsonb,
  "publishedAt" timestamptz, "coverage" text, "points" jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.id, pub.id, pub.sequence, pub.snapshot, pub.published_at,
         postgis.ST_AsGeoJSON(postgis.ST_SimplifyPreserveTopology(pub.public_coverage::postgis.geometry, 0.0005), 5),
         coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'display', pt.display, 'label', pt.label,
                     'longitude', round(postgis.ST_X(pt.point::postgis.geometry)::numeric, 6),
                     'latitude', round(postgis.ST_Y(pt.point::postgis.geometry)::numeric, 6)) ORDER BY pt.id)
                     FROM connect_publication_points pt WHERE pt.publication_id = pub.id), '[]'::jsonb)
    FROM connect_profile_publications pub
    JOIN connect_business_profiles p ON p.id = pub.profile_id
    JOIN organizations o ON o.id = p.organization_id
    JOIN business_units u ON u.id = p.business_unit_id
   WHERE pub.slug = p_slug AND pub.state = 'LIVE'
     AND p.status = 'PUBLISHED'
     AND p.eligible_until > statement_timestamp()
     AND o.deleted_at IS NULL AND o.status <> 'SUSPENDED' AND o.data_purge_started_at IS NULL
     AND u.deleted_at IS NULL AND u.status = 'ACTIVE'
   LIMIT 1
$$;

-- Slug livre entre todos os tenants? Responde só sim/não.
CREATE OR REPLACE FUNCTION app_connect_slug_available(p_slug text, p_except uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM connect_business_profiles
                      WHERE slug = p_slug AND (p_except IS NULL OR id <> p_except))
$$;

-- Perfis cuja elegibilidade vence logo (ou foi invalidada): fila do worker.
CREATE OR REPLACE FUNCTION app_connect_eligibility_due(p_limit integer)
RETURNS TABLE ("profileId" uuid, "organizationId" uuid, "businessUnitId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.id, p.organization_id, p.business_unit_id
    FROM connect_business_profiles p
   WHERE p.status IN ('PUBLISHED', 'PAUSED')
     AND (p.eligible_until IS NULL
          OR p.eligible_until < statement_timestamp() + interval '15 minutes'
          OR p.eligibility_checked_at < statement_timestamp() - interval '6 hours')
   ORDER BY p.eligible_until NULLS FIRST, p.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- Mudança de assinatura ou de situação da organização: a elegibilidade
-- deixa de valer NA HORA; o worker a confirma (ou não) em seguida. Nenhuma
-- empresa que perdeu o direito fica visível esperando cache expirar.
CREATE OR REPLACE FUNCTION app_connect_invalidate_eligibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE org uuid;
BEGIN
  -- IF, não CASE: o PL/pgSQL resolveria NEW.organization_id também na
  -- tabela organizations, que não tem essa coluna.
  IF TG_TABLE_NAME = 'organizations' THEN
    org := NEW.id;
  ELSE
    org := NEW.organization_id;
  END IF;
  UPDATE connect_business_profiles
     SET eligible_until = least(coalesce(eligible_until, statement_timestamp()), statement_timestamp()),
         eligibility_reason = 'REVALIDATING'
   WHERE organization_id = org AND status IN ('PUBLISHED', 'PAUSED');
  RETURN NULL;
END $$;

CREATE TRIGGER connect_eligibility_on_subscription_insert
  AFTER INSERT ON organization_subscriptions
  FOR EACH ROW EXECUTE FUNCTION app_connect_invalidate_eligibility();
CREATE TRIGGER connect_eligibility_on_subscription_update
  AFTER UPDATE OF status, plan_code, pending_plan_code, pending_effective_at, entitlements_snapshot,
    pending_entitlements_snapshot, trial_ends_at, current_period_end, grace_ends_at, ended_at
  ON organization_subscriptions FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status
     OR OLD.plan_code IS DISTINCT FROM NEW.plan_code
     OR OLD.pending_plan_code IS DISTINCT FROM NEW.pending_plan_code
     OR OLD.pending_effective_at IS DISTINCT FROM NEW.pending_effective_at
     OR OLD.entitlements_snapshot IS DISTINCT FROM NEW.entitlements_snapshot
     OR OLD.pending_entitlements_snapshot IS DISTINCT FROM NEW.pending_entitlements_snapshot
     OR OLD.trial_ends_at IS DISTINCT FROM NEW.trial_ends_at
     OR OLD.current_period_end IS DISTINCT FROM NEW.current_period_end
     OR OLD.grace_ends_at IS DISTINCT FROM NEW.grace_ends_at
     OR OLD.ended_at IS DISTINCT FROM NEW.ended_at)
  EXECUTE FUNCTION app_connect_invalidate_eligibility();
CREATE TRIGGER connect_eligibility_on_organization
  AFTER UPDATE OF status, deleted_at, data_purge_started_at, plan_id ON organizations
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
    OR OLD.data_purge_started_at IS DISTINCT FROM NEW.data_purge_started_at OR OLD.plan_id IS DISTINCT FROM NEW.plan_id)
  EXECUTE FUNCTION app_connect_invalidate_eligibility();

ALTER FUNCTION app_connect_profile_discoverable(uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_public_viewport(double precision, double precision, double precision, double precision, text, integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_public_profile(text) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_eligibility_due(integer) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_slug_available(text, uuid) OWNER TO orbit_connect_definer;
ALTER FUNCTION app_connect_invalidate_eligibility() OWNER TO orbit_connect_definer;
REVOKE ALL ON FUNCTION app_connect_profile_discoverable(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_public_viewport(double precision, double precision, double precision, double precision, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_public_profile(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_eligibility_due(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_slug_available(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_connect_invalidate_eligibility() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Elegibilidade comercial pelo catálogo de planos existente: a rota
-- connect.profile.* entra no pacote operacional (todas as ofertas atuais) e
-- nos contratos já emitidos. Retirar de uma oferta = retirar a rota do plano
-- e do snapshot; nenhuma regra paralela de trial ou cobrança.
-- ---------------------------------------------------------------------------
UPDATE plans
   SET capabilities = (SELECT ARRAY(SELECT DISTINCT x FROM unnest(capabilities ||
         ARRAY['connect.profile.read', 'connect.profile.manage', 'connect.profile.location.manage']::varchar[]) x ORDER BY 1)),
       commercial = CASE
         WHEN jsonb_typeof(commercial #> '{entitlements,capabilities}') = 'array'
              AND NOT (commercial #> '{entitlements,capabilities}') ? 'CONNECT_MARKETPLACE'
         THEN jsonb_set(commercial, '{entitlements,capabilities}',
                        (commercial #> '{entitlements,capabilities}') || '["CONNECT_MARKETPLACE"]'::jsonb)
         ELSE commercial END;

UPDATE organization_subscriptions
   SET entitlements_snapshot = jsonb_set(entitlements_snapshot, '{routeCapabilities}',
         (SELECT to_jsonb(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(entitlements_snapshot->'routeCapabilities'
           || '["connect.profile.read","connect.profile.manage","connect.profile.location.manage"]'::jsonb) x ORDER BY 1))))
 WHERE jsonb_typeof(entitlements_snapshot->'routeCapabilities') = 'array'
   AND NOT (entitlements_snapshot->'routeCapabilities') ? 'connect.profile.manage';

UPDATE organization_subscriptions
   SET pending_entitlements_snapshot = jsonb_set(pending_entitlements_snapshot, '{routeCapabilities}',
         (SELECT to_jsonb(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(pending_entitlements_snapshot->'routeCapabilities'
           || '["connect.profile.read","connect.profile.manage","connect.profile.location.manage"]'::jsonb) x ORDER BY 1))))
 WHERE jsonb_typeof(pending_entitlements_snapshot->'routeCapabilities') = 'array'
   AND NOT (pending_entitlements_snapshot->'routeCapabilities') ? 'connect.profile.manage';

-- Administradores das empresas recebem a gestão do Connect (o proprietário
-- já tem '*'). Sobrescritas explícitas de membros não são reescritas.
UPDATE roles
   SET permissions = (SELECT ARRAY(SELECT DISTINCT x FROM unnest(permissions ||
         ARRAY['connect.profile.read', 'connect.profile.manage', 'connect.profile.location.manage']::varchar[]) x ORDER BY 1)),
       updated_at = now()
 WHERE organization_id IS NOT NULL
   AND key = 'ADMINISTRATOR'
   AND NOT ('connect.profile.manage' = ANY (permissions));
