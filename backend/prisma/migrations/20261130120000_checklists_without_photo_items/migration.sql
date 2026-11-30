-- ORBIT V2 — Checklist sem itens de foto.
--
-- Foto é evidência, e evidência tem etapa própria no atendimento (com envio,
-- conferência e vínculo ao equipamento). Um item "Foto" no checklist virava
-- campo de texto no app e duplicava a etapa de Evidências. A partir daqui o
-- roteiro não tem mais esse tipo de item (a API recusa criá-lo).
--
-- 1. Roteiros: remove os itens de foto e sobe a versão de cada roteiro
--    alterado — atendimentos novos usam a versão sem foto.
-- 2. Checklists em andamento: o mesmo corte no retrato do roteiro e nas
--    respostas. Checklists concluídos ou cancelados ficam como foram feitos:
--    são histórico.
-- 3. Catálogo padrão: a função que semeia as organizações novas deixa de
--    trazer itens de foto.

UPDATE checklist_templates t
   SET items = (
         SELECT COALESCE(jsonb_agg(i ORDER BY o), '[]'::jsonb)
           FROM jsonb_array_elements(t.items) WITH ORDINALITY AS e(i, o)
          WHERE i->>'type' IS DISTINCT FROM 'PHOTO'
       ),
       version = t.version + 1,
       updated_at = now()
 WHERE jsonb_typeof(t.items) = 'array'
   AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(t.items) i
          WHERE i->>'type' = 'PHOTO'
       );

UPDATE checklist_executions x
   SET template_snapshot = jsonb_set(
         x.template_snapshot,
         '{items}',
         (
           SELECT COALESCE(jsonb_agg(i ORDER BY o), '[]'::jsonb)
             FROM jsonb_array_elements(x.template_snapshot->'items') WITH ORDINALITY AS e(i, o)
            WHERE i->>'type' IS DISTINCT FROM 'PHOTO'
         )
       ),
       answers = x.answers - ARRAY(
         SELECT i->>'key'
           FROM jsonb_array_elements(x.template_snapshot->'items') i
          WHERE i->>'type' = 'PHOTO'
       ),
       updated_at = now()
 WHERE x.status = 'IN_PROGRESS'
   AND jsonb_typeof(x.template_snapshot->'items') = 'array'
   AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(x.template_snapshot->'items') i
          WHERE i->>'type' = 'PHOTO'
       );

