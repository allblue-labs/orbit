# Publicação nas lojas (Google Play e App Store)

Os apps das lojas usam **produção**: API `https://portal-orbit.com.br/api/v1`,
push em produção e etiquetas de QR de `portal-orbit.com.br`. O staging
(`orbit.allblue-labs.com`) fica só para instalação local.

## App de staging no iPhone (ao lado do app da loja)

`make install-staging-ios` (com o iPhone conectado por cabo e
`config/staging.json`) instala o **Orbit Staging**
(`com.allbluelabs.orbit.staging`, API de staging), que convive com o **Orbit**
da loja no mesmo aparelho. Sem
`~/allblue-releases/mobile/staging/GoogleService-Info.plist` (app iOS
`com.allbluelabs.orbit.staging` cadastrado no Firebase), ele instala sem push.
O build de loja apaga a variante local e sempre usa `com.allbluelabs.orbit`.

| Plataforma | Identificador | Artefato |
|---|---|---|
| Android | `com.allbluelabs.orbit` | AAB assinado com a chave de upload |
| iOS | `com.allbluelabs.orbit` (time `MVG8JZQV84`) | IPA para a App Store |

## 1. Preparação (uma vez por máquina)

Crie a pasta privada (fora de qualquer repositório) e copie para ela os
arquivos que nunca vão para o Git:

```sh
install -d -m 700 ~/allblue-releases/mobile
cp mobile/android/app/google-services.json    ~/allblue-releases/mobile/
cp mobile/ios/Runner/GoogleService-Info.plist ~/allblue-releases/mobile/
cp mobile/android/key.properties              ~/allblue-releases/mobile/
chmod 600 ~/allblue-releases/mobile/*
```

`key.properties` aponta (caminho absoluto em `storeFile`) para a chave de
upload Android (veja `android-store-release.md`). Guarde a chave e as senhas
em backup seguro.

No Xcode, em **Settings → Accounts**, a conta da Apple Developer do time
`MVG8JZQV84` precisa estar conectada: a build cria/usa o certificado
**Apple Distribution** e o perfil da App Store automaticamente.

## 2. Gerar os apps

Sempre a partir da `main` publicada (checkout de release):

```sh
cd ~/allblue-releases/orbit-main && git pull --ff-only
cd mobile && make build-store
```

O script (`tool/build-store.sh`) recusa outra branch, árvore suja ou HEAD
diferente da `main` publicada. Antes de cada novo envio às lojas, aumente o
número após `+` em `version:` do `pubspec.yaml` (ex.: `1.0.0+2`).

Resultado em `~/allblue-releases/out/mobile-<versão>-<commit>/`:

| Arquivo | Para quê |
|---|---|
| `orbit-<versão>.aab` | Enviar ao Google Play Console |
| `Orbit-<versão>.ipa` | Enviar ao App Store Connect (app Transporter) |
| `Runner-<versão>.xcarchive.zip` | Alternativa: abrir no Xcode Organizer e enviar por lá |
| `simbolos/android`, `simbolos/ios`, `android-mapping.txt` | Guardar: traduzem rastros de erro do código ofuscado |
| `SHA256SUMS` | Conferência dos artefatos |

## 3. Google Play Console

1. Crie o app (**Orbit**, português do Brasil, app gratuito).
2. **Testes → Teste interno → Criar versão**: envie `orbit-<versão>.aab`.
   Aceite a **Assinatura de apps do Google Play** (o Google guarda a chave de
   assinatura; a sua é só a de upload).
3. **Conteúdo do app**:
   - Política de privacidade: `https://portal-orbit.com.br/legal/privacidade`
   - Acesso ao app: o app exige login; informe uma conta de teste de produção
     (empresa de demonstração) com usuário e senha para a revisão.
   - Anúncios: não. Público-alvo: maiores de 18 (uso profissional).
   - Segurança dos dados: dados coletados para funcionalidade do app,
     vinculados à conta, sem compartilhamento para publicidade e com
     criptografia em trânsito — nome, e-mail, localização precisa (registro do
     atendimento), fotos (evidências), outros conteúdos (assinaturas, notas),
     IDs do dispositivo (push) e diagnósticos de falha.
   - Exclusão de conta: as contas são criadas pela empresa no portal web, não
     no app; a exclusão é feita pelo administrador da empresa ou pelo e-mail
     de privacidade da política.
4. **Assinatura de apps** (Configuração → Integridade do app): copie a
   impressão digital **SHA-256 do certificado de assinatura do app** e
   configure-a em produção (`ORBIT_ANDROID_APP_LINK_SHA256`, Secret
   `orbit/orbit-external`) para publicar `/.well-known/assetlinks.json` — sem
   ela, as etiquetas de QR abrem no navegador em vez do app.
5. Teste o app instalado pelo Play (teste interno) e promova para produção.

## 4. App Store Connect

1. **Apps → +** → Novo app: plataforma iOS, nome **Orbit**, idioma português
   (Brasil), Bundle ID `com.allbluelabs.orbit`, SKU (ex.: `orbit-ios`).
2. Envie `Orbit-<versão>.ipa` com o app **Transporter** (Mac App Store) ou o
   `.xcarchive` pelo Xcode Organizer → Distribute App → App Store Connect.
3. Após o processamento, a build aparece em **TestFlight**. A declaração de
   criptografia já vai no app (`ITSAppUsesNonExemptEncryption = NO`).
4. **Privacidade do app**: URL `https://portal-orbit.com.br/legal/privacidade`.
   Coleta de dados — os mesmos tipos do manifesto `ios/Runner/PrivacyInfo.xcprivacy`
   (nome, e-mail, localização precisa, fotos, outro conteúdo do usuário, ID do
   dispositivo, dados de falha), todos para funcionalidade do app, sem rastreamento.
5. **Revisão do app**: informe a conta de teste de produção e explique que o
   app é a ferramenta do técnico de campo; contas são criadas pela empresa
   no portal web (por isso não há cadastro nem exclusão de conta no app).
6. Capturas de tela: iPhone 6,9" e 6,5" (e iPad 13", se mantido o suporte a iPad).

## 5. Etiquetas de QR (App Links / Universal Links)

`portal-orbit.com.br` publica:

- `/.well-known/apple-app-site-association` — já ativo
  (`MVG8JZQV84.com.allbluelabs.orbit`, caminho `/q/*`).
- `/.well-known/assetlinks.json` — ativo após o passo 3.4.

O app de loja só abre etiquetas de `portal-orbit.com.br`; a instalação local de
staging só abre as de `orbit.allblue-labs.com`.
