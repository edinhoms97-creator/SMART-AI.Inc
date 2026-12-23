# Neura AI

Assistente de IA mobile (Chat + Painel de Controle) em React, TypeScript, Vite e Tailwind, como PWA e app Android (Capacitor). As respostas vêm sempre de um provedor real, configurado pelo usuário.

## Rodar

```bash
npm install
npm run dev         # desenvolvimento
npm run typecheck
npm test            # testes dos provedores, da fila e do fallback
npm run build       # gera dist/ (index.html único + manifest, ícones e service worker)
```

## Fila de IAs

A engrenagem no topo do chat abre as Configurações, onde fica a fila: quantas IAs você quiser, cada uma com nome, Base URL, API key, modelo, `max_tokens`, timeout e liga/desliga. Dá para reordenar, editar, duplicar, excluir e testar cada uma. A fila inicial sugerida é Gemini, OpenRouter e Ollama (desligado).

| Tipo | Serve para |
| --- | --- |
| Google Gemini | API nativa, com chave do AI Studio |
| Compatível com OpenAI | OpenRouter, Groq, OpenAI, Arena, LM Studio, vLLM ou outra Base URL |
| Ollama local | `http://127.0.0.1:11434` ou o IP da rede |

- `max_tokens`: 2048 por padrão e no máximo 8192. É enviado em toda chamada.
- Timeout: 45s por padrão, contado enquanto não chegam dados.
- **Testar conexão** faz uma chamada curta e real ao modelo. Mostra a latência ou o código HTTP com a mensagem do provedor.

Para usar no celular o Ollama do computador, inicie-o com `OLLAMA_HOST=0.0.0.0` e informe o IP do computador. No navegador, a origem da página também precisa estar em `OLLAMA_ORIGINS`, e uma página HTTPS não consegue acessar o Ollama por HTTP. O app Android não tem essa segunda limitação.

As chaves ficam só no aparelho (`localStorage`), **sem criptografia**.

### Free e Pago

Cada IA mostra o selo **Free** ou **Pago**. O app classifica pelo que se sabe do provedor e, na dúvida, trata como Pago:

- **OpenRouter:** só `openrouter/free` e modelos `:free` são Free. **OpenAI e Arena:** sempre Pago.
- **Gemini:** os Flash com tier gratuito são Free; Pro e modelos de imagem são Pagos.
- **Gemini, Groq e outras URLs:** a cobrança depende da conta da chave, então o perfil Free/Pago é escolhido na edição da IA. Se o projeto do Google tiver faturamento ativo, marque Pago.

Uma IA Paga só é chamada com **Permitir Pagos** ligado nela. A permissão vale para aquele modelo: trocar o modelo a desliga. Com **Apenas modelos Free** ligado, toda IA Paga é ignorada, mesmo as permitidas.

### Fallback

Cada mensagem percorre as IAs ativas na ordem da fila. Qualquer falha (401, 402, 429, 5xx, timeout, rede ou CORS) é registrada com o motivo real e a próxima é chamada na hora. Só a última da fila é repetida, até 2 vezes com espera curta, em 429 e 5xx. A resposta mostra qual IA e modelo responderam e o tempo. Se todas falharem, o card de erro lista cada tentativa.

### Imagens

IAs marcadas como **Gera imagens** (detectado pelo ID do modelo) atendem só pedidos de imagem, como "gere uma imagem de…", ou qualquer texto enviado com o botão de imagem do campo de mensagem. Funciona com modelos de imagem do Gemini e com `/images` do OpenRouter ou `/images/generations` compatível com OpenAI. Cada pedido gera uma imagem nova; não há edição de imagens anteriores. As imagens ficam no IndexedDB e podem ser salvas na galeria (Android) ou baixadas (navegador).

### Preview de interface

Quando a resposta traz HTML/CSS/JS ou um componente React, ela ganha um card com três abas:

- **Preview:** a página em um iframe isolado, em 390 ou 1280 px, com opção de tela cheia. React, Tailwind e JSX/TSX funcionam sem internet. O código não alcança chaves nem conversas, e endereços externos ficam bloqueados até você tocar em **Permitir**. Outras bibliotecas npm não estão disponíveis, e ícones do `lucide-react` aparecem como círculos.
- **Código:** cada arquivo, com cópia.
- **Mapeamento:** componentes, proporções, cores, espaçamentos e regras de responsividade, medidos na página renderizada nas duas larguras, em Markdown ou JSON.

**Copiar Pacote p/ Arena** junta o prompt de clonagem, o mapeamento e o código.

### Balão de copiar e arquivos

Toda resposta de texto leva, junto da skill, instruções de entrega (`DELIVERY_INSTRUCTION` em `src/ai/skills.ts`). A IA escreve blocos com uma abertura especial, e o app os transforma:

