-- Ordem da lista de atendimentos: o que ainda vai acontecer primeiro.
--
-- `status` é texto, e ordenar por ele seria alfabético. A posição de cada
-- estado vira uma coluna gerada — o banco a mantém, ninguém escreve nela — e a
-- lista ordena por ela e pela data de criação (mais recente primeiro). Assim um
-- atendimento recém-criado aparece no topo, e não no meio da lista.
--   0  em aberto e agendado
--   1  em andamento e pausado
--   2  concluído
--   3  cancelado (e qualquer estado novo, até ganhar posição aqui)
ALTER TABLE public.operations
  ADD COLUMN list_rank smallint GENERATED ALWAYS AS (
    CASE status
      WHEN 'OPEN' THEN 0
      WHEN 'SCHEDULED' THEN 0
      WHEN 'IN_PROGRESS' THEN 1
      WHEN 'PAUSED' THEN 1
      WHEN 'COMPLETED' THEN 2
      ELSE 3
    END
  ) STORED;

CREATE INDEX operations_list_order_idx
  ON public.operations (organization_id, list_rank, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
