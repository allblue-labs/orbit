# PMOC — auditoria regulatória (revisão sobre `staging` 229bbd58)

Diagnóstico refeito a partir do código, do schema e dos testes em 05/12/2026,
depois de três correções já integradas:

- `07a94c77`: resultado do roteiro e data real da manutenção;
- `90f425b0`: documentação da instalação e dos ambientes;
- `af2dd08b`: responsabilidade e aprovação técnica explícita do relatório.

## Fontes e situação de cada uma

| Fonte | Situação verificada | Como o Orbit deve tratar |
|---|---|---|
| Lei nº 13.589/2018 (Planalto) | Vigente. Art. 1º obriga o PMOC; art. 3º exige parâmetros de qualidade do ar; o parágrafo único remete à RE nº 9/2003 "e posteriores alterações" e às normas da ABNT. A lei não define a figura do responsável técnico. | Base legal do módulo. |
| Portaria GM/MS nº 3.523/1998 (Saúde Legis) | Publicada sem nota de revogação. Art. 6º: RT habilitado acima de 60.000 BTU/h (5 TR); PMOC disponível no imóvel, com atividades, periodicidade, recomendações de falha/emergência (a), execução contínua (b), registro da execução (c) e divulgação dos resultados aos ocupantes (d). O Anexo I oficial (PDF) traz identificação do ambiente, do proprietário/locatário/preposto, do RT com registro e ART, e a relação dos ambientes (atividade, ocupantes fixos e flutuantes, área, carga térmica), com nota para anexar o projeto de instalação. | Requisitos de conteúdo do plano e da execução. |
| Resolução Anvisa RE nº 9/2003 | **Revogada** pelo art. 3º, XI, da RDC nº 886, de 10/07/2024 (DOU 12/07/2024, retificada em 25/07/2024). A RDC não indica norma substituta. Confirmado em espelho da legislação (Datalegis); a página do DOU não respondeu no momento da consulta. | **Referência histórica.** Nenhum limite dela pode ser apresentado como vigente. |
| ABNT NBR 17037 (QAI em ambientes não residenciais climatizados — padrões referenciais) | Citada pelo setor como referência técnica atual após a revogação da RE 9. Edição, emendas e valores **não confirmados** em fonte oficial (catálogo da ABNT inacessível na consulta). | Pode ser indicada pelo RT como referência de uma medição, com edição informada por ele. O Orbit não codifica valores dela. |

Consequência para o produto: o Orbit **não embute limites nem periodicidades
de qualidade do ar**. Todo limite usado numa comparação é informado pelo
responsável técnico, com a referência técnica (norma, edição, item) que o
sustenta, e fica registrado com autor e data.

## Matriz de conformidade

Legenda: **Atende**, **Parcial**, **Lacuna**. "Controle" marca o que não é
texto literal da norma, mas é necessário para que o registro exigido seja
confiável (auditoria, responsabilidade do RT).

