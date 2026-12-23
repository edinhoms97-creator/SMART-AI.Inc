# SMART-AI.Inc

Interface mobile de assistente de IA (Chat + Painel de Controle) em React, TypeScript, Vite e Tailwind, pronta para PWA e Android (Capacitor).

## Rodar

```bash
npm install
npm run dev         # desenvolvimento
npm run typecheck
npm run build       # gera dist/ (index.html único + manifest, ícones e service worker)
```

## Layout

| Largura | Modo |
| --- | --- |
| ≥ 640px | Vitrine com os dois aparelhos lado a lado, em escala fluida |
| ≤ 639px, ou celular deitado | Tela cheia, sem moldura; o botão **Menu** alterna Chat ↔ Painel (o "voltar" do sistema também funciona) |

## Estrutura

- `src/spec.ts`: tokens e bounding boxes de referência, exibidos por `SpecPanel.tsx`
- `src/components/`: `ChatScreen`, `SettingsScreen`, `Phone`, `SpecPanel`, `ui`, `icons`
- `src/state/useAiSystem.ts`: nós, rota ativa, teste do Gemini e métricas
- `src/state/aiRequest.ts`: rota de cada resposta e fallback em erro, 429 e timeout (5s)
- `src/state/useLayout.ts` e `useScreenNav.ts`: responsividade e navegação

Os provedores (Ollama e Gemini) são **simulados**, como no preview original. O ponto de integração do Ollama é `callLocal`, em `aiRequest.ts`.

## Parâmetros de URL

- `?falha=erro`, `?falha=429`, `?falha=timeout`: faz o nó local falhar, para testar o fallback
- `?spec`: abre o inspetor de spec (útil no celular, onde a barra superior não aparece)

## Android

Requer Android Studio.

```bash
npm run android:add    # uma vez: build + cria android/
npm run android:sync   # após cada mudança
npm run android:open
```

O `appId` está em `capacitor.config.ts` (`inc.smartai.assistente`). Defina o definitivo antes de rodar `android:add` e publicar.
