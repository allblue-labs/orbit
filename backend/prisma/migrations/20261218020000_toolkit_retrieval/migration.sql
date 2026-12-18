BEGIN;
-- CN-01.A owns extensions. No change to search_path or runtime roles.
CREATE TABLE tk_search_documents (
 release_id uuid NOT NULL, revision_id uuid NOT NULL,
 identifier text NOT NULL, kind text NOT NULL, manufacturer text, model text, variant text,
 market text NOT NULL, segment text, firmware text, title text NOT NULL, body text NOT NULL,
 grant_ids uuid[] NOT NULL, valid_until timestamptz NOT NULL,
 embedding_ids uuid[] NOT NULL, embedding_until timestamptz,
 content_hash text NOT NULL,
 PRIMARY KEY(release_id,revision_id),
 FOREIGN KEY(release_id,revision_id) REFERENCES tk_members("releaseId","revisionId")
);
CREATE INDEX tk_search_exact ON tk_search_documents(release_id,lower(identifier),revision_id);
CREATE INDEX tk_search_scope ON tk_search_documents(release_id,manufacturer,model,variant,market);
CREATE INDEX tk_search_kind ON tk_search_documents(release_id,kind,market,revision_id);
CREATE INDEX tk_search_title_trgm ON tk_search_documents USING gin(lower(title) extensions.gin_trgm_ops);
CREATE INDEX tk_search_pt ON tk_search_documents USING gin(to_tsvector('portuguese',body));
CREATE INDEX tk_search_en ON tk_search_documents USING gin(to_tsvector('english',body));
CREATE TABLE tk_search_revoked (id uuid PRIMARY KEY REFERENCES tk_grants(id));
CREATE TABLE tk_search_vectors (
 model_version text NOT NULL, content_hash text NOT NULL,
 embedding extensions.vector(384) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(model_version,content_hash)
);
CREATE INDEX tk_search_hash ON tk_search_documents(content_hash);
CREATE TABLE tk_search_ready (
 release_id uuid NOT NULL REFERENCES tk_releases(id), model_version text NOT NULL,
 PRIMARY KEY(release_id,model_version)
);
CREATE FUNCTION tk_search_worker() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT current_setting('app.actor_type',true)='SYSTEM' AND current_setting('app.tk_index',true)='yes'
 AND public.app_current_organization_id() IS NOT NULL AND public.app_current_user_id() IS NOT NULL
$$;
CREATE FUNCTION tk_search_reader() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT current_setting('app.actor_type',true)='INTERNAL_USER'
 AND current_setting('app.tk_reader',true)=public.app_current_organization_id()::text
 AND public.app_current_user_id() IS NOT NULL
