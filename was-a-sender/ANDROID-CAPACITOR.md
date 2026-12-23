# Was a Sender Mobile — Android / Capacitor

## Identidade e estrutura

- Nome exibido: **Was a Sender Mobile**.
- `appId`: `com.wasasender.mobile` (package name Android válido; um appId não pode conter espaços).
- `capacitor.config.json` usa `webDir: "www"` e esquema local HTTPS (`https://localhost`).
- `index.html` na raiz permanece como preview/cópia canônica. `npm run web:copy` sincroniza o conteúdo para `www/index.html` antes de `cap sync`.
- O WebView do Capacitor usa armazenamento persistente normal. `was_lic`, as configurações e o estado da interface ficam no `localStorage` entre fechamentos/reaberturas; limpar dados do app ou desinstalá-lo remove esse armazenamento.

## Requisitos de desenvolvimento

- Node.js 22 ou superior e npm.
- JDK 21 (recomendado para este projeto Capacitor) e Android SDK com a plataforma/build-tools exigidas pelo Android Gradle Plugin gerado.
- Android Studio opcional para edição/emulador; o wrapper Gradle está no projeto `android/`.
- Defina `JAVA_HOME` e `ANDROID_SDK_ROOT` (ou `ANDROID_HOME`) para o JDK e SDK locais.

## Inicializar/sincronizar

A plataforma Android já fica em `android/` após a inicialização. Para recriar a plataforma em um checkout novo, primeiro instale dependências e depois execute `npm run cap:add:android` **somente se `android/` ainda não existir**.

```sh
npm ci
npm run cap:sync
```

`cap:sync` copia novamente o preview canônico para `www/index.html` e roda `cap sync android`.

## APK de debug

```sh
npm ci
npm run android:debug
```

Equivalente direto, após atualizar os assets:

```sh
npm run web:copy
npx cap sync android
cd android
./gradlew assembleDebug
```

Saída padrão: `android/app/build/outputs/apk/debug/app-debug.apk`.

Para instalar em um aparelho conectado com ADB: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.

## Build no GitHub Actions e download

`.github/workflows/was-a-sender.yml` (na raiz do repositório) roda os testes, confere manifest, licença e hashes, compila o APK de debug e publica no release `was-a-sender-teste`:

https://github.com/edinhoms97-creator/SMART-AI.Inc/releases/download/was-a-sender-teste/was-a-sender.apk

O APK usa a chave de teste `android/app/debug.keystore`, igual em todos os builds, para atualizar por cima do anterior. O release antigo `was-mobile-v1.0.0` foi assinado com outra chave: desinstale-o antes de instalar este.

## Release e assinatura

`npm run android:release` chama `assembleRelease`; sem configuração de assinatura, o Gradle pode produzir um APK release não assinado, que não é distribuível. Para assinar:

1. Crie um keystore privado fora do Git, por exemplo com `keytool -genkeypair -v -keystore "$HOME/was-a-sender-mobile-release.jks" -alias was-a-sender-mobile -keyalg RSA -keysize 2048 -validity 10000`.
2. Copie `android/keystore.properties.example` para `android/keystore.properties` (ignorado pelo Git) e preencha `storeFile`, `storePassword`, `keyAlias` e `keyPassword`. O Gradle aplica essa configuração somente ao build `release`. Nunca grave o keystore, senhas, tokens administrativos, chaves S3 ou segredos de backend no `www/`, no HTML ou em arquivos versionados.
3. Gere e confira o artefato: `npm run android:release`; com keystore configurado, a saída é `android/app/build/outputs/apk/release/app-release.apk`. Sem assinatura, o Gradle pode deixar `app-release-unsigned.apk` no mesmo diretório. Proteja e faça backup do keystore; updates Android precisam da mesma chave.

## Manifest, HTTP local e safe areas

O Manifest mantém somente `INTERNET` e `ACCESS_NETWORK_STATE` e aceita HTTP para o worker local sem exigir domínio, TLS pago ou proxy HTTPS. `capacitor.config.json` também permite cleartext e mixed content para que o WebView `https://localhost` consiga consultar `http://127.0.0.1:3000`. A tela de Ajustes valida os endereços: `http://` só é aceito para loopback, host `.local`, emulador (`10.0.2.2`/`10.0.3.2`) ou IPv4 privado; endereços externos devem usar HTTPS.

Android usa `@xml/network_security_config` com os hosts comuns explícitos e cleartext habilitado na política base para acomodar IP privado dinâmico na LAN. Como o Android não oferece uma regra XML genérica por faixa IPv4 privada, mantenha a validação do app e use o token ao expor o worker na rede. Não encaminhe a porta 3000 à Internet; em redes compartilhadas, prefira HTTPS. O token é a proteção de acesso; CORS não substitui autenticação. `allowMixedContent` é uma permissão ampla do WebView necessária para o fetch local; o app não deve carregar HTML remoto não confiável.

A URL padrão de Termux no próprio telefone é `http://127.0.0.1:3000`. Para um emulador usando worker no computador host, `http://10.0.2.2:3000`. Para outro telefone na mesma Wi-Fi, use o IPv4 privado do computador (ex.: `http://192.168.1.20:3000`) e token. No app: **Ajustes → Serviço de worker → Testar conexão** valida `GET /session/status`.

