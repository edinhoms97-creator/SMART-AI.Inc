# SMART-AI.Inc

Assistente de IA mobile (Chat + Painel de Controle) em React, TypeScript, Vite e Tailwind, como PWA e app Android (Capacitor). As respostas vêm sempre de um provedor real, configurado pelo usuário.

## Rodar

```bash
npm install
npm run dev         # desenvolvimento
npm run typecheck
npm test            # testes dos provedores, da fila e do fallback
npm run build       # gera dist/ (index.html único + manifest, ícones e service worker)
```

## Provedores

São configurados no primeiro uso ou no Painel de Controle.

| Provedor | O que informar |
| --- | --- |
| Ollama | Base URL (`http://127.0.0.1:11434` ou o IP da rede). Os modelos vêm de `/api/tags` |
| Google Gemini | API key do AI Studio e modelo |
| OpenAI / OpenRouter / compatível | Base URL, API key e modelo |

Para usar no celular o Ollama do computador, inicie-o com `OLLAMA_HOST=0.0.0.0` e informe o IP do computador. No navegador, a origem da página também precisa estar em `OLLAMA_ORIGINS`, e uma página HTTPS não consegue acessar o Ollama por HTTP. O app Android não tem essa segunda limitação.

As chaves ficam só no aparelho (`localStorage`), **sem criptografia**.

### Fallback

Em HTTP 429, 5xx, timeout ou queda de conexão, o próximo modelo da fila responde. O que falhou descansa (30s, ou o tempo pedido pelo servidor no 429) e depois volta à sua posição. Erros de configuração, como chave inválida, param e aparecem na tela. O motivo fica no Log de fallback, e cada resposta mostra o modelo que respondeu.

### Skills

A skill ativa vira o system prompt da chamada. Com **Dupla passagem**, o modelo planeja e depois executa (2 chamadas por resposta).

## Layout

| Largura | Modo |
| --- | --- |
| ≥ 640px | Vitrine com os dois aparelhos lado a lado, em escala fluida |
| ≤ 639px, ou celular deitado | Tela cheia, sem moldura; o botão **Menu** alterna Chat ↔ Painel (o "voltar" do sistema também funciona) |

## Estrutura

- `src/ai/`: clientes dos provedores, fila (`engine.ts`), skills e simulação de falhas
- `src/state/`: configurações, estado dos provedores, conversa, navegação e responsividade
- `src/components/`: telas e painéis
- `src/spec.ts`: tokens e bounding boxes medidos na tela, exibidos por `SpecPanel.tsx`
- `tests/`: `providers` (servidores HTTP locais), `ollama.integration` (Ollama real) e `android.e2e` (APK no emulador)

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