| # | Requisito (fonte) | Evidência no Orbit | Lacuna | Critério de aceite | Situação |
|---|---|---|---|---|---|
| R1 | PMOC para ambientes de uso público e coletivo climatizados (Lei, art. 1º) | `PmocPlan`, ciclos e execuções por equipamento | — | — | Atende |
| R2 | Identificação do ambiente/estabelecimento (Anexo I, item 1) | `technicalDocumentation.establishmentName`, `serviceLocation`; impresso em `pmoc-plan.document.ts` | — | — | Atende |
| R3 | Proprietário, locatário ou preposto (Anexo I, item 2) | `technicalDocumentation.customerRole` + cliente do plano | — | — | Atende |
| R4 | RT habilitado, registro no conselho e ART (Portaria, art. 6º; Anexo I, item 3) | `responsibilityRecord` (ART/TRT, CREA/CRT/CFT), `technicalResponsibleUserId`, aprovação explícita com hash do snapshot (`af2dd08b`) | — | — | Atende |
| R5 | Relação dos ambientes com atividade, ocupantes, área e carga térmica (Anexo I, item 4) | `technicalDocumentation.environments` (`90f425b0`) | Ambientes sem identificador estável: nenhum outro registro consegue apontar para um ambiente de forma rastreável | Cada ambiente tem `id` estável, preservado em edições Web e Flutter; planos legados recebem ids sem perder dados | **Atendido** (L1) |
| R6 | Parâmetros de qualidade do ar, com poluentes, tolerâncias e métodos de controle (Lei, art. 3º) | Template genérico `ORBIT_QUALIDADE_AR` (um valor por parâmetro, local em texto livre) | Medição sem vínculo com plano, instalação ou ambiente; sem método, laboratório, ponto de coleta ou responsável pela coleta; sem anexo do laudo; sem acompanhamento de ação corretiva | Ver critérios C1–C7 abaixo | **Atendido** (L2, ver "Situação da L2") |
| R7 | Referência técnica dos limites (Lei, art. 3º, parágrafo único) | `air-quality-limits.ts` aplica limites fixos da RE 9/2003 e imprime "Dentro/Acima do VMR" | Norma revogada apresentada como referência vigente; limites não definidos pelo RT | O relatório só compara com limite informado pelo RT, com referência registrada; a RE 9/2003 aparece apenas como referência histórica | **Atendido** (L2a) |
| R8 | Atividades e periodicidade (Portaria, art. 6º, a) | Roteiro (`procedure`) por grupo + periodicidade única do plano (`frequencyAmount/Unit`) | Toda atividade e todo equipamento seguem a mesma cadência; não há como registrar "filtro mensal, limpeza de bandeja trimestral" | Periodicidade por atividade e, quando necessário, por equipamento, definida pelo RT; ciclos e vencimentos refletem a menor cadência devida; planos legados mantêm a periodicidade única | **Atendido** (L3, ver "Situação da L3") |
| R9 | Recomendações para falhas e emergências (Portaria, art. 6º, a) | `technicalDocumentation.emergencyProcedures`, impresso no plano | — | — | Atende |
| R10 | Execução contínua e registro da execução (Portaria, art. 6º, b e c) | `PmocEquipmentExecution`, `performedAt`, resultado do roteiro (`07a94c77`), evidências | — | — | Atende |
| R11 | Aprovação técnica com correção (Controle; Portaria, art. 9º, responsabilidade do RT) | Só `artifact/approve`; estado `UNDER_REVIEW` → `APPROVED` | O RT não consegue devolver o relatório para correção; não há histórico de revisões | O RT devolve com motivo; o técnico corrige; cada rodada fica registrada (autor, data, motivo, hash); PDFs já emitidos não mudam | **Atendido** (L4, ver "Situação da L4") |
| R12 | PMOC disponível para fiscalização (Portaria, art. 6º, a) | Exportação `PMOC_DOSSIER`: ZIP por plano (instalação) e período, com plano, relatórios emitidos (PDF original conferido pelo hash), qualidade do ar, ações corretivas, devoluções, índice SHA-256 e LEIA-ME de pendências | — | Exportação assíncrona por plano/instalação e intervalo de datas, com índice e hashes, respeitando unidade e organização | **Atendido** (L5, ver "Situação da L5") |
| R13 | Divulgação dos resultados aos ocupantes (Portaria, art. 6º, d) | Documentos PMOC no portal do cliente (contratante) | Não há peça de divulgação aos ocupantes (aviso afixável) | — | Parcial (melhoria M1) |
| R14 | Anexar o projeto de instalação (Anexo I, nota do item 4) | `installationProjectReference` (texto) | Projeto não é anexado como arquivo | — | Parcial (melhoria M2) |
| R15 | Limiar de 60.000 BTU/h para exigir RT (Portaria, art. 6º) | Capacidade em JSON livre do equipamento (`capacidadeDeclarada`) | Sem soma da capacidade nem alerta | — | Parcial (melhoria M3) |
| R16 | Isolamento entre organizações e unidades (Controle) | RLS forçado por `organization_id` e `business_unit_id` nas tabelas PMOC | — | Toda tabela nova repete o padrão e tem prova E2E entre tenants | Atende |

## Critérios de aceite — qualidade do ar interior (L1, L2, L2a)

- **C1 — Vínculo.** Cada avaliação pertence a um plano PMOC (instalação) e
  cada medição a um ambiente cadastrado (id estável + nome congelado).
- **C2 — Coleta.** Data e hora da coleta, responsável pela coleta (usuário do
  Orbit ou terceiro identificado), laboratório e número do laudo quando houver.
