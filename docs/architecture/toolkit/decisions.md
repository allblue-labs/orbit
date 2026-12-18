# Decisões compartilhadas e pendências

## Resolvido por produto

- O Orbit responde por identidade profissional, vínculo empresarial, RBAC, billing e entitlements. Trial empresarial vigente de 15 dias ou assinatura ativa elegível, incluindo Essencial. A [política central](domain.md) é obrigatória em toda API. Sem acesso público, Party, visitante, conta de consumidor ou identidade paralela.
- **TK-01 não depende da implementação de Party, de sessões ou de entregas de identidade do Connect.** A coordenação com Connect limita-se aos recursos compartilhados afetados. Não há mudança no Nexus.
- Catálogo global compartilhado não significa endpoint público. Dados operacionais permanecem na organização após perda comercial. O bloqueio de uso não é uma instrução de exclusão.

## Coordenação técnica ainda necessária

As propostas abaixo não representam aprovação de infraestrutura nem confirmação de contratos implementados.

|Etapa e responsáveis|Verificação e evidência esperada|Enquanto pendente|
|---|---|---|
|TK-01 · Orbit, produto e billing|Confirmar fonte de vigência efetiva, capacidade no Essencial, trial, cotas, suspensão e encerramento. Exercitar transição trial → assinatura, perda de vínculo e troca de empresa.|Sem decisão confiável, negar exposição; não construir billing alternativo.|
|TK-01 · banco e Connect|Conferir pontualmente base de integração, alterações concorrentes no Prisma, ordem das migrations, UUIDv7, papéis e contexto RLS. Validar ordem conjunta em banco isolado com pool sem bypass.|Não reservar número unilateralmente; interromper somente a etapa divergente.|
|TK-02 · plataforma e Connect|Coordenar filas, papel global, concorrência, ACLs de storage, retenção, uploads e retentativas. Provar isolamento do worker.|Aquisição desativada.|
|TK-04 · direitos e engenharia|Registrar licenças por finalidade, mercados, revisores e responsável por retirada.|Não distribuir acervo ou derivados sem autorização.|
|TK-05 · infraestrutura e Connect|Coordenar PostgreSQL 17 com PostGIS, pgvector e pg_trgm, imagem, restauração, limites do pool, Redis, ACLs, memória e capacidade do encoder. Medir falha de cache.|Não substituir imagem isoladamente. Busca básica sem dependência vetorial; desligar cache se isolamento falhar.|
|TK-06/07 · engenharia, produto e privacidade|Aprovar tolerâncias, fluidos, gestão de chaves, prazo máximo offline, risco de revogação tardia e retenção de capturas.|Sem prazo aprovado ou limite comercial confiável, não emitir pacote. Excluir recursos não validados.|
|TK-08 · operações e Connect|Compatibilizar eventos, conflitos de sincronização, vínculo de ativo e histórico imutável onde compartilhados. Trocar exemplos versionados.|Somente leitura até validar repetição e revogação.|

Registrar responsável, data, versão do contrato e evidência de reversão em cada decisão futura. O preflight do TK-01 é direcionado a essas interfaces, não uma nova auditoria completa.