O HTML mantém `viewport-fit=cover` e `env(safe-area-inset-*)`; cores nativas permanecem grafite `#0B0D0C`, preto, cinza e prata, sem verde.

## Worker Node local (PC ou Termux)

O worker completo fica em `worker/` e exige Node.js `>=20.12`. A sessão Baileys persiste em `worker/auth_info/` (diretório ignorado pelo Git); agendas locais em `worker/schedules.json` também são ignoradas. Para executar no próprio computador:

```sh
cd worker
npm ci
npm test
npm start
```

Por padrão escuta apenas `127.0.0.1:3000` e não precisa de token nesse modo. Para receber conexões de um Android pela LAN, permita somente a porta 3000 na rede privada, escolha `HOST=0.0.0.0` e defina um token forte antes de iniciar:

```sh
cd worker
export WORKER_TOKEN="$(node -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))')"
printf 'Copie este token para Ajustes no app: %s\n' "$WORKER_TOKEN"
HOST=0.0.0.0 npm start
```

A interface envia esse valor como `Authorization: Bearer …`. O worker aceita por CORS o Capacitor (`capacitor://localhost`), `localhost` e `127.0.0.1` em qualquer porta e IPs privados; `ALLOWED_ORIGINS` acrescenta outras origens. CORS não é controle de acesso: mantenha `WORKER_TOKEN` ao escutar fora do loopback.

## Instalar ou atualizar no Termux

```sh
curl -fsSL https://raw.githubusercontent.com/edinhoms97-creator/SMART-AI.Inc/arena/05dd4991-smart-ai-inc/was-a-sender/worker/install-termux.sh -o ~/instalar-was.sh && sh ~/instalar-was.sh
```

O script coloca `index.js`, `package.json` e `package-lock.json` em `~/was-worker`, encerra o worker que estiver rodando nessa pasta, instala as dependências e inicia o novo. `auth_info` e `schedules.json` são mantidos; o `index.js` anterior fica em `index.js.anterior`. Para iniciar de novo depois: `sh ~/was-worker/iniciar.sh`. Registro: `~/was-worker/worker.log`. Tire a otimização de bateria do Termux se o Android encerrar o processo.

Só um worker pode usar `auth_info`: o segundo encerra ao encontrar a porta 3000 ocupada, porque dois sockets na mesma sessão causam o erro 440.

## Integração do worker, dados e licença

No app, salve `http://127.0.0.1:3000` para Termux no mesmo aparelho; toque no atalho para preencher e em **Testar conexão**. Para um PC na LAN, configure `http://IP_PRIVADO_DO_PC:3000`, copie o `WORKER_TOKEN` do terminal para Ajustes e confirme que o firewall permite a porta somente na rede privada.

Todas as rotas respondem JSON; em erro, `{ "ok": false, "error": "…" }` com o status HTTP correspondente.

| Rota | Uso |
| --- | --- |
| `GET /session/status` | `connected`, `linked`, `status`, `phone`, `name`, `code`, `error`, `last_error`, `version` |
| `POST /pair-code` `{ phone }` | código alfanumérico `XXXX-XXXX` |
| `POST /session/reconnect`, `POST /session/disconnect` | reabrir ou encerrar a sessão |
| `POST /send` `{ phone, message, mediaUrl?, poll?, waitDelivery? }` | `{ ok, messageId, delivery }` depois que o servidor do WhatsApp aceita; com `waitDelivery`, espera também a entrega no aparelho por até 30 s |
| `GET /messages/:id` | situação posterior de uma mensagem |
| `POST /campaigns/start`, `/campaigns/pause`, `/campaigns/stop`, `GET /campaigns/status`, `GET /v1/campaigns/:id?full=1` | campanha e resultado por contato |
| `GET /logs` | últimos eventos e erros |
| `/v1/schedules`, `POST /v1/groups/extract`, `POST /v1/tools/:id` | agendas, grupos e ferramentas (`501` nas que não existem no worker) |

Testar um envio real antes da campanha:

```sh
curl -sS -w '\nHTTP %{http_code}\n' -X POST http://127.0.0.1:3000/send -H 'Content-Type: application/json' -d '{"phone":"5511999999999","message":"Teste do worker","waitDelivery":true}'
```

Não exponha o token no HTML, APK, backup ou URL.

O gate inicial segue usando `was_lic`/`WAS1`. Sem `licenseEndpoint`, o modo legado offline mantém a validade local de 30 dias e não equivale a validação autoritativa. Configure um endpoint de licença separado se precisar conferir a chave remotamente; não é necessário para executar o worker local.

Parser de `.xlsx`/`.xls` é SheetJS offline local, CSV/TXT aceita `;`, `,` e tabulação, e o leitor/escritor ZIP local mantém `.wasmsg` compatível com o formato desktop (mensagem única v1 e múltiplas v2, incluindo anexos). Licenças dos bundles estão em `vendor/`; não há CDN para esses formatos.