- **C3 — Rastreabilidade técnica.** Toda medição tem parâmetro, valor, unidade
  e método. Limite só existe se o RT informar valor e referência técnica; o
  registro guarda quem definiu e quando.
- **C4 — Resultado.** Comparação aritmética apenas quando há limite informado:
  "dentro", "fora" ou "sem referência". Nunca "conforme": o parecer é do RT.
- **C5 — Anexos privados.** Laudo e fotos no storage privado do tenant, servidos
  só por URL assinada, sob RLS de organização e unidade.
- **C6 — Ação corretiva.** Resultado fora da referência abre ação corretiva com
  descrição, responsável e prazo; a ação só é encerrada com registro de
  resolução, e pode apontar a nova avaliação que comprovou a correção.
- **C7 — Preservação.** Avaliações não são apagadas (anulação com motivo);
  trilha em `AuditLog`; planos legados e PDFs emitidos não mudam.

### Situação da L2 (2026-12-05)

Implementada em quatro tabelas sob RLS forçado
(`pmoc_air_quality_assessments`, `_measurements`, `_attachments`,
`_corrective_actions`), com o resultado como coluna gerada a partir do limite
do RT e gatilhos de imutabilidade para valores medidos e avaliações anuladas.

| Critério | Onde está |
| --- | --- |
| C1 | `plan_id` com FK composta (organização, unidade); `environment_id` validado contra `technicalDocumentation.environments[].id`, nome congelado em `environment_name` |
| C2 | `collected_at` (não aceita futuro), `collector_user_id` (membro da organização) ou `collector_name`, laboratório, acreditação, nº do laudo |
| C3 | parâmetro, valor `DECIMAL(14,4)`, unidade e método obrigatórios; limite só com valor + referência, `limit_defined_by_id/at`; só o RT atual do plano declara (`PMOC_AIR_QUALITY_LIMIT_FORBIDDEN`) |
| C4 | `outcome` gerado no banco: `WITHIN` / `OUTSIDE` / `NO_REFERENCE`; a tela diz "dentro/fora da referência", nunca "conforme" |
| C5 | storage privado (namespace `attachment`), tipo detectado pelos bytes, URL assinada; RLS por organização e unidade |
| C6 | ação com descrição, responsável (membro), prazo e `overdue`; encerramento exige resolução e aceita só comprovação posterior do mesmo plano |
| C7 | sem DELETE para `orbit_app` (retirado em `provision-database-roles.ts`, que concede DELETE em todas as tabelas a cada deploy e só o retira das listadas); anulação com motivo, final; `AuditLog` `PMOC_AIR_QUALITY_*` no plano; nenhuma alteração em planos ou PDFs existentes |

Web: aba "Qualidade do ar" no plano (registro, limites do RT, ações,
anulação, anexos). Flutter (app do proprietário): leitura das coletas e
medições a partir das ações do plano.

### Situação da L3 (2026-12-05)

Modelo: a periodicidade do plano é o **ciclo** (a menor cadência). O RT diz
que uma atividade do roteiro vale "a cada N ciclos" (1–60), no plano todo ou
num equipamento (o equipamento prevalece), sempre com fundamento técnico.
O Orbit não sugere N nem impõe valores: sem definição, a atividade vale em
todo ciclo, como antes.

| Critério | Onde está |
| --- | --- |
| Definição rastreável | tabela `pmoc_activity_frequencies` (RLS forçado por organização e unidade; FK composta com o plano e com a cobertura do mesmo plano); `technical_basis` obrigatório; `defined_by_id`; só o RT atual do plano (`PMOC_ACTIVITY_FREQUENCY_FORBIDDEN`); atividade e equipamento validados contra o roteiro e a cobertura atuais |
| Histórico | redefinir revoga a vigente e grava outra; revogar volta ao padrão; gatilho impede alterar uma regra além da revogação; sem DELETE para `orbit_app` (via lista do `provision-database-roles.ts`); `AuditLog` `PMOC_ACTIVITY_FREQUENCY_DEFINED/REVOKED` no plano |
| Decisão por atendimento | ao iniciar a execução do equipamento, a atividade é exigida se nunca foi realizada (`PERFORMED`, ou resposta legada `true`) em execução concluída do mesmo equipamento no plano, ou se a distância em ciclos ≥ N; a decisão fica congelada em `pmoc_equipment_executions.procedure_schedule` e o snapshot do roteiro contém só as exigidas |
| Legado | sem regras, `procedure_schedule` fica nulo e o snapshot é o roteiro completo; execuções e PDFs já emitidos não mudam; mudar regras não altera atendimentos em andamento |
| Relatório | PDF da execução ganha a seção "Atividades não exigidas nesta execução" (periodicidade, fundamento, último ciclo, ciclo de retorno) |

