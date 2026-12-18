-- Relatório de controle offline do piloto isolado (não é uma API de consulta).
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP VIEW pilot AS
 SELECT c.*,split_part(r.edition,':',2) dataset,b.extractor,m.sha256,m.origin,
 (SELECT jsonb_object_agg(f->>'key',f->>'raw') FROM jsonb_array_elements(c.fields) f) attrs
 FROM tk_candidates c JOIN tk_batches b ON b.id=c."batchId"
 JOIN tk_manifests m ON m.id=b."manifestId" JOIN tk_runs r ON r.id=m."runId"
 WHERE b.complete AND r.edition LIKE 'TK04-OPEN-1:%';
SELECT dataset, count(*) candidates,count(distinct attrs->>'brand_name') brands,
 count(distinct identifier) identifiers, count(distinct (scope,identifier)) scoped,
 count(*) filter(where cardinality(issues)>0) quarantine,
 count(*) filter(where decision is not null) decisions,
 sum(jsonb_array_length(fields)) cells,
 sum((select count(*) from jsonb_array_elements(fields) f where f?'dimension' and f?'unit')) measures
 FROM pilot GROUP BY 1 ORDER BY 1;
SELECT dataset,issue,count(*) FROM pilot,unnest(issues) issue GROUP BY 1,2;
SELECT count(distinct attrs->>'brand_name') brands,count(distinct identifier) model_numbers,
 count(distinct(attrs->>'brand_name',identifier)) brand_codes, count(distinct attrs->>'refrigerant_type') refrigerants,
 count(distinct attrs->>'pd_id') product_ids FROM pilot WHERE kind='MODEL';
SELECT dataset,attrs->>'markets' market,count(*) FROM pilot WHERE kind='MODEL' GROUP BY 1,2;
SELECT dataset,identifier,count(*),count(distinct attrs) versions FROM pilot GROUP BY dataset,scope,identifier HAVING count(*)>1;
SELECT dataset,attrs->>'brand_name' brand,identifier,attrs->>'markets' market,attrs->>'refrigerant_type' fluid,
 (SELECT jsonb_object_agg(f->>'key',f->>'raw') FROM jsonb_array_elements(fields) f WHERE f?'dimension') measures
 FROM pilot WHERE position=0 and kind='MODEL';
SELECT dataset,identifier,issues FROM pilot WHERE 'MODEL_PATTERN'=any(issues) limit 4;
SELECT (SELECT count(*) FROM tk_releases) releases,(SELECT count(*) FROM tk_assertions) canonical_claims,
 (SELECT count(*) FROM tk_revisions) revisions,(SELECT count(*) FROM tk_grants WHERE purpose IN ('DISPLAY','EMBEDDING','OFFLINE')) dissemination_grants;
-- Agrupar apenas chaves coincidentes. Uma recertificação não equivale a divergência física.
WITH pairs AS (
 SELECT a.id,a.identifier,a.issues,a.attrs aa,b.attrs bb FROM pilot a JOIN pilot b ON a.scope=b.scope AND a.identifier=b.identifier AND a.id<b.id
)
SELECT identifier,issues,aa->>'brand_name' brand,aa->>'pd_id' id1,bb->>'pd_id' id2,
 array(SELECT k FROM jsonb_object_keys(aa) k WHERE bb?k AND aa->k<>bb->k) differences
FROM pairs ORDER BY identifier;
SELECT dataset,sum(jsonb_array_length(fields)) AS cells, count(*) FILTER(WHERE cardinality(issues)>0 OR EXISTS
 (SELECT FROM pilot b WHERE b.scope=a.scope AND b.identifier=a.identifier AND b.id<>a.id)) AS held
FROM pilot a GROUP BY dataset;
SELECT attrs->>'brand_name',identifier,attrs->>'voltage_volts',attrs->>'cooling_capacity_btu_hour',attrs->>'pd_id' FROM pilot WHERE identifier LIKE 'LW2422IVSM%';
SELECT dataset,count(*) FROM pilot, jsonb_array_elements(fields) f WHERE f->>'key' IN ('p231','p274','p2102','p2101') GROUP BY 1;
ROLLBACK;