$$;
CREATE POLICY tk_search_release ON tk_releases FOR SELECT TO orbit_app USING(tk_search_worker());
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['tk_search_documents','tk_search_revoked','tk_search_vectors','tk_search_ready'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,orbit_app',t);
 EXECUTE format('GRANT SELECT,INSERT ON %I TO orbit_app',t);
 END LOOP;
END $$;
CREATE POLICY tk_search_revocations ON tk_search_revoked FOR SELECT TO orbit_app USING(tk_search_reader() OR tk_search_worker() OR app_is_platform_admin());
CREATE POLICY tk_search_revoke ON tk_search_revoked FOR INSERT TO orbit_app WITH CHECK(app_is_platform_admin() AND current_setting('app.tk_editor',true)='yes');
CREATE FUNCTION tk_search_revoke() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.tk_search_revoked VALUES(NEW.id) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER tk_search_revoke AFTER UPDATE OF "revokedAt" ON tk_grants FOR EACH ROW
 WHEN (NEW."revokedAt" IS NOT NULL) EXECUTE FUNCTION tk_search_revoke();
CREATE POLICY tk_search_write ON tk_search_documents FOR INSERT TO orbit_app WITH CHECK(app_is_platform_admin() AND current_setting('app.tk_editor',true)='yes');
CREATE POLICY tk_search_visible ON tk_search_documents FOR SELECT TO orbit_app USING(
 (tk_search_reader() OR tk_search_worker())
 AND release_id=(SELECT id FROM tk_releases ORDER BY generation DESC LIMIT 1)
 AND valid_until>statement_timestamp() AND cardinality(grant_ids)>0
 AND NOT EXISTS(SELECT FROM tk_search_revoked r WHERE r.id=ANY(grant_ids))
 AND (tk_search_reader() OR (embedding_until>statement_timestamp() AND NOT EXISTS(SELECT FROM tk_search_revoked r WHERE r.id=ANY(embedding_ids))))
);
CREATE POLICY tk_search_vector_read ON tk_search_vectors FOR SELECT TO orbit_app USING(
 EXISTS(SELECT FROM tk_search_documents d WHERE d.content_hash=tk_search_vectors.content_hash
 AND d.embedding_until>statement_timestamp() AND NOT EXISTS(SELECT FROM tk_search_revoked r WHERE r.id=ANY(d.embedding_ids)))
);
CREATE POLICY tk_search_vector_write ON tk_search_vectors FOR INSERT TO orbit_app WITH CHECK(tk_search_worker() AND EXISTS(SELECT FROM tk_search_documents d WHERE d.content_hash=tk_search_vectors.content_hash));
CREATE POLICY tk_search_ready_read ON tk_search_ready FOR SELECT TO orbit_app USING(tk_search_reader() OR tk_search_worker());
CREATE POLICY tk_search_ready_write ON tk_search_ready FOR INSERT TO orbit_app WITH CHECK(tk_search_worker());

-- Invoker (editor only). Follow parent edges, never guess OEM identity from a label.
CREATE FUNCTION tk_index_release(target uuid) RETURNS void LANGUAGE sql SET search_path=pg_catalog,public AS $$
 WITH RECURSIVE docs AS MATERIALIZED (
 SELECT m.*,payload->'entity' e FROM tk_members m WHERE "releaseId"=target AND payload->>'state'='PUBLISHED'
 AND jsonb_array_length(payload->'assertions')>0
 ), chain(root,id,depth) AS (
 SELECT "revisionId","revisionId",0 FROM docs UNION ALL
 SELECT c.root,(m.payload->>'parentId')::uuid,c.depth+1 FROM chain c JOIN docs m ON m."revisionId"=c.id
 WHERE c.depth<8 AND m.payload->>'parentId' IS NOT NULL
 ), scope AS (
 SELECT root,max(e->>'identifier') FILTER(WHERE e->>'kind'='MANUFACTURER') manufacturer,
 max(e->>'identifier') FILTER(WHERE e->>'kind'='MODEL') model,
 max(e->>'identifier') FILTER(WHERE e->>'kind'='VARIANT') variant,
 max(payload->>'segment') segment,max(payload->>'firmware') firmware
 FROM chain JOIN docs ON "revisionId"=chain.id GROUP BY root
 ), rights AS (
 SELECT d."revisionId" rid, array_agg(g.id) FILTER(WHERE g.id IS NOT NULL) ids,
 CASE WHEN bool_and(g.id IS NOT NULL) THEN min(g."expiresAt") END until_at
 FROM docs d CROSS JOIN LATERAL (SELECT DISTINCT "sourceId" FROM tk_grants WHERE id=ANY(d.grants)) s
 LEFT JOIN LATERAL (SELECT id,"expiresAt" FROM tk_grants WHERE "sourceId"=s."sourceId" AND purpose='EMBEDDING'
 AND "revokedAt" IS NULL AND "expiresAt">statement_timestamp() ORDER BY "expiresAt" DESC,id LIMIT 1) g ON true GROUP BY 1
 )
 INSERT INTO tk_search_documents(release_id,revision_id,identifier,kind,manufacturer,model,variant,market,segment,firmware,title,body,grant_ids,valid_until,embedding_ids,embedding_until,content_hash)
 SELECT target,d."revisionId",e->>'identifier',e->>'kind',manufacturer,model,variant,e->>'market',segment,firmware,
 payload->>'designation',txt,d.grants,d."expiresAt",coalesce(ids,'{}'),until_at,encode(sha256(convert_to(txt,'UTF8')),'hex')
 FROM docs d JOIN scope ON root=d."revisionId" JOIN rights ON rid=d."revisionId"
 CROSS JOIN LATERAL (SELECT concat_ws(' ',e->>'identifier',e->>'suffix',payload->>'designation',payload->>'conditions',manufacturer,model,variant,firmware,payload->>'composition') txt) t
 ON CONFLICT DO NOTHING
$$;
REVOKE EXECUTE ON FUNCTION tk_index_release(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tk_index_release(uuid) TO orbit_app;
COMMIT;