| Bloco | Resultado |
| --- | --- |
| ` ```copiar ` | Balão que copia tudo com um toque |
| ` ```html arquivo=index.html ` | Arquivo com botão Baixar |
| ` ```css arquivo=css/a.css zip=site.zip ` | Arquivo que também entra no `site.zip` |

- **PDF e DOCX** saem de Markdown; **XLSX**, de CSV (várias abas e fórmulas); **PNG, JPG e WebP**, de um desenho em SVG. HTML, CSS, JS, JSON, CSV, MD, SVG, código etc. são gravados como texto. Imagens geradas por modelos de imagem podem ser salvas em PNG, JPG ou WebP.
- O PDF aceita só o alfabeto latino e perde os emojis; para outros alfabetos, use DOCX.
- PPTX, áudio, vídeo e executáveis não são gerados: o app avisa em vez de criar um arquivo que não abre.
- Um arquivo cortado pelo `max_tokens` só pode ser baixado depois de **Continuar**.
- No Android, ficam em Downloads/Neura AI (imagens geradas, em Imagens/Neura AI).

No campo de mensagem, Enter quebra a linha; só o botão envia.

### Anexos

O clipe aceita qualquer arquivo. A leitura acontece no aparelho, e a IA recebe:

| Arquivo | O que é enviado |
| --- | --- |
| Texto e código, RTF | o texto (UTF-8, UTF-16 ou Windows-1252) |
| PDF | o texto; sem texto (digitalizado), as 8 primeiras páginas como imagem |
| Word, PowerPoint, OpenDocument, EPUB | o texto, sem as imagens de dentro do arquivo |
| Excel | cada aba em CSV |
| ZIP | a lista de arquivos e o conteúdo dos que são texto |
| Imagem | a imagem, reduzida a 1568 px (HEIC só no Gemini, se o aparelho não a abrir) |
| Áudio e vídeo, até 14 MB | o arquivo; vídeo só no Gemini, áudio também em APIs compatíveis com OpenAI |
| Outros (.doc antigo, .rar, .exe...) | os trechos de texto legíveis, com o aviso de que o formato não tem leitor |

De cada anexo vão até 60 mil caracteres; documentos têm limite de 60 MB. Uma IA que não aceita o tipo enviado é pulada, com o motivo no log. Imagem, áudio e vídeo ficam no aparelho e são reenviados nas perguntas seguintes, até outro arquivo ser anexado.

### Conversas

O menu à esquerda abre as conversas recentes, os projetos e as respostas salvas, guardados no aparelho.

### Skills

A skill ativa vira o system prompt da chamada. Com **Dupla passagem**, o modelo planeja e depois executa (2 chamadas por resposta).

## Layout

| Largura | Modo |
| --- | --- |
| ≥ 640px | Vitrine com os dois aparelhos lado a lado, em escala fluida |
| ≤ 639px, ou celular deitado | Tela cheia, sem moldura; a engrenagem abre o Painel e o "voltar" do sistema retorna ao chat |

## Estrutura

- `src/ai/`: clientes dos provedores, tipos e padrões das IAs (`catalog.ts`), fila (`engine.ts`), skills e simulação de falhas
- `src/attach/`: leitura dos arquivos anexados
- `src/files/`: leitura dos blocos de entrega e montagem de PDF, DOCX, XLSX, imagens e ZIP
- `src/web/`: extração do código das respostas, montagem do iframe (`frame/` roda dentro dele) e mapeamento
- `src/state/`: configurações, estado dos provedores, conversas, navegação e responsividade
- `src/components/`: telas e painéis
- `src/spec.ts`: tokens e bounding boxes medidos na tela, exibidos por `SpecPanel.tsx`
- `tests/`: `providers` (servidores HTTP locais), `tier` (Free/Pago e imagens), `web` (preview, mapeamento e cópia), `files` (balão, formatos e pacotes), `state` (fila, migração e conversas), `ollama.integration` (Ollama real) e `android.e2e` (APK no emulador)

## Parâmetros de URL

- `?debug=1&falha=429` (ou `erro`, `timeout`): simula a falha da primeira tentativa. Sem `debug=1`, é ignorado
- `?spec`: abre o inspetor de spec

## Android

`applicationId`: `inc.smartai.assistente`. A cada push, o workflow **Android APK** compila, testa o APK em um emulador com um Ollama real e publica em [Releases](https://github.com/edinhoms97-creator/SMART-AI.Inc/releases/tag/apk-teste).

Para compilar no computador (JDK 21 e Android SDK 36):

```bash
npm run android:apk    # android/app/build/outputs/apk/debug/app-debug.apk
npm run android:open   # abre no Android Studio
```

O APK usa a chave de teste `android/app/debug.keystore`, pública. Para a Play Store, crie uma chave própria e não a coloque no repositório.
