/**
 * Contrato da imagem PostgreSQL compartilhada (CN-01.A).
 *
 * Roda com o papel restrito da aplicação (APP_DATABASE_URL). Em
 * verify-integrations a conexão é direta; em verify-pgbouncer a mesma suíte
 * passa pelo PgBouncer em modo transacional.
 */
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';

jest.setTimeout(120_000);

interface Row {
  [key: string]: unknown;
}

describe('Imagem PostgreSQL compartilhada — extensões, privilégios e RLS (e2e)', () => {
  let admin: Pool;
  let runtime: Pool;
  const table = `ext_contract_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const parties = [randomUUID(), randomUUID()];

  const asRuntime = async <T>(
    partyId: string | null,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await runtime.connect();
    try {
      await client.query('BEGIN');
      if (partyId) {
        await client.query(
          "SELECT set_config('app.actor_type', 'PARTY', true)",
        );
        await client.query("SELECT set_config('app.party_id', $1, true)", [
          partyId,
        ]);
      }
      return await work(client);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };
  const one = async (client: PoolClient, sql: string): Promise<Row> =>
    (await client.query<Row>(sql)).rows[0]!;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL || !process.env.APP_DATABASE_URL)
      throw new Error('DATABASE_URL e APP_DATABASE_URL são obrigatórios');
    admin = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    runtime = new Pool({ connectionString: process.env.APP_DATABASE_URL });
    const appRole = new URL(process.env.APP_DATABASE_URL).username;
    // Tabela de prova com os três tipos especializados, RLS forçado e índices.
    await admin.query(`
      CREATE TABLE public.${table} (
        id uuid PRIMARY KEY,
        party_id uuid NOT NULL,
        name text NOT NULL,
        location postgis.geography(Point, 4326) NOT NULL,
        embedding extensions.vector(3) NOT NULL
      );
      CREATE INDEX ${table}_location ON public.${table} USING gist (location);
      CREATE INDEX ${table}_name ON public.${table} USING gin (name extensions.gin_trgm_ops);
      CREATE INDEX ${table}_embedding ON public.${table} USING hnsw (embedding extensions.vector_cosine_ops);
      ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;
      CREATE POLICY ${table}_self ON public.${table}
        USING (party_id = app_current_party_id());
      GRANT SELECT ON public.${table} TO "${appRole}";
    `);
    await admin.query(
      `INSERT INTO public.${table} VALUES
        ($1, $2, 'Clima Recife Refrigeração', 'SRID=4326;POINT(-34.88 -8.05)', '[1,0,0]'),
        ($3, $4, 'Polar Olinda Climatização', 'SRID=4326;POINT(-34.85 -8.01)', '[0,1,0]')`,
      [randomUUID(), parties[0], randomUUID(), parties[1]],
    );
  });

  afterAll(async () => {
    await admin?.query(`DROP TABLE IF EXISTS public.${table}`);
    await runtime?.end();
    await admin?.end();
  });

  it('instala as três extensões nos schemas e versões do contrato', async () => {
    const rows = (
      await admin.query<{ name: string; version: string; schema: string }>(`
        SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema
        FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname IN ('postgis', 'vector', 'pg_trgm') ORDER BY 1`)
    ).rows;
    expect(rows).toEqual([
      { name: 'pg_trgm', version: '1.6', schema: 'extensions' },
      { name: 'postgis', version: '3.6.4', schema: 'postgis' },
      { name: 'vector', version: '0.8.7', schema: 'extensions' },
    ]);
    const server = await admin.query<{ server_version: string }>(
      'SHOW server_version',
    );
    expect(server.rows[0]!.server_version).toMatch(/^17\.12\b/);
    const public_ = await admin.query<{ n: number }>(`
      SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_depend d ON d.objid = c.oid AND d.deptype = 'e'
      WHERE n.nspname = 'public'`);
    expect(public_.rows[0]!.n).toBe(0);
  });

  it('o runtime usa as extensões qualificadas, sem mudar o search_path', async () => {
    await asRuntime(null, async (client) => {
      expect(
        await one(client, 'SELECT app_database_extensions_ready() AS ok'),
      ).toEqual({ ok: true });
      expect((await one(client, 'SHOW search_path')).search_path).not.toMatch(
        /postgis|extensions/,
      );
      const spatial = await one(
        client,
        `SELECT round(postgis.ST_Distance('SRID=4326;POINT(-34.88 -8.05)'::postgis.geography,
                                          'SRID=4326;POINT(-34.90 -8.06)'::postgis.geography)) AS meters,
                postgis.ST_Covers(postgis.ST_Buffer('SRID=4326;POINT(-34.88 -8.05)'::postgis.geography, 3000),
                                  'SRID=4326;POINT(-34.90 -8.06)'::postgis.geography) AS covered,
                (SELECT count(*)::int FROM postgis.spatial_ref_sys WHERE srid IN (4326, 31985)) AS srids`,
      );
      expect(Number(spatial.meters)).toBeGreaterThan(2000);
      expect(spatial).toMatchObject({ covered: true, srids: 2 });
      const vector = await one(
        client,
        `SELECT ('[1,2,3]'::extensions.vector OPERATOR(extensions.<->) '[1,2,4]'::extensions.vector) AS l2,
                extensions.vector_dims('[1,2,3]'::extensions.vector) AS dims`,
      );
      expect(vector).toEqual({ l2: 1, dims: 3 });
      const trigram = await one(
        client,
        `SELECT extensions.similarity('refrigeração', 'refrigeracao') > 0.4 AS close,
                ('climatização' OPERATOR(extensions.%) 'climatizacao') AS matches`,
      );
      expect(trigram).toEqual({ close: true, matches: true });
    });
  });

  it('o runtime não cria objetos nos schemas de extensão nem em public', async () => {
    for (const schema of ['postgis', 'extensions', 'public'])
      await asRuntime(null, async (client) => {
        await expect(
          client.query(`CREATE TABLE ${schema}.intrusion (id int)`),
        ).rejects.toThrow(/permission denied/);
      });
  });

  it('preserva o RLS com colunas geography, vector e índice trigram', async () => {
    const seen = await asRuntime(
      parties[0]!,
      async (client) =>
        (
          await client.query<{
            name: string;
            nearest: boolean;
            similar: boolean;
          }>(
            `SELECT name,
                  postgis.ST_DWithin(location, 'SRID=4326;POINT(-34.88 -8.05)'::postgis.geography, 10000) AS nearest,
                  extensions.word_similarity('refrigeracao', name) > 0.3 AS similar
           FROM public.${table}
           ORDER BY embedding OPERATOR(extensions.<=>) '[1,0,0]'::extensions.vector`,
          )
        ).rows,
    );
    // Só a linha do próprio Party, mesmo sem filtro na consulta.
    expect(seen).toEqual([
      { name: 'Clima Recife Refrigeração', nearest: true, similar: true },
    ]);
    expect(
      await asRuntime(null, async (client) =>
        one(client, `SELECT count(*)::int AS n FROM public.${table}`),
      ),
    ).toEqual({ n: 0 });
  });

  it('o contexto RLS não vaza entre transações no mesmo pool', async () => {
    const leaks = await Promise.all(
      Array.from({ length: 40 }, async (_, index) => {
        const client = await runtime.connect();
        try {
          if (index % 2 === 0) {
            await client.query('BEGIN');
            await client.query("SELECT set_config('app.party_id', $1, true)", [
              parties[0],
            ]);
            await client.query('COMMIT');
          }
          const row = await one(
            client,
            "SELECT coalesce(current_setting('app.party_id', true), '') AS party",
          );
          return row.party;
        } finally {
          client.release();
        }
      }),
    );
    expect(leaks.filter((party) => party !== '')).toEqual([]);
  });
});
