-- Laudo da avaliação de qualidade do ar.
--
-- A avaliação passa a apontar para o documento (execução de artefato do
-- template oficial "Relatório de Análise da Qualidade do Ar") emitido a partir
-- dela. Um laudo por avaliação: a coluna é única, e emitir de novo reabre o
-- mesmo documento. Se o documento for apagado, a avaliação volta a não ter
-- laudo — a avaliação em si não muda.
--
-- O gatilho de imutabilidade da avaliação não olha esta coluna: apontar o
-- laudo é o único vínculo que nasce depois do registro.
ALTER TABLE pmoc_air_quality_assessments
  ADD COLUMN report_artifact_execution_id UUID;

ALTER TABLE pmoc_air_quality_assessments
  ADD CONSTRAINT pmoc_air_quality_assessments_report_key UNIQUE (report_artifact_execution_id);

ALTER TABLE pmoc_air_quality_assessments
  ADD CONSTRAINT pmoc_air_quality_assessments_report_fkey
  FOREIGN KEY (report_artifact_execution_id) REFERENCES artifact_executions(id)
  ON DELETE SET NULL ON UPDATE CASCADE;