Web: aba "Periodicidade" no plano (definição e revogação pelo RT, histórico,
regras de atividades que saíram do roteiro) e, no atendimento, a lista
"Não exigidas neste ciclo". Flutter (app de campo): mesma lista no roteiro.

Pendências: os renderizadores HTML/DOCX da execução ainda não mostram a seção
de atividades adiadas; o PDF do plano não lista as periodicidades; o app do
proprietário não lê a aba de periodicidade; a geração de ciclos continua
usando só a cadência do plano (o RT deve configurar o plano na menor
cadência).

### Situação da L4 (2026-12-05)

Modelo: a devolução só existe **antes** da aprovação (relatório em
`UNDER_REVIEW`). A execução do equipamento continua `COMPLETED` durante a
correção — o ciclo e o vencimento já foram decididos e não mudam.

| Critério | Onde está |
| --- | --- |
| Devolução pelo RT | `POST /pmoc/equipment-executions/:id/artifact/return` (motivo ≥ 10 caracteres); só o RT do snapshot da execução, ainda habilitado (`PMOC_TECHNICAL_REVIEW_FORBIDDEN`); só em `UNDER_REVIEW` (`PMOC_REPORT_NOT_UNDER_REVIEW`). O artefato vira `RETURNED`, estado terminal que nunca emite PDF (`PMOC_REPORT_RETURNED`) |
| Correção | `PATCH /pmoc/equipment-executions/:id/correction`: resultados do roteiro congelado e observação; só o técnico escalado ou o proprietário (`PMOC_REPORT_CORRECTION_FORBIDDEN`); só com devolução aberta (`PMOC_REPORT_NOT_RETURNED`); correção sem mudança é recusada (`PMOC_REPORT_CORRECTION_EMPTY`). Cada correção grava antes → depois, autor e data |
| Reenvio | `POST .../artifact/resubmit` com resposta ao RT: novo artefato (código `-R2`, `-R3`…), novo snapshot, de novo em `UNDER_REVIEW` e na fila do RT |
| Histórico | tabela `pmoc_report_returns` (RLS forçado; FKs para plano, execução e as duas revisões; gatilho: devolução não muda, correções só se acumulam enquanto aberta); sem DELETE para o runtime; `AuditLog` `PMOC_REPORT_RETURNED/CORRECTED/RESUBMITTED`. A revisão devolvida mantém o snapshot e o hash que o RT leu |
| Leitura | `GET .../artifact/revisions` (histórico) e `.../revisions/:artifactId/preview` (PDF de cada revisão, marcado "sem validade" quando devolvida); `GET /pmoc/report-returns/mine` (fila do técnico); a execução traz `reportReturn` |
| Documento | o PDF da revisão reenviada imprime "Histórico de revisões — esta é a revisão N": motivo, correções (antes → depois) e resposta |

Web: "Devolver para correção" ao lado de "Aprovar relatório"; aviso, correção
e reenvio na linha do equipamento; histórico com download de cada revisão.
Flutter (app de campo): devolução na revisão técnica do RT; lista
"Relatórios devolvidos para correção" com formulário de correção e reenvio.

Pendências: relatório já **aprovado** não pode ser devolvido (exigiria nova
emissão com cancelamento do PDF anterior); data real da manutenção e
evidências não são corrigíveis (mudar a data recalcularia o vencimento do
plano); o aceite do cliente continua anexado à revisão corrigida, que declara
no histórico o que mudou depois dele; não há notificação push/e-mail da
devolução (o técnico vê a fila no app e na Web); renderizadores HTML/DOCX não
mostram o histórico.

### Situação da L5 (2026-12-05)

Modelo: o dossiê **não cria documento com valor técnico**. Empacota o que já
foi emitido e declara, no LEIA-ME, o que falta. A instalação é o plano (um
endereço de atendimento por plano). O período é de dias locais no fuso da
unidade, com o fim incluído.

