export type ScreenId = "chat" | "settings";

export interface SpecComponent {
  id: string;
  screen: ScreenId;
  bbox_pct: { x: number; y: number; w: number; h: number };
  role: string;
  tokens: Record<string, string | number>;
  interactive_states: string[];
}

const b = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

export const DESIGN_TOKENS = {
  device: { frame_px: [313, 680], screen_px: [299, 666], bezel_px: 7, frame_radius_px: 54, screen_radius_px: 47, island_px: [91, 26], island_top_px: 11, second_phone_offset_y_px: 101, gap_between_phones_px: 40 },
  color: {
    page_bg: "#0d0e0f + radial glows (sage rgba(120,135,125,.35) left, olive-grey rgba(140,130,90,.28) right)",
    screen_bg: "#121213",
    surface_card: "#1b1b1d",
    surface_field: "#232325",
    surface_pill_dark: "#1f1f21",
    pill_on_light: "#5b5b5e",
    border_hairline: "rgba(255,255,255,.07)",
    border_glass: "rgba(255,255,255,.17)",
    text_primary: "#f1f1f3",
    text_body: "#e4e4e7",
    text_secondary: "#86868b",
    text_muted: "#7e7e83",
    header_light: "linear-gradient(160deg,#fdfdfd,#f3f4f2 55%,#eaeeea) + faint sage/lilac radial tints",
    header_text: "#0e0e10",
    toggle_on_track: "#c3d3c9",
    toggle_off_track: "#3a3a3d",
    knob_on: "#ffffff",
    bar_track: "#38383b",
    bar_fill: "linear-gradient(90deg,#8d8e92,#cfd5cc 60%,#eef3ea)",
    status_ok: "#3dbf6b",
    status_ready: "#e5a93d",
    status_off: "#6b6b70",
    status_error_muted: "#d99a86",
  },
  radius_px: { card: 14, bubble: 16, header_bottom: 38, pill: 9999, field: 8, chip_action: 8, toggle: 9999 },
  spacing_px: { screen_pad_x: 16, card_pad_x: 13, card_gap: 14, chip_gap: 6 },
  typography: {
    family: "Inter / SF Pro, system-ui",
    title_hero: "26/34 700 -0.025em",
    section_title: "20/26 600 -0.02em",
    topbar_title: "15 500",
    card_title: "14/17 600",
    body: "13.5/19 400",
    bubble: "14/20 400",
    meta: "10.5/14 400",
    metric_label: "11/14 400",
    metric_value: "11/14 600 tabular-nums",
    chip: "11 400",
    status_time: "13 600",
  },
  note: "bbox_pct é relativo ao SCREEN (299x666 px) de cada telefone. No mockup original o header mede ~29.5% da altura da tela (196px).",
};

