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

A engrenagem no topo do chat abre as Configurações, onde fica a fila de chaves: quantas você quiser, cada uma com nome, Base URL, API key, timeout e **vários modelos**. Chaves e modelos podem ser ligados, desligados, reordenados e removidos. A fila inicial sugerida é Gemini, OpenRouter e Ollama (desligado).

| Tipo | Serve para |
| --- | --- |
| Google Gemini | API nativa, com chave do AI Studio |
| Compatível com OpenAI | OpenRouter, Groq, OpenAI, Arena, LM Studio, vLLM ou outra Base URL |
| Ollama local | `http://127.0.0.1:11434` ou o IP da rede |

- Cada modelo tem ID, selo Free ou Pago e capacidades: Chatbot / Agente, Imagem, Vídeo, Code, Visão / OCR e Áudio. O app as sugere pelo ID, e você pode corrigi-las.
- Timeout sem receber dados: 45 s por padrão na nuvem; 120 s no Ollama, com mínimo de 90 s.
- **Testar conexão** faz uma chamada curta e real a cada modelo da chave. Mostra a latência ou o código HTTP com a mensagem do provedor. Em modelos de imagem, vídeo e voz, confere só a chave e o ID, para não gerar cobrança.

### Especialidades

O seletor no topo do chat escolhe o modo; em **Especialidades**, nas Configurações, cada um tem sua própria fila:

| Modo | O que faz |
| --- | --- |
| Chatbot / Agente | Conversa e tarefas em etapas. Passa pedidos evidentes de imagem ou vídeo e anexos de imagem ou áudio ao modo próprio |
| Image Creator | Gera imagens |
| Video Creator | Gera vídeo (Gemini Omni ou OpenRouter, pagos). Sem modelo de vídeo, entrega roteiro e prompt otimizado, com aviso |
| Code | Código, preview ao vivo e mapeamento em JSON |
| Visão / OCR | Lê imagens, prints e documentos digitalizados |
| Áudio / Voz | Transcreve o áudio anexado e responde com voz, se houver um modelo TTS |

- **Auto (Melhor disponível):** os provedores na ordem da fila, com as chaves de um mesmo provedor juntas e, dentro de cada uma, os modelos especializados no modo primeiro.
- **Manual:** só os modelos escolhidos, na ordem definida por você.

### Tokens de saída

- **Auto (Máximo do modelo) / Ilimitado**, o padrão: `max_tokens` não é enviado, e vale o máximo do modelo. Só a Arena, que exige o campo, recebe 65536. No Ollama, `num_predict` é -1.
- **Manual:** um limite de 16 a 65536 para todos os modelos.

Se o provedor recusar o limite (HTTP 400, 413 ou 422) ou o Ollama ficar sem memória, o app reduz para o valor aceito e repete no mesmo modelo.

Para usar no celular o Ollama do computador, inicie-o com `OLLAMA_HOST=0.0.0.0` e informe o IP do computador. No navegador, a origem da página também precisa estar em `OLLAMA_ORIGINS`, e uma página HTTPS não consegue acessar o Ollama por HTTP. O app Android não tem essa segunda limitação.

As chaves ficam só no aparelho (`localStorage`), **sem criptografia**.

### Free e Pago

Cada modelo mostra o selo **Free** ou **Pago**. O app classifica pelo que se sabe do provedor e, na dúvida, trata como Pago:

- **OpenRouter:** só `openrouter/free` e modelos `:free` são Free. **OpenAI e Arena:** sempre Pago.
- **Gemini:** os Flash com tier gratuito são Free; Pro e modelos de imagem são Pagos.
- **Gemini, Groq e outras URLs:** a cobrança depende da conta da chave, então o perfil Free/Pago é escolhido na edição da chave. Se o projeto do Google tiver faturamento ativo, marque Pago.

Um modelo Pago só é chamado com **Permitir Pagos** ligado nele. Trocar o modelo desliga a permissão. Com **Apenas modelos Free** ligado, todo modelo Pago é ignorado, mesmo os permitidos.

### Fallback