CREATE OR REPLACE FUNCTION app_seed_hvac_catalogs(p_organization_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  /* Roteiros de atendimento. */
  INSERT INTO checklist_templates (
    id, organization_id, key, name, operation_kind, is_general, description,
    version, items, is_active, created_at, updated_at
  )
  SELECT app_uuid_v7(), p_organization_id, t.key, t.name, t.kind, false,
         t.description, 1, t.items, true, now(), now()
  FROM (VALUES
    ('MANUTENCAO_PREVENTIVA', 'Manutenção preventiva — ar-condicionado', 'MAINTENANCE', 'Visita preventiva em split, cassete, piso-teto e janela. Roteiro padrão das visitas de RVT e do PMOC.', '[{"key": "limpeza_filtros", "label": "Limpeza dos filtros de ar", "type": "BOOLEAN", "required": true}, {"key": "limpeza_evaporadora", "label": "Limpeza da serpentina e da bandeja da evaporadora", "type": "BOOLEAN", "required": true}, {"key": "dreno_desobstruido", "label": "Dreno desobstruído e escoando sem vazamento", "type": "BOOLEAN", "required": true}, {"key": "limpeza_condensadora", "label": "Limpeza da serpentina da condensadora", "type": "BOOLEAN", "required": true}, {"key": "inspecao_eletrica", "label": "Inspeção elétrica: conexões, bornes e disjuntor", "type": "BOOLEAN", "required": true}, {"key": "isolamento_tubulacao", "label": "Isolamento térmico da tubulação íntegro", "type": "BOOLEAN", "required": false}, {"key": "vazamento_fluido", "label": "Sinais de vazamento de fluido refrigerante", "type": "SELECT", "required": true, "options": ["Não", "Sim — reparo necessário", "Não verificado"]}, {"key": "tensao_v", "label": "Tensão de alimentação (V)", "type": "NUMBER", "required": false}, {"key": "corrente_compressor_a", "label": "Corrente do compressor (A)", "type": "NUMBER", "required": false}, {"key": "pressao_succao_psi", "label": "Pressão de sucção (psi)", "type": "NUMBER", "required": false}, {"key": "temperatura_insuflamento_c", "label": "Temperatura do ar de insuflamento (°C)", "type": "NUMBER", "required": false}, {"key": "temperatura_retorno_c", "label": "Temperatura do ar de retorno (°C)", "type": "NUMBER", "required": false}, {"key": "ruido_vibracao", "label": "Ruído e vibração", "type": "SELECT", "required": false, "options": ["Normal", "Acima do normal"]}, {"key": "observacoes", "label": "Observações e recomendações ao cliente", "type": "TEXT", "required": false}]'::jsonb, 10),
    ('MANUTENCAO_CORRETIVA', 'Manutenção corretiva — diagnóstico e reparo', 'MAINTENANCE', 'Atendimento a defeito: do relato do cliente ao equipamento operando de novo.', '[{"key": "defeito_relatado", "label": "Defeito relatado pelo cliente", "type": "TEXT", "required": true}, {"key": "diagnostico", "label": "Diagnóstico técnico", "type": "TEXT", "required": true}, {"key": "causa_provavel", "label": "Causa provável", "type": "SELECT", "required": true, "options": ["Falta de fluido refrigerante / vazamento", "Falha elétrica (capacitor, contator, placa)", "Compressor", "Motor do ventilador", "Obstrução (dreno, filtro, serpentina)", "Sensor ou termostato", "Instalação inadequada", "Outra"]}, {"key": "pecas_substituidas", "label": "Peças substituídas", "type": "TEXT", "required": false}, {"key": "teste_estanqueidade", "label": "Teste de estanqueidade (nitrogênio)", "type": "SELECT", "required": false, "options": ["Aprovado", "Reprovado", "Não se aplica"]}, {"key": "vacuo_realizado", "label": "Vácuo realizado na linha", "type": "SELECT", "required": false, "options": ["Sim", "Não se aplica"]}, {"key": "tipo_fluido", "label": "Fluido refrigerante", "type": "SELECT", "required": false, "options": ["R-410A", "R-32", "R-22", "R-134a", "R-404A", "R-407C", "Outro"]}, {"key": "carga_fluido_kg", "label": "Carga de fluido refrigerante adicionada (kg)", "type": "NUMBER", "required": false}, {"key": "corrente_apos_reparo_a", "label": "Corrente do compressor após o reparo (A)", "type": "NUMBER", "required": false}, {"key": "equipamento_operando", "label": "Equipamento operando normalmente após o reparo", "type": "BOOLEAN", "required": true}, {"key": "observacoes", "label": "Observações e recomendações ao cliente", "type": "TEXT", "required": false}]'::jsonb, 20),
    ('INSTALACAO_SPLIT', 'Instalação de ar-condicionado split', 'INSTALLATION', 'Instalação nova: fixação, tubulação, vácuo, elétrica, dreno e entrega ao cliente.', '[{"key": "local_conferido", "label": "Local de instalação conferido com o cliente", "type": "BOOLEAN", "required": true}, {"key": "capacidade_btu", "label": "Capacidade (BTU/h)", "type": "SELECT", "required": false, "options": ["7.000 / 9.000", "12.000", "18.000", "22.000 / 24.000", "30.000", "36.000 ou mais"]}, {"key": "suporte_condensadora", "label": "Suporte da condensadora fixado e nivelado", "type": "BOOLEAN", "required": true}, {"key": "evaporadora_nivelada", "label": "Evaporadora fixada e nivelada", "type": "BOOLEAN", "required": true}, {"key": "comprimento_tubulacao_m", "label": "Comprimento da tubulação (m)", "type": "NUMBER", "required": false}, {"key": "flanges_conexoes", "label": "Flanges e conexões com aperto adequado", "type": "BOOLEAN", "required": true}, {"key": "teste_estanqueidade", "label": "Teste de estanqueidade (nitrogênio)", "type": "SELECT", "required": true, "options": ["Aprovado", "Reprovado"]}, {"key": "vacuo_realizado", "label": "Vácuo realizado na linha", "type": "BOOLEAN", "required": true}, {"key": "dreno_testado", "label": "Dreno com caimento e testado com água", "type": "BOOLEAN", "required": true}, {"key": "circuito_dedicado", "label": "Circuito elétrico dedicado com disjuntor adequado", "type": "BOOLEAN", "required": true}, {"key": "tensao_v", "label": "Tensão de alimentação (V)", "type": "NUMBER", "required": false}, {"key": "corrente_operacao_a", "label": "Corrente em operação (A)", "type": "NUMBER", "required": false}, {"key": "temperatura_insuflamento_c", "label": "Temperatura do ar de insuflamento (°C)", "type": "NUMBER", "required": false}, {"key": "cliente_orientado", "label": "Cliente orientado sobre uso, limpeza de filtros e garantia", "type": "BOOLEAN", "required": true}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 30),
    ('HIGIENIZACAO_COMPLETA', 'Limpeza e higienização completa', 'MAINTENANCE', 'Lavagem com desmontagem: serpentina, turbina, bandeja e aplicação de bactericida.', '[{"key": "ambiente_protegido", "label": "Ambiente protegido (lona ou coletor) durante a lavagem", "type": "BOOLEAN", "required": true}, {"key": "desmontagem", "label": "Desmontagem de carenagem, filtros e bandeja", "type": "BOOLEAN", "required": true}, {"key": "lavagem_serpentina", "label": "Lavagem da serpentina com produto específico", "type": "BOOLEAN", "required": true}, {"key": "limpeza_turbina", "label": "Limpeza da turbina (ventilador)", "type": "BOOLEAN", "required": true}, {"key": "bandeja_dreno", "label": "Bandeja e dreno higienizados", "type": "BOOLEAN", "required": true}, {"key": "aplicacao_bactericida", "label": "Aplicação de bactericida / fungicida", "type": "BOOLEAN", "required": true}, {"key": "produto_utilizado", "label": "Produto utilizado", "type": "TEXT", "required": false}, {"key": "limpeza_condensadora", "label": "Limpeza da condensadora", "type": "BOOLEAN", "required": false}, {"key": "teste_funcionamento", "label": "Teste de funcionamento após a montagem", "type": "BOOLEAN", "required": true}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 40),
    ('VISTORIA_LAUDO', 'Vistoria técnica e laudo', 'INSPECTION', 'Avaliação do equipamento e da instalação, com parecer técnico para laudo ou orçamento.', '[{"key": "objetivo", "label": "Objetivo da vistoria", "type": "SELECT", "required": true, "options": ["Laudo técnico", "Avaliação para orçamento", "Vistoria de PMOC", "Avaliação de garantia ou sinistro", "Outro"]}, {"key": "identificacao_equipamento", "label": "Equipamento: marca, modelo, capacidade e número de série", "type": "TEXT", "required": true}, {"key": "estado_geral", "label": "Estado geral", "type": "SELECT", "required": true, "options": ["Bom", "Regular", "Ruim", "Inoperante"]}, {"key": "condicao_eletrica", "label": "Condição da instalação elétrica", "type": "SELECT", "required": false, "options": ["Adequada", "Inadequada", "Não se aplica"]}, {"key": "condicao_tubulacao", "label": "Condição da tubulação e do isolamento", "type": "SELECT", "required": false, "options": ["Adequada", "Inadequada", "Não se aplica"]}, {"key": "condicao_drenagem", "label": "Condição da drenagem", "type": "SELECT", "required": false, "options": ["Adequada", "Inadequada", "Não se aplica"]}, {"key": "tensao_v", "label": "Tensão de alimentação (V)", "type": "NUMBER", "required": false}, {"key": "corrente_compressor_a", "label": "Corrente do compressor (A)", "type": "NUMBER", "required": false}, {"key": "pressao_succao_psi", "label": "Pressão de sucção (psi)", "type": "NUMBER", "required": false}, {"key": "temperatura_insuflamento_c", "label": "Temperatura do ar de insuflamento (°C)", "type": "NUMBER", "required": false}, {"key": "temperatura_retorno_c", "label": "Temperatura do ar de retorno (°C)", "type": "NUMBER", "required": false}, {"key": "nao_conformidades", "label": "Não conformidades encontradas", "type": "TEXT", "required": false}, {"key": "recomendacao", "label": "Recomendação", "type": "SELECT", "required": true, "options": ["Manter em operação", "Manutenção corretiva", "Adequação da instalação", "Substituição do equipamento"]}, {"key": "parecer_tecnico", "label": "Parecer técnico", "type": "TEXT", "required": true}]'::jsonb, 50),
    ('REFRIGERACAO_COMERCIAL', 'Manutenção preventiva — refrigeração comercial', 'MAINTENANCE', 'Câmara fria, balcão refrigerado, freezer e expositor.', '[{"key": "temperatura_interna_c", "label": "Temperatura interna (°C)", "type": "NUMBER", "required": true}, {"key": "controlador_regulado", "label": "Termostato / controlador regulado no set-point", "type": "BOOLEAN", "required": true}, {"key": "limpeza_condensador", "label": "Limpeza do condensador", "type": "BOOLEAN", "required": true}, {"key": "limpeza_evaporador", "label": "Limpeza do evaporador", "type": "BOOLEAN", "required": false}, {"key": "degelo_funcionando", "label": "Degelo funcionando (resistências e temporizador)", "type": "BOOLEAN", "required": true}, {"key": "dreno_degelo", "label": "Dreno do degelo desobstruído", "type": "BOOLEAN", "required": false}, {"key": "vedacao_portas", "label": "Vedação das portas", "type": "SELECT", "required": false, "options": ["Boa", "Desgastada", "Danificada"]}, {"key": "pressao_succao_psi", "label": "Pressão de sucção (psi)", "type": "NUMBER", "required": false}, {"key": "pressao_descarga_psi", "label": "Pressão de descarga (psi)", "type": "NUMBER", "required": false}, {"key": "corrente_compressor_a", "label": "Corrente do compressor (A)", "type": "NUMBER", "required": false}, {"key": "vazamento_fluido", "label": "Sinais de vazamento de fluido refrigerante", "type": "SELECT", "required": true, "options": ["Não", "Sim — reparo necessário", "Não verificado"]}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 60),
    ('DESINSTALACAO', 'Desinstalação e remanejamento', 'OTHER', 'Retirada do equipamento com recolhimento do fluido, para remanejar ou descartar.', '[{"key": "recolhimento_fluido", "label": "Fluido recolhido para a condensadora (pump down) ou recolhedora", "type": "BOOLEAN", "required": true}, {"key": "desligamento_eletrico", "label": "Circuito desligado e cabos isolados", "type": "BOOLEAN", "required": true}, {"key": "linhas_vedadas", "label": "Linhas e conexões vedadas", "type": "BOOLEAN", "required": true}, {"key": "destino", "label": "Destino do equipamento", "type": "SELECT", "required": true, "options": ["Reinstalação em outro local", "Devolvido ao cliente", "Descarte"]}, {"key": "acabamento_local", "label": "Furos e suportes do local tratados", "type": "BOOLEAN", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 70),
    ('PMOC_CONDENSADORA', 'PMOC — unidade condensadora', 'MAINTENANCE', 'Unidade externa: serpentina, ventilador, compressor e elétrica.', '[{"key": "limpeza_serpentina", "label": "Limpeza da serpentina", "type": "BOOLEAN", "required": true}, {"key": "ventilador_helice", "label": "Hélice e motor do ventilador sem folga ou ruído", "type": "BOOLEAN", "required": true}, {"key": "fixacao_base", "label": "Fixação e base da unidade", "type": "BOOLEAN", "required": true}, {"key": "conexoes_eletricas", "label": "Reaperto das conexões elétricas", "type": "BOOLEAN", "required": true}, {"key": "capacitor_contator", "label": "Capacitor e contator em bom estado", "type": "BOOLEAN", "required": false}, {"key": "vazamento_fluido", "label": "Sinais de vazamento de fluido refrigerante", "type": "SELECT", "required": true, "options": ["Não", "Sim — reparo necessário", "Não verificado"]}, {"key": "corrente_compressor_a", "label": "Corrente do compressor (A)", "type": "NUMBER", "required": false}, {"key": "pressao_succao_psi", "label": "Pressão de sucção (psi)", "type": "NUMBER", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 80),
    ('PMOC_EVAPORADORA', 'PMOC — unidade evaporadora', 'MAINTENANCE', 'Unidade interna: filtros, serpentina, bandeja, dreno e ar insuflado.', '[{"key": "limpeza_filtros", "label": "Limpeza ou troca dos filtros", "type": "BOOLEAN", "required": true}, {"key": "limpeza_serpentina", "label": "Limpeza da serpentina", "type": "BOOLEAN", "required": true}, {"key": "bandeja_dreno", "label": "Bandeja limpa e dreno desobstruído", "type": "BOOLEAN", "required": true}, {"key": "turbina", "label": "Turbina (ventilador) limpa e sem ruído", "type": "BOOLEAN", "required": false}, {"key": "carenagem_aletas", "label": "Carenagem e aletas íntegras", "type": "BOOLEAN", "required": false}, {"key": "temperatura_insuflamento_c", "label": "Temperatura do ar de insuflamento (°C)", "type": "NUMBER", "required": false}, {"key": "temperatura_retorno_c", "label": "Temperatura do ar de retorno (°C)", "type": "NUMBER", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 90),
    ('PMOC_DUTOS', 'PMOC — dutos, grelhas e difusores', 'MAINTENANCE', 'Rede de distribuição de ar: dutos, grelhas, difusores e dampers.', '[{"key": "inspecao_visual_dutos", "label": "Inspeção visual interna dos dutos", "type": "BOOLEAN", "required": true}, {"key": "sujidade_dutos", "label": "Sujidade nos dutos", "type": "SELECT", "required": true, "options": ["Ausente", "Leve", "Acentuada — limpeza necessária"]}, {"key": "limpeza_grelhas_difusores", "label": "Limpeza de grelhas e difusores", "type": "BOOLEAN", "required": true}, {"key": "isolamento_dutos", "label": "Isolamento dos dutos íntegro", "type": "BOOLEAN", "required": false}, {"key": "dampers", "label": "Dampers funcionando e regulados", "type": "BOOLEAN", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 100),
    ('PMOC_FAN_COIL', 'PMOC — fan-coil e climatizador', 'MAINTENANCE', 'Fan-coil, climatizador e unidade de tratamento de ar.', '[{"key": "limpeza_filtros", "label": "Limpeza ou troca dos filtros", "type": "BOOLEAN", "required": true}, {"key": "limpeza_serpentina", "label": "Limpeza da serpentina", "type": "BOOLEAN", "required": true}, {"key": "bandeja_dreno", "label": "Bandeja limpa e dreno desobstruído", "type": "BOOLEAN", "required": true}, {"key": "correias_polias", "label": "Correias e polias: tensão e desgaste", "type": "SELECT", "required": false, "options": ["Adequadas", "Ajustadas", "Substituídas", "Não se aplica"]}, {"key": "mancais_lubrificados", "label": "Mancais lubrificados", "type": "BOOLEAN", "required": false}, {"key": "valvula_agua_gelada", "label": "Válvula de água gelada operando", "type": "SELECT", "required": false, "options": ["Sim", "Não", "Não se aplica"]}, {"key": "corrente_motor_a", "label": "Corrente do motor do ventilador (A)", "type": "NUMBER", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 110),
    ('PMOC_SELF_CONTAINED', 'PMOC — self-contained', 'MAINTENANCE', 'Equipamento self-contained com condensação a ar ou a água.', '[{"key": "limpeza_filtros", "label": "Limpeza ou troca dos filtros", "type": "BOOLEAN", "required": true}, {"key": "limpeza_evaporador", "label": "Limpeza do evaporador", "type": "BOOLEAN", "required": true}, {"key": "limpeza_condensador", "label": "Limpeza do condensador", "type": "BOOLEAN", "required": true}, {"key": "bandeja_dreno", "label": "Bandeja limpa e dreno desobstruído", "type": "BOOLEAN", "required": true}, {"key": "correias_polias", "label": "Correias e polias: tensão e desgaste", "type": "SELECT", "required": false, "options": ["Adequadas", "Ajustadas", "Substituídas", "Não se aplica"]}, {"key": "conexoes_eletricas", "label": "Reaperto das conexões elétricas", "type": "BOOLEAN", "required": true}, {"key": "pressao_succao_psi", "label": "Pressão de sucção (psi)", "type": "NUMBER", "required": false}, {"key": "pressao_descarga_psi", "label": "Pressão de descarga (psi)", "type": "NUMBER", "required": false}, {"key": "corrente_compressor_a", "label": "Corrente do compressor (A)", "type": "NUMBER", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 120),
    ('PMOC_CHILLER', 'PMOC — chiller', 'MAINTENANCE', 'Resfriador de líquido: pressões, temperaturas da água e elétrica.', '[{"key": "temperatura_entrada_agua_c", "label": "Temperatura de entrada da água gelada (°C)", "type": "NUMBER", "required": true}, {"key": "temperatura_saida_agua_c", "label": "Temperatura de saída da água gelada (°C)", "type": "NUMBER", "required": true}, {"key": "pressao_succao_psi", "label": "Pressão de sucção (psi)", "type": "NUMBER", "required": false}, {"key": "pressao_descarga_psi", "label": "Pressão de descarga (psi)", "type": "NUMBER", "required": false}, {"key": "corrente_compressores_a", "label": "Corrente dos compressores (A)", "type": "NUMBER", "required": false}, {"key": "nivel_oleo", "label": "Nível de óleo dos compressores", "type": "SELECT", "required": false, "options": ["Normal", "Baixo", "Não se aplica"]}, {"key": "limpeza_condensador", "label": "Limpeza do condensador", "type": "BOOLEAN", "required": true}, {"key": "alarmes_controlador", "label": "Alarmes no controlador", "type": "SELECT", "required": true, "options": ["Nenhum", "Sim — registrado nas observações"]}, {"key": "conexoes_eletricas", "label": "Reaperto das conexões elétricas", "type": "BOOLEAN", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 130),
    ('PMOC_TORRE', 'PMOC — torre de resfriamento', 'MAINTENANCE', 'Torre: bacia, enchimento, ventilador e tratamento químico da água.', '[{"key": "limpeza_bacia", "label": "Limpeza da bacia", "type": "BOOLEAN", "required": true}, {"key": "enchimento", "label": "Enchimento e bicos aspersores limpos", "type": "BOOLEAN", "required": true}, {"key": "ventilador_motor", "label": "Ventilador e motor sem ruído ou vibração", "type": "BOOLEAN", "required": true}, {"key": "tratamento_quimico", "label": "Tratamento químico da água em dia", "type": "SELECT", "required": true, "options": ["Sim", "Não", "Não verificado"]}, {"key": "boia_reposicao", "label": "Boia de reposição de água operando", "type": "BOOLEAN", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 140),
    ('PMOC_QUADRO_ELETRICO', 'PMOC — quadro elétrico e comandos', 'MAINTENANCE', 'Quadro de força e comando do sistema de climatização.', '[{"key": "reaperto_conexoes", "label": "Reaperto das conexões", "type": "BOOLEAN", "required": true}, {"key": "disjuntores_protecoes", "label": "Disjuntores e proteções adequados", "type": "BOOLEAN", "required": true}, {"key": "contatores_reles", "label": "Contatores e relés sem desgaste", "type": "BOOLEAN", "required": false}, {"key": "sinais_aquecimento", "label": "Sinais de aquecimento ou oxidação", "type": "SELECT", "required": true, "options": ["Não", "Sim — correção necessária"]}, {"key": "tensao_v", "label": "Tensão entre fases (V)", "type": "NUMBER", "required": false}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 150),
    ('PMOC_RENOVACAO_AR', 'PMOC — ventilação e renovação de ar', 'MAINTENANCE', 'Tomada de ar externo e renovação do ambiente climatizado.', '[{"key": "tomada_ar_externo", "label": "Tomada de ar externo desobstruída", "type": "BOOLEAN", "required": true}, {"key": "filtro_ar_externo", "label": "Filtro do ar externo limpo ou trocado", "type": "BOOLEAN", "required": true}, {"key": "vazao_renovacao_m3h", "label": "Vazão de ar de renovação medida (m³/h)", "type": "NUMBER", "required": false}, {"key": "ocupacao_ambiente", "label": "Ocupação do ambiente (pessoas)", "type": "NUMBER", "required": false}, {"key": "odor_umidade", "label": "Odor, mofo ou umidade aparente", "type": "SELECT", "required": true, "options": ["Não", "Sim — registrado nas observações"]}, {"key": "observacoes", "label": "Observações", "type": "TEXT", "required": false}]'::jsonb, 160)
  ) AS t(key, name, kind, description, items, ordem)
  WHERE NOT EXISTS (
    SELECT 1 FROM checklist_templates c
     WHERE c.organization_id = p_organization_id AND c.key = t.key
  )
  ORDER BY t.ordem;

  /* Unidades do PMOC, cada uma com o seu roteiro. */
  INSERT INTO pmoc_units (
    id, organization_id, key, name, description, checklist_template_id,
    sort_order, is_active, created_at, updated_at
  )
  SELECT app_uuid_v7(), p_organization_id, u.key, u.name, u.description,
         (SELECT c.id FROM checklist_templates c
           WHERE c.organization_id = p_organization_id AND c.key = u.roteiro
             AND c.deleted_at IS NULL
           ORDER BY c.version DESC LIMIT 1),
         u.ordem, true, now(), now()
  FROM (VALUES
    ('UNIDADE_CONDENSADORA', 'Unidade condensadora', 'Unidade externa do sistema split ou multi-split.', 'PMOC_CONDENSADORA', 10),
    ('UNIDADE_EVAPORADORA', 'Unidade evaporadora', 'Unidade interna: split, cassete, piso-teto ou duto.', 'PMOC_EVAPORADORA', 20),
    ('DUTOS_DIFUSORES', 'Dutos, grelhas e difusores', 'Rede de distribuição de ar do ambiente.', 'PMOC_DUTOS', 30),
    ('FAN_COIL', 'Fan-coil / climatizador', 'Unidade de tratamento de ar com água gelada ou expansão direta.', 'PMOC_FAN_COIL', 40),
    ('SELF_CONTAINED', 'Self-contained', 'Equipamento compacto com condensação a ar ou a água.', 'PMOC_SELF_CONTAINED', 50),
    ('CHILLER', 'Chiller', 'Resfriador de líquido da central de água gelada.', 'PMOC_CHILLER', 60),
    ('TORRE_RESFRIAMENTO', 'Torre de resfriamento', 'Torre da central de água gelada.', 'PMOC_TORRE', 70),
    ('QUADRO_ELETRICO', 'Quadro elétrico e comandos', 'Força e comando do sistema de climatização.', 'PMOC_QUADRO_ELETRICO', 80),
    ('RENOVACAO_AR', 'Ventilação e renovação de ar', 'Tomada de ar externo e renovação do ambiente.', 'PMOC_RENOVACAO_AR', 90)
  ) AS u(key, name, description, roteiro, ordem)
  ON CONFLICT (organization_id, key) DO NOTHING;

  /* Quadrimestral: comum em contrato de manutenção, faltava entre os ritmos. */
  INSERT INTO rvt_maintenance_types (
    id, organization_id, key, label, interval_days, interval_months,
    sort_order, created_at, updated_at
  )
  VALUES (app_uuid_v7(), p_organization_id, 'FOUR_MONTHLY', 'Quadrimestral',
          NULL, 4, 55, now(), now())
  ON CONFLICT (organization_id, key) DO NOTHING;

  /* As visitas de RVT seguem a preventiva, onde ainda não há roteiro. */
  UPDATE rvt_maintenance_types r
     SET checklist_template_id = p.id, updated_at = now()
    FROM (SELECT c.id FROM checklist_templates c
           WHERE c.organization_id = p_organization_id
             AND c.key = 'MANUTENCAO_PREVENTIVA' AND c.deleted_at IS NULL
           ORDER BY c.version DESC LIMIT 1) p
   WHERE r.organization_id = p_organization_id
     AND r.checklist_template_id IS NULL
     AND r.deleted_at IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION app_seed_hvac_catalogs(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_seed_hvac_catalogs(uuid) TO orbit_app;