export const SPEC: SpecComponent[] = [
  // ---------------- TELA 1 · CHAT ----------------
  { id: "s1.status_bar", screen: "chat", bbox_pct: b(0, 0, 100, 6), role: "status bar (9:41 + signal/wifi/battery)", tokens: { color: "#0b0b0c", font: "13/16 600", left_px: 32, right_px: 27 }, interactive_states: ["static"] },
  { id: "s1.dynamic_island", screen: "chat", bbox_pct: b(34.8, 1.7, 30.4, 3.9), role: "dynamic island", tokens: { bg: "#000", size_px: "91x26", radius: "full" }, interactive_states: ["static"] },
  { id: "s1.header", screen: "chat", bbox_pct: b(0, 0, 100, 29.5), role: "header claro (glass branco), raio inferior 38px", tokens: { bg: "header_light", radius_bottom_px: 38, shadow: "0 12px 30px -10px rgba(0,0,0,.7)" }, interactive_states: ["static"] },
  { id: "s1.btn_menu", screen: "chat", bbox_pct: b(5.4, 8.1, 18.1, 4.5), role: "botão menu (pill)", tokens: { size_px: "54x30", bg: "#5b5b5e", icon: "menu 17px #fff", radius: "full" }, interactive_states: ["default", "hover:#666669", "active:scale-95"] },
  { id: "s1.avatar", screen: "chat", bbox_pct: b(76.6, 8.1, 17.7, 4.5), role: "avatar em pill", tokens: { size_px: "53x30", radius: "full", border: "rgba(0,0,0,.1)", fit: "cover/top" }, interactive_states: ["default", "active:scale-95"] },
  { id: "s1.title", screen: "chat", bbox_pct: b(5.4, 15.6, 53, 5.1), role: "título Assistente IA", tokens: { font: "26/34 700 -0.025em", color: "#0e0e10" }, interactive_states: ["static"] },
  { id: "s1.btn_search", screen: "chat", bbox_pct: b(76.6, 16.3, 17.7, 4.5), role: "botão busca circular/pill", tokens: { size_px: "53x30", bg: "#5b5b5e", icon: "search 16px #fff" }, interactive_states: ["default", "hover", "active:scale-95"] },
  { id: "s1.subtitle", screen: "chat", bbox_pct: b(5.4, 22.5, 25, 3.2), role: "rótulo 'Modelo Ativo'", tokens: { font: "14/24 400", color: "#6c6c71" }, interactive_states: ["static"] },
  { id: "s1.chip_model", screen: "chat", bbox_pct: b(33.1, 22.1, 37.8, 3.6), role: "chip do modelo ativo + dot de status", tokens: { size_px: "113x24", bg: "rgba(255,255,255,.6)", border: "rgba(0,0,0,.1)", font: "12 500 #2a2a2d", dot_px: 7, dot_local: "#3dbf6b", dot_fallback: "#e5a93d", dot_offline: "#8a8a8f" }, interactive_states: ["local(green)", "fallback(amber, 'Gemini 1.5 Pro (API)')", "offline(grey)"] },
  { id: "s1.user_bubble", screen: "chat", bbox_pct: b(13, 32.5, 81.3, 9.5), role: "bolha do usuário (direita)", tokens: { bg: "#252527", radius_px: 16, pad_px: "12 13", font: "14/20", color: "#ececee", max_w_px: 243 }, interactive_states: ["static", "enter:fadeUp .35s"] },
  { id: "s1.answer_card", screen: "chat", bbox_pct: b(5.4, 44, 89, 26.4), role: "card de resposta glass com bullets", tokens: { radius_px: 14, border: "rgba(255,255,255,.17)", bg: "linear-gradient(155deg,rgba(255,255,255,.11),rgba(255,255,255,.04) 45%,rgba(150,180,165,.09))", pad_px: "13 12 10", bullet_gap_px: 6, bullet_indent_px: "8 + 11" }, interactive_states: ["pending(typing dots)", "done", "fallback(badge âmbar)", "offline(borda terracota 30%, botão 'Ativar Auto-Fallback')"] },
  { id: "s1.answer_actions", screen: "chat", bbox_pct: b(9.4, 65.4, 65, 3.3), role: "barra de ações Copiar / Regerar / Salvar", tokens: { chip_h_px: 22, chip_radius_px: 8, chip_bg: "rgba(255,255,255,.05)", chip_border: "rgba(255,255,255,.12)", font: "11", icon_px: 11, gap_px: 6 }, interactive_states: ["default", "hover:bg-white/10", "copied('Copiado' + check, 1.5s)", "saved(filled bookmark, 'Salvo')", "regen→pending"] },
  { id: "s1.prompts_card", screen: "chat", bbox_pct: b(5.4, 72.3, 89, 18.5), role: "card 'Exemplos de prompts'", tokens: { bg: "#1b1b1d", border: "rgba(255,255,255,.07)", radius_px: 14, title: "13.5/18 600 #efeff1", row_h_px: 36, divider: "rgba(255,255,255,.08)", row_font: "13.5 #d2d2d5" }, interactive_states: ["clipped by bottom fade", "scrollable"] },
  { id: "s1.prompt_gerar_codigo", screen: "chat", bbox_pct: b(8.4, 77.5, 83, 5.4), role: "item clicável 'Gerar código'", tokens: { h_px: 36 }, interactive_states: ["default", "hover:text-white", "click→preenche input + envia (450ms)"] },
  { id: "s1.prompt_analise_logs", screen: "chat", bbox_pct: b(8.4, 82.9, 83, 5.4), role: "item clicável 'Análise de logs'", tokens: { h_px: 36 }, interactive_states: ["default", "hover", "click→preenche input + envia"] },
  { id: "s1.input_bar", screen: "chat", bbox_pct: b(5.4, 90.7, 89, 6.2), role: "barra de input fixa (pill glass)", tokens: { size_px: "267x41", radius: "full", bg: "linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.06))", border: "rgba(255,255,255,.12)", blur: "xl", bottom_px: 21, placeholder: "#7d7d82 13px" }, interactive_states: ["empty", "typing", "Enter=enviar"] },
  { id: "s1.btn_mic", screen: "chat", bbox_pct: b(64, 91.9, 8.7, 4.2), role: "ícone microfone", tokens: { icon_px: 17, color: "#a5a5aa" }, interactive_states: ["default", "hover:white", "active:scale-90", "click→toast"] },
  { id: "s1.btn_attach", screen: "chat", bbox_pct: b(73, 91.9, 8.7, 4.2), role: "ícone anexo", tokens: { icon_px: 17, color: "#a5a5aa" }, interactive_states: ["default", "hover:white", "click→toast"] },
  { id: "s1.btn_send", screen: "chat", bbox_pct: b(82.9, 91.6, 9.4, 4.2), role: "botão enviar circular branco", tokens: { size_px: 28, bg: "#fff", icon: "send 14px #111", shadow: "0 2px 8px rgba(0,0,0,.4)" }, interactive_states: ["default", "empty(opacity .9)", "active:scale-90"] },

  // ---------------- TELA 2 · CONFIGURAÇÕES ----------------
  { id: "s2.status_bar", screen: "settings", bbox_pct: b(0, 0, 100, 6), role: "status bar claro sobre fundo escuro", tokens: { color: "#fff", font: "13/16 600" }, interactive_states: ["static"] },
  { id: "s2.btn_menu", screen: "settings", bbox_pct: b(5.4, 8.4, 18.1, 4.5), role: "botão menu pill escuro", tokens: { size_px: "54x30", bg: "#1f1f21", border: "rgba(255,255,255,.1)", icon: "menu 17px" }, interactive_states: ["default", "hover:#28282a", "active:scale-95"] },
  { id: "s2.topbar_title", screen: "settings", bbox_pct: b(30.8, 8.4, 38.5, 4.5), role: "título 'Painel de Controle' centralizado", tokens: { font: "15 500 -0.01em", color: "#f2f2f4" }, interactive_states: ["static"] },
  { id: "s2.btn_search", screen: "settings", bbox_pct: b(76.9, 8.4, 17.7, 4.5), role: "botão busca pill escuro", tokens: { size_px: "53x30", bg: "#1f1f21", border: "rgba(255,255,255,.1)" }, interactive_states: ["default", "hover", "active:scale-95"] },
  { id: "s2.section_title", screen: "settings", bbox_pct: b(5.4, 17.2, 62, 3.9), role: "título de seção 'Configurações de IA'", tokens: { font: "20/26 600 -0.02em", color: "#f5f5f7" }, interactive_states: ["static"] },
  { id: "s2.card_autofallback", screen: "settings", bbox_pct: b(5.4, 23.8, 89.3, 11.6), role: "card Auto-Fallback", tokens: { h_px: 77, pad: "15 13", bg: "#1b1b1d", radius_px: 14, desc_font: "10.5/14 #7e7e83 (2 linhas fixas)" }, interactive_states: ["static"] },
  { id: "s2.toggle_autofallback", screen: "settings", bbox_pct: b(77.9, 25.9, 12.7, 3.3), role: "switch Auto-Fallback", tokens: { size_px: "38x22", knob_px: 18, on: "#c3d3c9 + knob #fff", off: "#3a3a3d + knob #8e8e93", anim_ms: 200 }, interactive_states: ["on(default)", "off", "active:scale-95", "focus-visible:ring"] },
  { id: "s2.card_nodes", screen: "settings", bbox_pct: b(5.4, 37.5, 89.3, 20.9), role: "card Nós Ollama local", tokens: { h_px: 139, pad: "14 13 13", title: "14/17 600" }, interactive_states: ["static"] },
  { id: "s2.node_llama", screen: "settings", bbox_pct: b(9.7, 41.1, 80.6, 8.7), role: "linha llama3.1:8b (dot + nome + status + toggle)", tokens: { name: "14/18 500", sub: "10.5 #86868b", dot_px: 8, dot_active: "#3dbf6b", dot_off: "#6b6b70", divider_inset_px: 15 }, interactive_states: ["Ativo • 14ms", "Pronto", "Desligado"] },
  { id: "s2.toggle_llama", screen: "settings", bbox_pct: b(77.9, 44.3, 12.7, 3.3), role: "switch nó llama", tokens: { size_px: "38x22" }, interactive_states: ["on", "off→ rota muda p/ mistral/fallback/offline", "chip do chat e métricas reagem"] },
  { id: "s2.latency_mini_bar", screen: "settings", bbox_pct: b(36.8, 47.3, 13.4, 0.7), role: "mini barra de latência do nó ativo", tokens: { size_px: "40x4", fill: "latency/25" }, interactive_states: ["visible só no nó ativo"] },
  { id: "s2.node_mistral", screen: "settings", bbox_pct: b(9.7, 50.8, 80.6, 6.6), role: "linha mistral:7b (sem toggle visível; linha inteira é switch)", tokens: { dot_ready: "#e5a93d", sub: "Pronto • 18ms" }, interactive_states: ["Pronto(âmbar)", "Ativo(verde, quando llama off)", "Desligado(cinza), click alterna"] },
  { id: "s2.card_gemini", screen: "settings", bbox_pct: b(5.4, 60.5, 89.3, 14.5), role: "card Chave Gemini", tokens: { h_px: 96, sub: "Gemini 1.5 Pro • Conectada 10.5 #7e7e83" }, interactive_states: ["idle", "testing", "ok('Conectada · NNNms')"] },
  { id: "s2.key_field", screen: "settings", bbox_pct: b(9.7, 69.3, 44.5, 3.9), role: "campo mascarado ···· ···· ···· 9B2C + check verde", tokens: { size_px: "133x26", bg: "#232325", border: "rgba(255,255,255,.1)", radius_px: 8, font: "11 500", check: "14px circle #3dbf6b" }, interactive_states: ["connected(check)", "testing(spinner)"] },
  { id: "s2.btn_test", screen: "settings", bbox_pct: b(56.5, 69.3, 33.8, 3.9), role: "botão 'Teste conexão'", tokens: { size_px: "101x26", bg: "#232325", border: "rgba(255,255,255,.1)", radius_px: 8, icon: "check-circle 12px", font: "11" }, interactive_states: ["idle 'Teste conexão'", "testing 'Testando…' (1.5s, disabled)", "ok 'Conexão OK' borda verde (2.8s)"] },
  { id: "s2.card_metrics", screen: "settings", bbox_pct: b(5.4, 77.1, 89.3, 22.9), role: "card Consumo e Latência (cortado no rodapé, rolável)", tokens: { pad: "14 13", row_pitch_px: 37, bar_h_px: 5, bar_gap_px: 6 }, interactive_states: ["valores oscilam a cada 2.4s", "offline → '—' e barras 0"] },
  { id: "s2.metric_latency", screen: "settings", bbox_pct: b(9.7, 83.3, 80.6, 4.5), role: "Latência média: 142 ms (barra 52%)", tokens: { fill: "latency/270", value: "11 600 #fff", label: "11 #8d8d92" }, interactive_states: ["local: ~142ms", "fallback: ~312ms", "offline: —"] },
  { id: "s2.metric_speed", screen: "settings", bbox_pct: b(9.7, 88.9, 80.6, 4.5), role: "Velocidade: 48.2 tokens/s (barra 45%)", tokens: { fill: "speed/107" }, interactive_states: ["local ~48.2", "fallback ~71.4", "offline —"] },
  { id: "s2.metric_vram", screen: "settings", bbox_pct: b(9.7, 94.4, 80.6, 4.5), role: "Uso de VRAM: 5.4 GB / 8 GB (barra 68%)", tokens: { fill: "used/8" }, interactive_states: ["1 nó: 5.4", "2 nós: 7.9 (clamp)", "0 nós: 0.0"] },
];
