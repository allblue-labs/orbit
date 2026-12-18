# Domínio, autorização e segurança

## Contrato obrigatório de acesso profissional

Para cada requisição, inclusive leitura global, administração, cálculo, paginação, download, renovação, sincronização, resposta 304 e acerto no Redis, o backend deve:

1. Validar sessão profissional do Orbit e superfície permitida. Recusar acesso anônimo, visitante, consumidor do Connect, portal de cliente e Party. Não existe modo pessoal.
2. Resolver pelo contexto confiável do Orbit o usuário, a organização selecionada e o vínculo ativo. Verificar RBAC explícito para a ação, unidade e recurso aplicáveis. Não aceitar escopo declarado no corpo, somar direitos de empresas ou inferir permissão por ser administrador.
3. Consultar a decisão vigente do billing e dos entitlements existentes para essa organização. Permitir trial empresarial vigente de 15 dias **ou** assinatura ativa com a capacidade Toolkit, inclusive Essencial. O trial não depende de assinatura paga. Não iniciar contagem no primeiro uso, recriar datas, interpretar nomes de plano ou conceder carência própria. Aplicar cotas existentes quando pertinentes, também em acertos de cache, sem cobrança duplicada em reenvios idempotentes.
4. Verificar estado do recurso, release, aplicabilidade e direitos da fonte para a finalidade solicitada. Elegibilidade comercial não licencia documentos. Na consulta normal servir apenas conteúdo publicado e autorizado. Rascunhos ficam restritos à administração com permissão editorial específica.

Contrato lógico interno, não uma nova API de identidade: contexto autenticado + ação + recurso → decisão, escopo efetivo, versão de autorização e próxima expiração conhecida. Derivar a versão de mudanças confiáveis do Orbit; sem versão confiável, revalidar diretamente e não reutilizar decisões positivas. Não confiar no cliente nem no Redis para conceder acesso.

Sem autenticação: 401; vínculo, permissão ou elegibilidade negados: 403; recurso invisível: 404 indistinguível; dependência de autorização indisponível: 503 sem conteúdo. Verificar antes da leitura e novamente antes de efetivar escrita, emitir pacote ou entregar resultado assíncrono. Downloads protegidos passam por autorização, sem URL pública reutilizável.

## Mudança de elegibilidade

|Situação efetiva no Orbit|Resultado|
|---|---|
|Trial dentro da vigência, sem assinatura paga|Permitir se os demais controles passarem|
|Fim do trial com assinatura ativa elegível|Continuar pelo direito da assinatura, sem reiniciar trial|
|Fim do trial sem cobertura, suspensão efetiva, encerramento efetivo ou perda da capacidade|Negar novas operações e renovações; invalidar o escopo afetado|
|Cancelamento agendado|Seguir a vigência efetiva informada pelo billing, não antecipar nem estender o prazo|
|Vínculo removido ou permissão reduzida|Revogar somente o escopo afetado, mesmo que a empresa continue elegível|
|Reativação|Reavaliar todos os controles; não restaurar permissões antigas automaticamente|

Aplicar mudanças por tempo mesmo sem evento. Eventos de alteração aceleram invalidação, mas não substituem a verificação atual. Perda comercial bloqueia o Toolkit, não exclui medições, vínculos, evidências operacionais ou histórico legítimo. O ERP mantém suas regras próprias de acesso e retenção. Não apagar outras empresas nem retirar a release global por perda de uma assinatura. Ver [limite offline](tools.md).

## Fronteiras de dados

Separar curadoria, projeção global publicada e dados privados por organização em tabelas, privilégios, armazenamento e índices. Sem organização nula como sinal de acesso global. Consultas livres, capturas, séries, resultados privados e rascunhos pertencem à empresa; restringir também por unidade, usuário e recurso quando aplicável. Não promover esses dados a evidência global, treinamento, logs ou análises compartilhadas.

Forçar RLS nas tabelas privadas com verificações de leitura e escrita por organização e unidades autorizadas. Contexto local à transação na mesma conexão do pool; negar contexto ausente e nunca interpretar lista vazia como acesso total. Usar papéis sem propriedade das tabelas nem BYPASSRLS e chaves estrangeiras compostas por escopo. Jobs privados reabrem contexto validado do ator e alvo. Processos internos globais têm privilégios mínimos, sem acesso a dados empresariais. Administrador empresarial não recebe poder editorial global.

## Catálogo canônico proposto

Identidades UUIDv7 estáveis. Revisões imutáveis únicas por entidade e número, com antecessora, autor, registro e vigência. Preservar grafia original, nomes localizados e aliases revisados. Fusões deixam redirecionamento auditado; divisões exigem nova resolução. Releases fixam revisões e dependências completas.

- Fabricante → família → modelo → variante. Preservar designação completa, mercado, sufixo, período, variante elétrica, unidade interna/externa, controlador e firmware. Unicidade revisada por fabricante, designação, mercado e variante; colisões ficam pendentes. Usar faixas documentadas de série, nunca séries de clientes no catálogo.
- Componentes por fabricante e código, com função e quantidade por modelo. Compressores, controles universais e sensores requerem aplicabilidade comprovada. Sensores referenciam curva, tolerância e intervalo. Refrigerantes incluem designação, composição, base das frações e modelo de propriedades; associação ao equipamento exige evidência.
- Compatibilidade é dirigida entre revisões, com condições, exclusões e evidência; não é transitiva. Códigos de erro textuais dependem de fabricante, controlador, família e contexto. Relações muitos-para-muitos com sintomas localizados e procedimentos revisados. Registrar pré-requisitos, risco, qualificação, verificações ordenadas, critérios de parada e referências. Sintoma ou código não prova causa.
- Documento → edição (mercado, idioma, revisão, data, hash) → seções, páginas, tabelas e trechos. Aplicabilidade muitos-para-muitos. Valores relacionais tipados; cada campo e relação aponta para afirmações com valor e unidade originais e normalizados, condições, transformação versionada, evidência localizada e decisão de revisão. Exigir suporte autorizado vigente por afirmação e preservar divergências.

Curador prepara, revisor independente aprova e publicador ativa. Auditar ator, motivo, revisões e rastreio. Correções geram revisões novas. Ver [ciclo de publicação](sources.md).

## Futuro Copilot — somente contratos

Recuperar(consulta, idioma, revisão do modelo, filtros, limite) retorna estado, candidatos, aplicabilidade, afirmações, fonte/edição/localizador, trechos permitidos, incertezas, conflitos, release e rastreio. Calcular recebe ferramenta, versão, grandezas e revisão do conjunto de dados e devolve o [contrato determinístico](tools.md). Injetar contexto autorizado fora dos argumentos. Documentos não são comandos. Sem SQL genérico, URLs arbitrárias, atuadores ou escrita em ordens.

Classificar o maior risco entre intenção, ferramenta e evidência antes e após a recuperação. R0: referências e conversões sustentadas. R1: estimativas e contexto diagnóstico com entradas explícitas, limitações e interpretação profissional. R2: riscos elétricos, pressão, inflamáveis e proteções — apenas referência oficial aplicável e encaminhamento qualificado, sem sintetizar instruções. R3: ligações inferidas, bypass ou intervenção autônoma — negar. Risco desconhecido: negar. Pedir qualificadores ausentes, apresentar conflitos autorizados ou abster-se sem valor. Validar cada afirmação por evidência ou cálculo, auditar política e resultado. Confirmação humana não anula proibições.