Quando um modelo falha, o motivo real é registrado e o próximo é chamado na hora, nesta ordem: demais modelos da mesma chave, outras chaves do mesmo provedor (mesma Base URL) e, por fim, o próximo provedor da fila. No modo Manual vale exatamente a ordem escolhida.

| Falha | O que acontece |
| --- | --- |
| 503 ou 529 (sobrecarga) | uma repetição no mesmo modelo, após 400 a 800 ms; depois avança. Se o provedor pedir uma espera maior, avança direto |
| 402, 429, timeout e outros erros | avança direto, sem repetir |
| 401 ou servidor inacessível | avança e pula os outros modelos da chave, que teriam a mesma falha |
| Limite diário dos gratuitos do OpenRouter | avança e pula os `:free` daquela chave |

A fila é percorrida uma única vez por resposta. Se todos falharem, a geração é encerrada com um aviso curto; os erros ficam em **Detalhes**.

**Rota ativa.** Se a opção 1 falha e outra responde, essa outra fica ativa naquele modo e atende as próximas mensagens, também depois de fechar o app (`src/ai/routes.ts`). O chip do topo fica amarelo. A opção 1 volta quando:

- você toca em **Revalidar opção 1** (nos Detalhes da última resposta ou no chip do topo), que faz uma chamada real e só volta se ela responder;
- você toca em **Voltar ao topo da fila**, sem teste;
- a fila muda (ordem, chave, modelos, Free/Pago), ou a rota ativa falha e a opção 1 responde.

**Card de resposta.** O corpo só tem o que a IA respondeu, e **Copiar** copia só isso (nas respostas com imagem, a própria imagem). **Detalhes**, fechado por padrão, mostra modo, rota, posição na fila e tempo (`Code · Usando: Groq / openai/gpt-oss-120b · opt-3 · 1.4 s`), as opções que falharam naquela mensagem (`Gemini opt-1 (gemini-3.8-flash): HTTP 503: …`) e o plano da dupla passagem. Um ponto amarelo no botão indica que houve troca de IA. Os erros nunca entram no texto da mensagem, então não são copiados nem reenviados à IA.

Os tamanhos de letra das mensagens são em px reais da tela (`--u` em `src/index.css`), porque a interface inteira é ampliada para caber no celular.

### Imagens

Modelos com a capacidade **Imagem** atendem o modo Image Creator, pedidos como "gere uma imagem de…" e textos enviados com o botão de imagem do campo de mensagem. Funciona com modelos de imagem do Gemini e com `/images` do OpenRouter ou `/images/generations` compatível com OpenAI. Cada pedido gera uma imagem nova; não há edição de imagens anteriores. As imagens ficam no IndexedDB e podem ser salvas na galeria (Android) ou baixadas (navegador).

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
- PPTX e executáveis não são gerados, nem áudio e vídeo como arquivo de resposta em texto: o app avisa em vez de criar um arquivo que não abre.
- Um arquivo cortado pelo limite de tokens só pode ser baixado depois de **Continuar**.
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

- `src/ai/`: clientes dos provedores, chaves e modelos (`catalog.ts`), capacidades (`caps.ts`), modos (`slots.ts`), rotação (`engine.ts`), rota ativa (`routes.ts`), limites de tokens (`limits.ts`), vídeo e voz (`media.ts`), skills e simulação de falhas
- `src/attach/`: leitura dos arquivos anexados
- `src/files/`: leitura dos blocos de entrega e montagem de PDF, DOCX, XLSX, imagens e ZIP
- `src/web/`: extração do código das respostas, montagem do iframe (`frame/` roda dentro dele) e mapeamento
- `src/state/`: configurações, estado dos provedores, conversas, navegação e responsividade
- `src/components/`: telas e painéis
- `src/spec.ts`: tokens e bounding boxes medidos na tela, exibidos por `SpecPanel.tsx`
- `tests/`: `providers` (servidores HTTP locais), `tier` (Free/Pago e imagens), `rotation` (rotação na mesma chave, especialidades e tokens), `web` (preview, mapeamento e cópia), `files` (balão, formatos e pacotes), `state` (fila, migração e conversas), `ollama.integration` (Ollama real) e `android.e2e` (APK no emulador)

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
