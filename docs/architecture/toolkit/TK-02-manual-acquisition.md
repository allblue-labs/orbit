# TK-02 | Aquisição manual e matriz de fontes HVAC-R

Levantamento de 17/12/2026. Complementa a [matriz original](sources.md). Os links abaixo foram localizados nas páginas oficiais ou nos resultados de pesquisa dessas páginas. Não significa que o portal ofereça download automatizado, que a edição ainda seja vigente ou que exista autorização de reprodução. P0 = piloto brasileiro e identificação; P1 = ampliação técnica; P2 = cobertura complementar. Viabilidade é técnica, não jurídica.

## O que o agente pode executar

- **P0 — [Wikidata, acesso a dados](https://www.wikidata.org/wiki/Wikidata%3AData_access/en)**: JSON estruturado [CC0](https://www.wikidata.org/wiki/Help%3AData_access), alta viabilidade. O adaptador verificou robots.txt e leu [Q1157589](https://www.wikidata.org/wiki/Special:EntityData/Q1157589.json), fabricante Daikin Industries. Aproveitar identificadores e aliases, jamais tratar como especificação OEM. Respeitar identificação do cliente e limites Wikimedia. Não copiar obras ou imagens externas vinculadas. Não é necessário obter esse arquivo manualmente.
- **P0 — [ENERGY STAR, condicionadores de ambiente](https://data.energystar.gov/Active-Specifications/ENERGY-STAR-Certified-Room-Air-Conditioners/5xn2-dv4h)**: portal estruturado, exportação CSV/JSON potencial, alta viabilidade. O agente pode conferir dicionário e preparar URLs de exportação. Antes de coletar, registrar escopo dos [termos da EPA](https://edg.epa.gov/EPA_Data_License.html), campos de terceiros, atribuição e marcas. Preservar curingas e mercado americano. Não exigir download manual se o canal de exportação for autorizado.
- **P1 — [CoolProp](https://coolprop.org/contents.html)**: biblioteca e [dados de misturas](https://github.com/CoolProp/CoolProp/blob/master/dev/mixtures/predefined_mixtures.json), código/JSON, alta viabilidade de versionamento. O agente pode conferir licença por arquivo e versão, inclusive dependências. Não presumir que licença de software cubra referências externas, REFPROP ou distribuição de tabelas derivadas. Não importado neste PR.

## O que depende do proprietário ou do titular

Solicitar a autorização e, quando o portal não oferecer canal permitido, o fornecimento original. Não baixar manualmente por rotina o que puder ser entregue por API ou URL autorizada. Para todas as linhas abaixo, **não foi confirmado direito de ingestão comercial**. Consultar o titular para documentar cada finalidade; página pública não equivale a licença.

|Prioridade e fonte oficial|Material, formato e relevância|Disponibilidade, automação e providência|
|---|---|---|
|P0 [INMETRO/PBE](https://www.gov.br/inmetro/pt-br/assuntos/regulamentacao/avaliacao-da-conformidade/programa-brasileiro-de-etiquetagem/tabelas-de-eficiencia-energetica/condicionadores-de-ar/condicionadores-de-ar.pdf/view)|Tabela brasileira de eficiência de condicionadores, PDF; pedir exportação CSV/XLSX vigente com pares de unidades.|Histórico público, média. Confirmar licença específica e metodologia com o programa. Solicitar exportação se não houver canal aberto regular.|
|P0 [LG Brasil](https://www.lg.com/br/suporte/suporte-ao-producto/manuais/) e [códigos de erro](https://www.lg.com/br/suporte/suporte-ao-producto/solucionar-problemas/help-library/cs-CT52001754-20155399553375/)|Manuais PDF e artigos HTML por modelo; falhas em climatização residencial.|Busca por modelo e suporte público, média. Solicitar ao suporte técnico tabela por placa, linha e firmware e permissão para fatos derivados e trechos.|
|P0 [Full Gauge](https://www.fullgauge.com.br/public/uploads/files/products/manual-de-produto-161-372.pdf)|Manual PDF de controlador, parâmetros e entradas; pedir também curvas NTC oficiais.|PDF público, média. Solicitar pacote PT-BR por revisão, incluindo versão do controlador e referências dos sensores.|
|P0 [Embraco](https://www.embraco.com/en/products/nt-series)|Catálogos de compressores, PDF; pedir tabela estruturada de aplicação por modelo e fluido.|Catálogo por região, média. Pedir ao fabricante recorte brasileiro, frequência e condições nominais. Não importar variantes europeias como brasileiras.|
|P1 [Copeland](https://media.copeland.com/d77c4664-49aa-4b08-b0fb-b16d00375c17/AE102-Refrigeration%20System%20Components.pdf)|Manual de componentes de refrigeração PDF e fichas específicas de compressores.|PDF indexado, média. Solicitar fichas regionais e licença dos diagramas separada dos valores técnicos.|
|P1 [BITZER](https://www.bitzer.de/shared_media/html/au-100/Resources/pdf/72057594357900811.pdf)|Documentação PDF de compressores; ampliar para linhas industriais e envelopes de operação.|PDF indexado, média. Solicitar catálogo de engenharia com escopo das séries, versões e condições de ensaio.|
|P1 [Tecumseh TSelect](https://tselect.tecumseh.com/)|Seleção de compressores, exportação de ficha ou tabela em formato a confirmar.|Ferramenta interativa, baixa. Solicitar feed ou exportação autorizada; não reproduzir banco interno ou automatizar sessão.|
|P1 [Danfoss](https://assets.danfoss.com/documents/latest/67716/AI029986431933en-US0402.pdf)|Ficha PDF de válvulas de expansão termostáticas e dispositivos por aplicação.|Link mutável, média. Solicitar edição fixa e associações por orifício, fluido e condições; registrar hash.|
|P1 [CAREL](https://www.carel.com/documents/10191/0/%2B030220655/3a7baa86-1758-45f6-b5f7-bf6d0aa97bd4?version=1.6)|Sondas passivas, PDF; pedir tabela resistência × temperatura, tolerâncias e faixa por código.|Documento versionado, média. Pedir valores tabulares, unidade e autorização de transformação.|
|P1 [Eliwell](https://www.eliwell.com/download/downloader.php?cat=prd_docs&id=1123)|Boletim PDF de controlador, referências diagnósticas e entradas de sonda.|Download parametrizado, média/baixa. Solicitar revisão atual e mapa de alarmes por firmware, sem explorar IDs sequenciais.|
|P1 [Daikin](https://daikincomfort.com/resource-center?tab=manuals)|Catálogo HTML e manuais PDF de climatização residencial e comercial.|Seletor regional, média. Solicitar correspondência de modelo local e acesso autorizado aos manuais de serviço, sem extrapolar o mercado americano.|
|P1 [Carrier](https://www.carrier.com/carrieruniversity/en/us/resources/white-papers/)|Biblioteca HTML e publicações técnicas sobre climatização comercial; pedir manuais por série.|Consulta por família, média. Solicitar diretamente documentação OEM aplicável ao Brasil, inclusive chillers.|
|P1 [Chemours Opteon](https://www.chemours.com/en/-/media/files/opteon/a2l/optxlptac-0522-printable.pdf?rev=745c0b46b0524377a315c8a9c606d238&sc_lang=en)|Tabela PDF pressão-temperatura, referência independente para refrigerantes.|PDF indexado, média. Pedir dados tabulares com ramo de saturação, composição, unidade e permissão para validação e derivados.|
|P2 [Chunghop](https://en.chunghop.com/wap/productDetail?id=247)|Controle universal K-2048E, HTML; pedir manual e matriz oficial de códigos PDF/CSV.|Página de produto, baixa. Solicitar tabela por versão e mercado; sem inferir compatibilidade por marca.|
|P1 [Vishay BCcomponents](https://www.vishay.com/docs/29049/ntcle100.pdf)|Ficha PDF NTCLE100E3; procurar curvas resistência–temperatura, tolerâncias e condições por código exato.|PDF oficial, viabilidade média. Solicitar ao titular tabelas CSV por revisão e licença de armazenamento e derivados comerciais. Não inferir equivalência com sondas de fabricantes HVAC-R.|
|P2 [TDK Electronics](https://www.tdk-electronics.tdk.com/en/3192234/products/product-catalog/film-capacitors/motor-run-and-motor-start-capacitors/search-results-deltacap-capacitors?so=%7B%22orderingCode%22%3A%22B32322%2A%22%7D)|Catálogo de capacitores de motor, HTML/fichas; pedir CSV com tolerâncias e condições elétricas.|Seletor por código, média/baixa. Solicitar feed autorizado por série; não deduzir reposições.|

## Como obter e entregar

1. Informar ao titular que o destino é um SaaS profissional multiempresa. Solicitar por escrito território, idiomas, linhas/edições abrangidas, datas, atribuição, prazo de retenção, atualizações e contato para retirada.
2. Separar autorização para download automatizado (domínios, caminhos, frequência e limites) ou entrega manual, armazenamento privado, extração de fatos, exibição comercial, trechos, embeddings e distribuição offline. Obter autorização específica por finalidade. Não enviar senhas; solicitar canal próprio se houver login, CAPTCHA ou paywall.
3. Preservar arquivo original sem edição, nome, data, URL, edição, responsável pela entrega e comprovante. Não enviar informações de clientes. Para arquivos além dos limites, pedir partição oficial ou canal compatível; não remover proteções.
4. Encaminhar à curadoria global para cadastro da fonte, direitos e política. Outro responsável aprova o escopo. Seguir o [contrato de importação](TK-02.md). A recepção não publica dados; sem autorização a etapa correspondente permanece bloqueada.

## TK-04 — ações do proprietário, por prioridade

Atualização de 17/12/2026. O [piloto](TK-04.md) já obteve os recortes EPA e Wikidata. Não solicitar downloads desses itens. O que falta é **decisão do titular ou validação técnica humana**; não é necessário transcrever, converter ou organizar planilhas.

|Prioridade e interlocutor|Pedido específico e utilidade|Canal e condição para prosseguir|
|---|---|---|
|P0 · INMETRO/PBE|Exportação IDRS de condicionadores brasileiros, unidades interna e externa, combinações certificadas, tensão, frequência e revisão. Evita transpor registros americanos para o Brasil.|Encaminhar ao responsável pelo [conjunto PBE](https://dados.gov.br/dados/conjuntos-dados/programa-brasileiro-de-etiquetagem-pbe) pedido de licença da edição e canal de obtenção automatizada. Confirmar derivados e exibição em SaaS; depois validar pares com especialista.|
|P0 · Full Gauge|[MT-512E 2HP, 05T-13888](https://www.fullgauge.com.br/public/uploads/files/products/manual-de-produto-126-108.pdf), revisões de firmware, alarmes e tabelas R/T das sondas homologadas. Não substituir uma sonda por semelhança.|Solicitar ao suporte uma matriz CSV por revisão e autorização de uso do manual e das curvas. Titular e revisor de controles.|
|P0 · Embraco|[Série NT](https://www.embraco.com/en/products/nt-series): códigos completos, refrigerantes, alimentação, envelopes com condições de ensaio e equivalências explicitamente homologadas.|Pedir à engenharia de aplicação feed ou exportação autorizada para o Brasil. Titular e especialista em compressores.|
|P1 · LG Brasil|[Códigos CH e E](https://www.lg.com/br/suporte/suporte-ao-producto/solucionar-problemas/help-library/cs-CT52001754-20155399553375/): códigos por linha, placa e firmware, incluindo restrições de segurança.|Solicitar tabela versionada e autorização para citação e fatos derivados ao pós-venda. Titular e técnico qualificado; artigo público não autoriza redistribuição.|

**Revisão do lote existente:** indicar revisor técnico independente para os pares divergentes do TK-04 e aprovar o escopo de visualização editorial antes de abrir as evidências no produto. O piloto não habilitou DISPLAY.

### Modelos para envio pelo proprietário (não enviados)

**Fabricante — autorização de conteúdo**

> Solicitamos autorização escrita para utilizar [produto, documento e edição] no Orbit, SaaS profissional multiempresa. Podem indicar separadamente se permitem armazenamento privado, extração e normalização de fatos, busca, embeddings, exibição comercial de dados e trechos e distribuição offline protegida? Informem mercados, atribuição, vigência, retenção, restrições de marca, atualização e retirada. Não assumiremos direitos não concedidos.

**Fornecedor ou organismo — canal de dados**

> Procuramos [dataset e versão] em CSV, XLSX, JSON ou API oficial para o Orbit. Vocês podem autorizar o fornecimento e indicar titular, licença, campos de terceiros, frequência e limites? Solicitamos manifestação por finalidade: aquisição automatizada, armazenamento, derivados, busca, embeddings, exibição comercial e offline. Caso não possam licenciar algum campo, indiquem o contato do titular ou uma exportação permitida.
