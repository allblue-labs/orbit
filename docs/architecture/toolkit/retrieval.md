# Busca, Redis e avaliação — proposta

## Caminho de leitura

Aplicar a [política profissional](domain.md) antes de qualquer consulta ao cache de conteúdo. Fixar no PostgreSQL release e versão vigente dos direitos da fonte. Separar repositórios de catálogo e dados operacionais. Não enviar consultas privadas a encoders externos.

1. Preservar identificadores, zeros e sufixos. Normalizar Unicode, caixa e separadores aprovados por fabricante em aliases indexados. B-tree para fabricante, modelo, controlador e código exatos. Não corrigir códigos curtos por similaridade. Filtrar edição, mercado, variante, firmware, vigência e direitos antes do ranking. Qualificador desconhecido não satisfaz restrição obrigatória.
2. Usar relações estruturadas para componentes, refrigerantes e faixas normalizadas. GIN com FTS em títulos, cabeçalhos e texto localizado (português, inglês e configuração simples); pg_trgm para aliases longos com ruído. Parametrizar consultas, máximo inicial de 256 caracteres e páginas de 20 itens com cursor vinculado à release e ao escopo autorizado.
3. Comparar encoder multilíngue licenciado em PT-BR, EN e ES com a busca lexical. Segmentar seções preservando cabeçalhos, páginas e aplicabilidade. Usar cosseno exato no pgvector em conjuntos filtrados pequenos; avaliar HNSW contra referência exata. Filtrar candidatos e reverificar saídas; retornar menos em vez de ampliar escopo. Combinar os 50 primeiros por canal pela soma de 1/(60 + posição), agrupar edições duplicadas e desempatar por especificidade revisada e ID estável. Identificador exato aplicável prevalece.
4. Resolver somente correspondência única revisada com qualificadores completos. Caso contrário, apresentar candidatos e solicitar sufixo, mercado ou controlador. Calibrar confiança por classe com amostra reservada e informar motivo e suporte. Cosseno não é probabilidade. Conflitos prevalecem sobre pontuação. Retornar o contrato de evidências.
5. Consumir outbox por hash do trecho, pré-processamento, digest do modelo, dimensão e métrica. Reutilizar vetores autorizados inalterados; bloquear retiradas imediatamente. Construir versões incompatíveis separadamente, verificar cobertura e qualidade, trocar encoder e índice atomicamente e preservar par anterior elegível. Em atraso ou timeout, sinalizar resposta apenas lexical.

## Redis opcional: conteúdo não concede acesso

Fluxo: sessão → vínculo, escopo e RBAC → elegibilidade e cotas do Orbit → release e direitos da fonte → cache ou consulta → validação dos IDs e resposta. Um acerto poupa recuperação, nunca a decisão comercial. Não armazenar resposta autenticada em cache HTTP compartilhado. Falha na autorização retorna 503 sem servir dados antigos, mesmo quando o Redis responde.

- Prefixo global com ACL própria: apenas projeções canônicas idênticas para todos os autorizados, IDs e consultas padronizadas sem contexto empresarial. Nunca incluir direitos do usuário, URLs de acesso ou dados de clientes.
- Prefixo privado por organização, escopo de unidades, usuário e versão das permissões e da elegibilidade. Consultas livres, resultados de OCR, resolução contextual e vetores derivados herdam o escopo privado. Nunca usar resposta global como substituta de uma falha privada.
- Incluir release, versão dos direitos da fonte, finalidade, idioma, algoritmo, filtros e página; usar hash com chave para entradas normalizadas. Não registrar texto bruto, série ou URL assinada. Revalidar IDs materializados. Sem versão confiável do escopo, não compartilhar nem reutilizar resultados privados.

TTLs iniciais: entidade 60 min, IDs de consulta 2 min, embedding de consulta 15 min, resolução 10 min, ausência legítima 15 s. Aplicar variação de ±15% antes de limitar pela validade dos direitos da fonte e, no privado, pela vigência comercial conhecida. Não guardar falhas ou negativas de autorização como ausência de conteúdo.

Mudança de vínculo, unidade, permissão, assinatura ou dados privados invalida a geração afetada. Expiração é verificada pela hora do servidor em cada requisição, mesmo se o evento atrasar. Alteração de release ou licença gira o namespace correspondente. Outbox remove entradas obsoletas e aquece IDs globais aprovados com baixa concorrência. Agrupar pedidos equivalentes localmente e usar trava Redis temporária com token e remoção condicional. Aguardar uma vez dentro do prazo e depois limitar carga.

## Falha e proteção do ERP

Timeout inicial Redis de 10 ms, sem repetição na requisição; abrir circuito após falhas recorrentes e sondar após intervalo. Suspender busca semântica e aquecimento, agrupar consultas exatas, admitir no máximo duas consultas de contingência por réplica, sem fila, com limite SQL de 100 ms. Reservar capacidade agregada do pool para o máximo de réplicas, incluindo autorização. Limitar entrada antes do banco. Excesso: 429 ou 503 com Retry-After, nunca varredura irrestrita. A contingência não relaxa a autorização.

## Avaliação proposta, não medida

Simular 100 mil variantes e 1 milhão de trechos autorizados ou sintéticos de teste, 100 empresas e distribuição desigual de unidades. Após 5 min de aquecimento, executar 15 min a 50 req/s: 60% IDs frequentes, 25% estruturadas, 15% híbridas. Repetir a frio, em pico de 2×, durante indexação e falha do Redis, com carga fixa do ERP. Medir da entrada à serialização, incluindo autorização comercial. p95 normal ≤100/300/1.500 ms respectivamente; erros <1%.

Medir p99, acertos e falhas por classe, expulsões, espera por trava, rejeições por versão, vazão de contingência, descartes, espera no pool, CPU, I/O e regressão de p95 do ERP (≤10% inclusive na falha). Reportar disponibilidade degradada em separado. Testar cache aquecido com trial vencido, suspensão, troca de organização, revogação de RBAC e atraso de eventos: zero respostas indevidas.

1 milhão × 768 coordenadas float32 exigem 3,07 GB antes de linhas, grafo, WAL e versões simultâneas. Verificar extensões, restauração, planos, memória, disco, concorrência do encoder e espera em ambiente isolado comparável. Manter modo lexical se faltar capacidade.

Reservar ≥500 consultas avaliadas por especialistas por idioma, sufixo raro, OCR, sintomas, conflitos e ausência de resposta, separando famílias do ajuste. Exigir top-1 exato único ≥99%, Recall@10 ≥90%, nDCG@10 ≥0,80, ganho em paráfrases sem regressão exata e abstenção correta ≥95% nos casos sem resposta. Evidências em 100% das afirmações e zero vazamentos, conteúdo retirado ou resposta perigosa sem sustentação. Reportar recortes e intervalos de confiança; revisar cada falha de segurança.
