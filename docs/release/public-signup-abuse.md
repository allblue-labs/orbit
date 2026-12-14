# Proteção do cadastro público

O cadastro web (`POST /api/auth/register` → `POST /api/v1/identity/register`)
usa os limites de origem/conta já existentes. A API verifica o Turnstile antes
do hash de senha, da criação da organização ou do enfileiramento de e-mail.
Domínios descartáveis são verificados localmente, inclusive subdomínios. Em
ambientes com Turnstile configurado, a API também exige MX, rejeitando MX nulo
ou falha da consulta no momento do cadastro. Login e verificação/reenvio de
e-mail existente não passam por essas novas validações.

No PostgreSQL, o cadastro público consulta a chave antialias sob um lock
transacional por endereço canônico. A comparação usa minúsculas, remove a
etiqueta `+` e trata pontos e `googlemail.com` como aliases de Gmail. O e-mail
original de contato e a identidade usada para login não são reescritos. A
migration não altera nem mescla contas antigas. A nova regra vale para o
cadastro público; não altera as regras de convite, edição de perfil ou login.

## Turnstile (gratuito)

1. No painel da Cloudflare, abra **Turnstile → Add widget**. Crie um widget
   por ambiente, modo **Managed**, restrito ao hostname do cadastro (staging:
   `orbit.allblue-labs.com`; produção: `portal-orbit.com.br`). Não ative
   pre-clearance para esta integração.
2. Configure `TURNSTILE_SITE_KEY` no frontend e `TURNSTILE_SECRET_KEY` só para
   uso da API. Configure `TURNSTILE_REQUIRED=true` nos dois. O backend confere
   a ação `signup` e o hostname exato de `FRONTEND_ORIGIN`. A chave pública é
   lida em runtime; o navegador nunca recebe a chave secreta. Quando a proteção
   está marcada como obrigatória, a ausência de uma chave não libera cadastro.
3. Em staging, use o `.env` privado do Compose; em K3s, use os campos
   correspondentes no Secret `orbit-signup-turnstile` do namespace `orbit`.
   Aplique as configurações no
   mesmo rollout que a migration. Não envie chaves pelo chat nem ao Git.
4. Homologue cadastro com endereço real de teste, tentativa sem token, token
   expirado/reutilizado, domínio descartável, alias duplicado, domínio sem MX,
   confirmação/reenvio de e-mail e retomada de plano/Stripe. Chaves vazias e
   `TURNSTILE_REQUIRED=false` preservam a compatibilidade do ambiente local.

O IP opcional enviado à Cloudflare é o IP atestado pelo proxy interno. O
ingress avalia `CF-Connecting-IP` no perímetro e remove o cabeçalho antes de
propagar a origem autenticada ao BFF/API. A API não confia em `CF-Connecting-IP`
recebido diretamente de um cliente.

## Bots e exceções

- No plano gratuito, prefira **Turnstile apenas no cadastro**. O **Bot Fight
  Mode**, em **Security → Settings → Bot traffic**, atua na zona inteira e
  **não aceita WAF Skip**. Não ative na zona compartilhada com apps e webhooks
  se esses consumidores precisarem de exceções. Para reforço segmentado sem
  contratar outro produto, considere uma regra WAF/limite disponível no plano
  apenas para `POST` nos dois caminhos de cadastro acima, restrita ao host do
  Orbit; não desafie todo `/api/*`.
- Se a zona já tiver **Super Bot Fight Mode** num plano elegível, use **Security
  → WAF → Custom rules → Create rule → Skip → All Super Bot Fight Mode rules**.
  Posicione a exceção antes das regras de desafio e restrinja host, método e
  caminho. Valide primeiro `POST /api/v1/billing/webhooks/stripe` (Stripe) e
  `POST /api/v1/email/webhooks/ses-sns` (SES/SNS). Revise também os consumidores
  máquina-a-máquina em `/api/v1/corporate-admin/*` e os clientes nativos em
  `/api/v1/mobile/*` e `/api/v1/identity/*`, somente para os caminhos que
  realmente precisem de exceção. Não remova autenticação, assinatura ou demais
  regras WAF. Acompanhe **Security → Analytics → Events** durante a homologação.

## Limite desta etapa

A fila assíncrona de e-mails já usa outbox durável e worker com intervalo de
consulta, reivindicação concorrente segura e retentativas limitadas. A conta
só autentica após verificar o e-mail, mas a organização ainda é provisionada
na transação inicial. O Redis atual serve a limites e cache; migrar o cadastro
pendente para TTL de 24 h mexeria no reenvio, na deduplicação, no aceite legal,
na seleção do plano e na entrega transacional. Isso não foi feito nesta etapa.

Referências: [Turnstile Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/),
[Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)
e [Super Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/super-bot-fight-mode/).