| Critério | Onde está |
| --- | --- |
| Pedido | `POST /pmoc/plans/:id/dossier/exports` `{from, to}` (`pmoc.read`, 202). O plano é conferido pelo RLS de quem pede (outra organização ou unidade: 404). O período precisa de datas reais, início ≤ fim, fim até hoje no fuso da unidade e no máximo 5 anos (`PMOC_DOSSIER_PERIOD_INVALID`). O pedido vai para a trilha do plano (`AuditLog` `PMOC_DOSSIER_REQUESTED`, com período e exportação) |
| Geração | worker de documentos, sob o RLS do job (kind `PMOC_DOSSIER`). Acompanhamento e download pela mesma `GET /document-exports/:id`, com URL assinada de 300 s |
| Conteúdo | `plano/` (documento atual do plano); `ciclos.csv` (vencimento no período); `execucoes.csv` (manutenções concluídas no período: técnico, situação do relatório, aprovação do RT, SHA-256, atividades não realizadas ou não aplicáveis); `relatorios/` (o PDF emitido ativo de cada execução); `qualidade-do-ar/medicoes.csv`, `acoes-corretivas.csv` e `anexos/` (laudos); `revisoes.csv` (devoluções da L4, com correções e resposta); `indice.csv` (arquivo, bytes, SHA-256); `LEIA-ME.txt` |
| Integridade | cada arquivo armazenado é relido e conferido contra o SHA-256 gravado na emissão. Um arquivo divergente ou indisponível **não entra** e vira pendência no LEIA-ME |
| Pendências declaradas | manutenção sem relatório emitido (e a situação dele); ciclo vencido em aberto; ação corretiva aberta; devolução não reenviada; anexo indisponível; plano sem RT |
| Limites | 150 MB e 2.000 arquivos por pacote (`PMOC_DOSSIER_TOO_LARGE`, mostrado como "peça um período menor"). O ZIP é gerado sem dependência nova (`utils/zip-archive.ts`, deflate para texto, sem recompressão de PDF/imagem). Os CSV usam `;` e UTF-8 com BOM e neutralizam fórmulas (`=`, `+`, `-`, `@`) |
| Banco | migration `20261205160000_pmoc_dossier_export_kind` só amplia o CHECK de `document_exports.kind`. Nenhuma tabela nova e nenhum dado alterado |

Web: botão "Dossiê para fiscalização" nas ações do plano (mesma permissão do
contrato). O período vem pré-preenchido com os últimos 12 meses, as regras de
data são validadas na tela e a espera vai até 5 min. Flutter: o mesmo botão na
tela do plano (`pmoc.read`) pede o período, acompanha a geração e abre o
"Salvar como" do sistema com o ZIP.

Pendências:
- O documento do plano no pacote é o **atual**, gerado na hora. Versões
  anteriores do contrato não são guardadas pelo produto.
- O job de documentos tem limite de 120 s. Um período muito grande, com
  muitos anexos, pode estourar esse tempo e cair em falha depois das novas
  tentativas.
- Execuções canceladas e ordens de serviço avulsas fora do PMOC não entram.
- Não há assinatura digital do pacote. O índice SHA-256 serve de conferência,
  não de prova de autoria.

## Melhorias de produto (fora da conformidade estrita)

- **M1** — aviso de divulgação aos ocupantes gerado a partir do último ciclo
  e da última avaliação de QAI.
- **M2** — anexo do projeto de instalação ao plano (arquivo privado).
- **M3** — soma da capacidade instalada e alerta quando passar de 60.000 BTU/h
  sem RT definido.
- **M4** — itens sugeridos de roteiro para o art. 5º da Portaria (filtros G1
  na tomada de ar externo, renovação mínima, produtos registrados), sempre
  editáveis pelo RT.
- **M5** — painel de ações corretivas de QAI vencidas por unidade.

## Ordem de correção

1. L2a — parar de apresentar a RE 9/2003 como referência vigente.
2. L1 — id estável dos ambientes (pré-requisito do vínculo das medições).
3. L2 — avaliações de qualidade do ar: API, Web e Flutter.
4. L3 — periodicidade por atividade/equipamento.
5. L4 — devolução para correção com histórico de revisões.
6. L5 — dossiê por instalação e período (feito).
