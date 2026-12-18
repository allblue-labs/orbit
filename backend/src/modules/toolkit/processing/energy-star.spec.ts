import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { digest } from '../acquisition/adapters';
import { normalize } from './extract';
import { energyStar } from './energy-star';

it('não materializa variantes e não interpreta faixa como tensão pontual', () => {
  const row = energyStar(
    [
      { key: 'model_number', raw: 'A-01*#' },
      { key: 'voltage_volts', raw: '208/230' },
    ],
    '5xn2-dv4h',
  );
  expect(row.identifier).toBe('A-01*#');
  expect(row.issues).toEqual(
    expect.arrayContaining(['MODEL_PATTERN', 'AMBIGUOUS_VALUE', 'INCOMPLETE']),
  );
});

const verify = process.env.TK04_VERIFY === 'local-open-v1' ? it : it.skip;
verify(
  'TK-04: conferir originais do manifesto fixado, direitos e proveniência sem nova aquisição',
  async () => {
    const db = new PrismaClient({
      adapter: new PrismaPg({
        connectionString:
          'postgresql://postgres:tk04-corpus-local@127.0.0.1:55484/tk04',
        max: 1,
      }),
    });
    try {
      const docs = JSON.parse(
        readFileSync(
          '../docs/architecture/toolkit/TK-04-manifest.json',
          'utf8',
        ),
      ) as {
        batch: string;
        sha256: string;
        bytes: number;
        origin: string;
        edition: string;
      }[];
      expect(new Set(docs.map((d) => d.sha256)).size).toBe(8);
      let measurements = 0,
        models = 0,
        cells = 0;
      for (const doc of docs) {
        const batch = await db.tkBatch.findUniqueOrThrow({
          where: { id: doc.batch },
          include: {
            manifest: { include: { run: { include: { policy: true } } } },
            candidates: true,
          },
        });
        const m = batch.manifest;
        expect(batch.complete).toBe(true);
        expect(m.origin).toBe(doc.origin);
        expect(m.run.edition).toBe(doc.edition);
        expect(m.sha256).toBe(doc.sha256);
        expect(m.retainUntil.getTime()).toBeGreaterThan(Date.now());
        const grants = await db.tkGrant.findMany({
          where: {
            sourceId: m.run.sourceId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        });
        expect(grants.map((g) => g.purpose).sort()).toEqual([
          'DERIVATIVE',
          'EXTRACTION',
          'FETCH',
          'STORAGE',
        ]);
        const bytes = readFileSync(
          join('storage/objects/tk04', m.bucket, m.objectKey),
        );
        expect(bytes.length).toBe(doc.bytes);
        expect(digest(bytes)).toBe(doc.sha256);
        const raw = JSON.parse(bytes.toString()) as unknown;
        const profile = m.run.policy.contentType;
        if (profile.startsWith('epa:')) {
          const records = raw as Record<string, string>[];
          expect(records.length).toBe(batch.candidates.length);
          for (const c of batch.candidates) {
            const record = records[c.position]!;
            const values = Object.entries(record).map(([key, value]) => ({
              key,
              raw: value,
              row: c.position + 1,
            }));
            const result = normalize(values, profile, m.run.policy.market);
            expect(c).toMatchObject({
              kind: result.kind,
              identifier: record.model_number,
              scope: result.scope,
              issues: result.issues,
              decision: null,
              revisionId: null,
            });
            expect(c.fields).toEqual(result.fields);
            for (const f of result.fields) {
              if (f.raw !== record[f.originalKey])
                throw Error('campo divergente');
              if ('dimension' in f && 'unit' in f) measurements++;
              cells++;
            }
            models++;
          }
        } else {
          const entities = (raw as { entities: Record<string, { id: string }> })
            .entities;
          const candidate = batch.candidates[0]!;
          expect(entities[candidate.identifier]?.id).toBe(candidate.identifier);
          expect(candidate.decision).toBeNull();
          for (const f of candidate.fields as {
            path: string;
            raw: string;
            originalKey: string;
          }[]) {
            const path = f.path.startsWith('entities.')
              ? f.path
              : 'entities.' + candidate.identifier + '.' + f.path;
            const original = path
              .split('.')
              .reduce<unknown>(
                (node, key) => (node as Record<string, unknown>)[key],
                raw,
              );
            const v =
              typeof original === 'string'
                ? original
                : ((
                    original as {
                      value?: string;
                      mainsnak?: { datavalue: { value: unknown } };
                    }
                  ).value ??
                  (original as { mainsnak: { datavalue: { value: unknown } } })
                    .mainsnak.datavalue.value);
            expect(typeof v === 'string' ? v : JSON.stringify(v)).toBe(f.raw);
            cells++;
          }
        }
      }
      expect({ models, measurements, cells }).toEqual({
        models: 750,
        measurements: 2500,
        cells: 18748,
      });
      expect(await db.tkRelease.count()).toBe(0);
    } finally {
      await db.$disconnect();
    }
  },
  30000,
);
