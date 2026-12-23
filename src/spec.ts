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
  device: { frame_px: [313, 680], screen_px: [299, 666], bezel_px: 7, frame_radius_px: 54, screen_radius_px: 47, island_px: [91, 26], island_top_px: 11, second_phone_offset_y_px: 101, gap_between_phones_px: 44 },
  color: {
    page_bg: "#0d0e0f + radial glows (sage rgba(125,140,130,.38) left, olive-grey rgba(145,135,92,.30) right)",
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
  note: "bbox_pct é relativo ao SCREEN (299x666 px) de cada telefone, medido no DOM com uma pergunta respondida e a fila sugerida de 3 chaves, com o Gemini configurado. O header do chat mede 196px (29.4%) e o topo do painel 96px (14.4%). Em tela cheia, os 40px da barra de status dão lugar à safe-area do aparelho.",
};

export const SPEC: SpecComponent[] = [
  // ---------------- TELA 1 · CHAT ----------------
  { id: "s1.status_bar", screen: "chat", bbox_pct: b(0, 0, 100, 6), role: "status bar (9:41 + signal/wifi/battery)", tokens: { color: "#0b0b0c", font: "13/16 600", left_px: 32, right_px: 27 }, interactive_states: ["static"] },
  { id: "s1.dynamic_island", screen: "chat", bbox_pct: b(34.8, 1.7, 30.4, 3.9), role: "dynamic island", tokens: { bg: "#000", size_px: "91x26", radius: "full" }, interactive_states: ["static"] },
  { id: "s1.header", screen: "chat", bbox_pct: b(0, 0, 100, 29.4), role: "header claro (glass branco), raio inferior 38px", tokens: { bg: "header_light", radius_bottom_px: 38, shadow: "0 12px 30px -10px rgba(0,0,0,.7)" }, interactive_states: ["static"] },
  { id: "s1.btn_menu", screen: "chat", bbox_pct: b(5.4, 8.1, 18.1, 4.5), role: "botão hambúrguer (pill): abre a gaveta de conversas e projetos", tokens: { size_px: "54x30", bg: "#5b5b5e", icon: "menu 17px #fff", radius: "full" }, interactive_states: ["default", "hover:#666669", "active:scale-95"] },
  { id: "s1.btn_settings", screen: "chat", bbox_pct: b(76.9, 8.1, 17.7, 4.5), role: "engrenagem (pill): abre as Configurações", tokens: { size_px: "53x30", bg: "#5b5b5e", icon: "gear 16px #fff", radius: "full" }, interactive_states: ["default", "hover:#666669", "active:scale-95", "vitrine: destaca o Painel ao lado"] },
  { id: "s1.title", screen: "chat", bbox_pct: b(5.4, 15.6, 34.9, 5.1), role: "título Neura AI", tokens: { font: "26/34 700 -0.025em", color: "#0e0e10" }, interactive_states: ["static"] },
  { id: "s1.btn_search", screen: "chat", bbox_pct: b(76.9, 16.2, 17.7, 4.5), role: "botão busca circular/pill", tokens: { size_px: "53x30", bg: "#5b5b5e", icon: "search 16px #fff" }, interactive_states: ["default", "hover", "active:scale-95", "aberta: campo de busca no lugar do título"] },
  { id: "s1.subtitle", screen: "chat", bbox_pct: b(5.4, 22.1, 29, 3.6), role: "rótulo 'Modelo Ativo'", tokens: { font: "14/24 400", color: "#6c6c71" }, interactive_states: ["static"] },
  { id: "s1.chip_model", screen: "chat", bbox_pct: b(37.4, 22.1, 25.1, 3.6), role: "chip do modelo ativo + dot de status (amarelo: outra opção assumiu no lugar da 1); abre o Modo do chat", tokens: { size_px: "113x24", bg: "rgba(255,255,255,.6)", border: "rgba(0,0,0,.1)", font: "12 500 #2a2a2d", dot_px: 7, dot_local: "#3dbf6b", dot_cloud: "#3dbf6b", dot_fallback: "#e5a93d", dot_offline: "#8a8a8f" }, interactive_states: ["local ou cloud(green): primeiro da fila", "fallback(amber): a última resposta veio de outra IA da fila", "offline(grey, 'Nenhum')", "nome longo: truncado"] },
  { id: "s1.btn_slot", screen: "chat", bbox_pct: b(74.9, 22.1, 19.7, 3.6), role: "seletor rápido de modo: Chat, Imagem, Vídeo, Code, Visão, Áudio", tokens: { h_px: 24, bg: "#5b5b5e", font: "12 500 #fff", radius: "full" }, interactive_states: ["default", "click→painel Modo do chat"] },
  { id: "s1.user_bubble", screen: "chat", bbox_pct: b(13.4, 32.4, 81.3, 9.6), role: "bolha do usuário (direita)", tokens: { bg: "#252527", radius_px: 16, pad_px: "12 13", font: "14/20", color: "#ececee", max_w_px: 243 }, interactive_states: ["static", "enter:fadeUp .35s"] },
  { id: "s1.btn_copy_user", screen: "chat", bbox_pct: b(73.8, 42, 20.9, 3.9), role: "copiar a mensagem inteira do usuário", tokens: { h_px: 26, font: "11 #86868b", icon_px: 11 }, interactive_states: ["default", "hover:white", "copied('Copiado!' + check, 1.5s)"] },
  { id: "s1.answer_card", screen: "chat", bbox_pct: b(5.4, 47.7, 89.3, 32.3), role: "card de resposta glass com bullets", tokens: { radius_px: 14, border: "rgba(255,255,255,.17)", bg: "linear-gradient(155deg,rgba(255,255,255,.11),rgba(255,255,255,.04) 45%,rgba(150,180,165,.09))", pad_px: "13 12 10", bullet_gap_px: 6, bullet_indent_px: "8 + 11" }, interactive_states: ["pending(typing dots + texto parcial do stream)", "planejando / executando (dupla passagem)", "done(Markdown)", "fallback(badge âmbar + motivo)", "error(borda terracota 30%, código e motivo de cada tentativa, 'Tentar de novo', 'Configurar' e, se desligado, 'Ativar Auto-Fallback')"] },
  { id: "s1.answer_model", screen: "chat", bbox_pct: b(9.7, 71.5, 80.6, 2.1), role: "rodapé: slot, Usando: provedor / modelo, posição na fila (se não for a 1) e tempo total", tokens: { font: "10.5/14 #7e7e83", model_color: "#bcbcc1" }, interactive_states: ["static"] },
  { id: "s1.answer_actions", screen: "chat", bbox_pct: b(9.7, 75.1, 80.6, 3.3), role: "barra de ações Copiar / Regerar / Salvar", tokens: { chip_h_px: 22, chip_radius_px: 8, chip_bg: "rgba(255,255,255,.05)", chip_border: "rgba(255,255,255,.12)", font: "11", icon_px: 11, gap_px: 6 }, interactive_states: ["default", "hover:bg-white/10", "copied('Copiado!' + check, 1.5s)", "saved(filled bookmark, 'Salvo')", "regen→pending"] },
  { id: "s1.prompts_card", screen: "chat", bbox_pct: b(5.4, 81.8, 89.3, 22.7), role: "card 'Exemplos de prompts'", tokens: { bg: "#1b1b1d", border: "rgba(255,255,255,.07)", radius_px: 14, title: "13.5/18 600 #efeff1", row_h_px: 36, divider: "rgba(255,255,255,.08)", row_font: "13.5 #d2d2d5" }, interactive_states: ["clipped by bottom fade", "scrollable"] },
  { id: "s1.prompt_gerar_codigo", screen: "chat", bbox_pct: b(10, 87.2, 79.9, 5.4), role: "item clicável 'Gerar código'", tokens: { h_px: 36 }, interactive_states: ["default", "hover:text-white", "click→preenche input + envia (450ms)", "bloqueado durante uma resposta"] },
  { id: "s1.prompt_analise_logs", screen: "chat", bbox_pct: b(10, 92.8, 79.9, 5.4), role: "item clicável 'Análise de logs'", tokens: { h_px: 36 }, interactive_states: ["default", "hover", "click→preenche input + envia"] },
  { id: "s1.input_bar", screen: "chat", bbox_pct: b(5.4, 90.7, 89.3, 6.2), role: "barra de input fixa (pill glass)", tokens: { size_px: "267x41", radius: "full", bg: "linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.06))", border: "rgba(255,255,255,.12)", blur: "xl", bottom_px: 21, placeholder: "#7d7d82 13px" }, interactive_states: ["empty", "typing", "Enter=quebra a linha (só o botão envia)", "ouvindo", "com anexo(chip acima)"] },
  { id: "s1.btn_mic", screen: "chat", bbox_pct: b(63.5, 91.7, 8.7, 4.2), role: "ícone microfone", tokens: { icon_px: 17, color: "#a5a5aa" }, interactive_states: ["default", "hover:white", "active:scale-90", "ouvindo(#9fdcb6)", "sem suporte→toast"] },
  { id: "s1.btn_attach", screen: "chat", bbox_pct: b(72.2, 91.7, 8.7, 4.2), role: "ícone anexo (qualquer arquivo)", tokens: { icon_px: 17, color: "#a5a5aa" }, interactive_states: ["default", "hover:white", "click→seletor de arquivo"] },
  { id: "s1.btn_send", screen: "chat", bbox_pct: b(82.9, 91.7, 9.4, 4.2), role: "botão enviar circular branco", tokens: { size_px: 28, bg: "#fff", icon: "send 14px #111", shadow: "0 2px 8px rgba(0,0,0,.4)" }, interactive_states: ["default", "empty(opacity .9)", "respondendo(vira Parar)", "active:scale-90"] },

  // ---------------- TELA 2 · CONFIGURAÇÕES ----------------
  { id: "s2.status_bar", screen: "settings", bbox_pct: b(0, 0, 100, 6), role: "status bar claro sobre fundo escuro", tokens: { color: "#fff", font: "13/16 600" }, interactive_states: ["static"] },
  { id: "s2.btn_menu", screen: "settings", bbox_pct: b(5.4, 8.4, 18.1, 4.5), role: "botão menu pill escuro", tokens: { size_px: "54x30", bg: "#1f1f21", border: "rgba(255,255,255,.1)", icon: "menu 17px" }, interactive_states: ["default", "hover:#28282a", "active:scale-95"] },
  { id: "s2.topbar_title", screen: "settings", bbox_pct: b(28.7, 9, 42.9, 3.4), role: "título 'Painel de Controle' centralizado", tokens: { font: "15 500 -0.01em", color: "#f2f2f4" }, interactive_states: ["static"] },
  { id: "s2.btn_search", screen: "settings", bbox_pct: b(76.9, 8.4, 17.7, 4.5), role: "botão busca pill escuro", tokens: { size_px: "53x30", bg: "#1f1f21", border: "rgba(255,255,255,.1)" }, interactive_states: ["default", "hover", "active:scale-95"] },
  { id: "s2.section_title", screen: "settings", bbox_pct: b(5.4, 17.3, 63.5, 3.6), role: "título de seção 'Configurações de IA'", tokens: { font: "20/26 600 -0.02em", color: "#f5f5f7" }, interactive_states: ["static"] },
  { id: "s2.card_autofallback", screen: "settings", bbox_pct: b(5.4, 23.7, 89.3, 11.6), role: "card Auto-Fallback", tokens: { h_px: 77, pad: "15 13", bg: "#1b1b1d", radius_px: 14, desc_font: "10.5/14 #7e7e83 (2 linhas fixas)" }, interactive_states: ["static"] },
  { id: "s2.toggle_autofallback", screen: "settings", bbox_pct: b(77.3, 26.4, 12.7, 3.3), role: "switch Auto-Fallback", tokens: { size_px: "38x22", knob_px: 18, on: "#c3d3c9 + knob #fff", off: "#3a3a3d + knob #8e8e93", anim_ms: 200 }, interactive_states: ["on(default)", "off", "active:scale-95", "focus-visible:ring"] },
  { id: "s2.card_queue", screen: "settings", bbox_pct: b(5.4, 37.4, 89.3, 73.9), role: "card Fila de IAs: chaves e seus modelos, na ordem de resposta", tokens: { pad: "14 13 13", title: "14/17 600", divider: "rgba(255,255,255,.08)" }, interactive_states: ["vazia", "N IAs", "+ Adicionar IA"] },
  { id: "s2.toggle_free_only", screen: "settings", bbox_pct: b(77.3, 49.5, 12.7, 3.3), role: "switch Apenas modelos Free: ignora toda IA Paga", tokens: { size_px: "38x22" }, interactive_states: ["on", "off"] },
  { id: "s2.ai_row", screen: "settings", bbox_pct: b(10, 57.4, 79.9, 4.8), role: "linha da 1ª chave: dot, posição e nome, status e número de modelos", tokens: { name: "14/18 500", sub: "10.5/14 #86868b", dot_px: 8, dot_active: "#3dbf6b", dot_ready: "#e5a93d", dot_off: "#6b6b70", dot_error: "#d99a86", row_pad_y_px: 11 }, interactive_states: ["Ativa", "Pronta", "Desligada", "Falhou(código + mensagem real)", "Falta a API key / o modelo", "click→edita"] },
  { id: "s2.tier_badge", screen: "settings", bbox_pct: b(50.9, 63.4, 11.4, 2.4), role: "selo Free ou Pago do modelo", tokens: { font: "9.5/14 500", free: "#9fdcb6", paid: "#e8c786", radius: "full" }, interactive_states: ["free", "pago: exige Permitir Pagos"] },
  { id: "s2.model_list", screen: "settings", bbox_pct: b(10, 63.2, 79.9, 2.7), role: "modelos da chave, na ordem de rotação, com selo Free ou Pago", tokens: { font: "11", rule: "rgba(255,255,255,.12)" }, interactive_states: ["ativo", "desligado", "falhou(motivo)", "pago: Permitir Pagos"] },
  { id: "s2.toggle_ai", screen: "settings", bbox_pct: b(77.3, 58.1, 12.7, 3.3), role: "switch ativo/inativo da chave", tokens: { size_px: "38x22" }, interactive_states: ["on", "off→ sai da fila"] },
  { id: "s2.btn_test", screen: "settings", bbox_pct: b(10, 67.1, 31.4, 3.9), role: "botão 'Testar conexão' (chamada real a cada modelo da chave)", tokens: { h_px: 26, bg: "#232325", border: "rgba(255,255,255,.1)", radius_px: 8, font: "11" }, interactive_states: ["default", "testing 'Testando…'", "OK · NNN ms", "HTTP NNN: mensagem", "disabled(incompleta)"] },
  { id: "s2.ai_actions", screen: "settings", bbox_pct: b(10, 67.1, 79.9, 3.9), role: "ações da chave: subir, descer, editar, duplicar, excluir", tokens: { btn_px: "26x26", gap_px: 3, icon_px: 13 }, interactive_states: ["subir/descer disabled nas pontas", "excluir pede confirmação"] },
  { id: "s2.btn_add_ai", screen: "settings", bbox_pct: b(10, 104.4, 79.9, 4.8), role: "botão '+ Adicionar IA'", tokens: { h_px: 32, bg: "#232325", radius_px: 8, font: "12" }, interactive_states: ["default", "click→painel Adicionar IA"] },
  { id: "s2.card_slots", screen: "settings", bbox_pct: b(5.4, 113.4, 89.3, 52.3), role: "card Especialidades: quem responde em cada modo do chat", tokens: { pad: "14 13", divider: "rgba(255,255,255,.08)" }, interactive_states: ["Auto (Melhor disponível)", "Manual: ordem do usuário", "click→painel do slot"] },
  { id: "s2.card_tokens", screen: "settings", bbox_pct: b(5.4, 167.7, 89.3, 25.7), role: "card Tokens de saída", tokens: { pad: "14 13" }, interactive_states: ["Auto (Máximo do modelo) / Ilimitado", "Manual: 16 a 65536"] },
  { id: "s2.card_metrics", screen: "settings", bbox_pct: b(5.4, 195.5, 89.3, 23.6), role: "card Consumo e Latência (abaixo da dobra: y > 100%)", tokens: { pad: "14 13", row_pitch_px: 37, bar_h_px: 5, bar_gap_px: 6 }, interactive_states: ["média das últimas 20 respostas", "sem medição → '—' e barras 0"] },
  { id: "s2.metric_latency", screen: "settings", bbox_pct: b(10, 202, 79.9, 3.8), role: "Latência média até o primeiro token", tokens: { fill: "ms/3000", value: "11 600 #fff", label: "11 #8d8d92" }, interactive_states: ["NNN ms", "N.N s", "—"] },
  { id: "s2.metric_speed", screen: "settings", bbox_pct: b(10, 207.5, 79.9, 3.8), role: "Velocidade em tokens/s informada pelo provedor", tokens: { fill: "speed/107" }, interactive_states: ["NN.N tokens/s", "—"] },
  { id: "s2.metric_vram", screen: "settings", bbox_pct: b(10, 213.1, 79.9, 3.8), role: "VRAM usada / memória total dos modelos carregados no Ollama", tokens: { fill: "vram/total" }, interactive_states: ["N.N GB / N.N GB", "— (nenhum modelo carregado)"] },
  { id: "s2.card_skill", screen: "settings", bbox_pct: b(5.4, 221.2, 89.3, 38), role: "card Skill ativa: presets, system prompt e dupla passagem", tokens: { chip_h_px: 22, chip_gap_px: 6, toggle: "38x22" }, interactive_states: ["preset ativo(chip claro)", "dupla passagem on/off", "Editar→ painel do prompt"] },
  { id: "s2.card_log", screen: "settings", bbox_pct: b(5.4, 261.3, 89.3, 9.8), role: "card Log de fallback: motivo, origem → destino e horário", tokens: { kind_color: "#e8c786", detail: "10.5/14 #7e7e83" }, interactive_states: ["vazio", "4 mais recentes", "todas (máx. 50)", "Limpar"] },
];
