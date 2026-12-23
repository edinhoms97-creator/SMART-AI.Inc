/**
 * Teste do APK instalado em um emulador/aparelho via adb, usando um Ollama real do computador.
 * Uso: node tests/android.e2e.mjs <app.apk>   (10.0.2.2 = computador, visto do emulador)
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import { _android } from "playwright-core";

const PKG = "inc.smartai.assistente";
const HOST = process.env.OLLAMA_FROM_DEVICE ?? "http://10.0.2.2:11434";
const MODEL = process.env.OLLAMA_MODEL ?? "smollm2:135m";
const OUT = "e2e-out";
const LONG = 180_000;

fs.mkdirSync(OUT, { recursive: true });
const report = (msg) => {
  console.log(msg);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=E2E Android::${msg}`);
};

const [device] = await _android.devices();
assert(device, "nenhum aparelho no adb");
device.setDefaultTimeout(90_000);
const shot = async (name) => fs.writeFileSync(`${OUT}/${name}.png`, await device.screenshot());

const start = async () => {
  await device.shell(`am start -W -n ${PKG}/.MainActivity`);
  const page = await (await device.webView({ pkg: PKG })).page();
  page.setDefaultTimeout(60_000);
  return page;
};

try {
  execSync(`adb install -r "${process.argv[2]}"`, { stdio: "inherit" });
  // o launcher do emulador trava em máquinas lentas e o aviso cobre o app
  await device.shell("settings put global hide_error_dialogs 1");
  await device.shell("am force-stop com.google.android.apps.nexuslauncher");
  const page = await start();
  await page.getByText("Conecte sua IA para começar").waitFor();
  const env = await page.evaluate(() => ({ url: location.href, ua: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1], w: innerWidth, h: innerHeight }));
  report(`App abriu em ${env.url}, WebView ${env.ua}, ${env.w}x${env.h}`);
  await page.waitForTimeout(1500);
  await shot("1-onboarding");
  const ui = (await device.shell("uiautomator dump /sdcard/ui.xml >/dev/null; cat /sdcard/ui.xml")).toString();
  assert(ui.includes(PKG), `tela do app não encontrada: ${ui.slice(0, 300)}`);
  assert(!ui.includes("id/action_bar\""), "a barra de título nativa cobre o app");

  await page.getByText("Ollama local").first().click();
  await page.getByLabel("Base URL").fill(HOST);
  await page.getByText("Buscar modelos disponíveis").click();
  await page.getByText(/modelos? encontrados?/).waitFor();
  await page.getByLabel("Modelo (ID)").fill(MODEL);
  await page.getByLabel("max_tokens").fill("64");
  await page.getByLabel("Timeout (segundos)").fill("180");
  await page.getByRole("button", { name: "Testar conexão" }).click();
  await page.getByRole("dialog").getByText(/^OK · \d+ ms$/).waitFor({ timeout: LONG });
  report(`Ollama em HTTP pela rede (${HOST}) conectado`);
  await shot("2-ollama");
  await page.getByRole("dialog").getByText("Salvar", { exact: true }).click();
  await page.getByText("Começar", { exact: true }).click();

  await page.getByPlaceholder("Pergunte").fill("What is the capital of France?");
  await page.getByLabel("Enviar").click();
  await page.getByText("Respondido por").first().waitFor({ timeout: LONG });
  report(`Resposta real no APK: ${JSON.stringify((await page.locator(".md").first().innerText()).slice(0, 160))}`);
  await page.waitForTimeout(800);
  await shot("3-resposta");

  await page.getByLabel("Configurações", { exact: true }).click();
  await page.waitForTimeout(800);
  await shot("4-painel");
  await device.shell("input keyevent 4");
  await page
    .getByLabel("Configurações", { exact: true })
    .waitFor({ timeout: 8000 })
    .catch(async () => {
      const state = await page.evaluate(() => JSON.stringify({ h: history.state, n: history.length, foco: document.activeElement?.tagName, alturaVisivel: visualViewport.height }));
      const win = (await device.shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'")).toString();
      const ime = (await device.shell("dumpsys input_method | grep -E 'mInputShown|mImeWindowVis'")).toString();
      assert.fail(`voltar deveria retornar ao chat: ${state}\n${win}\n${ime}`);
    });
  report("Botão voltar retorna do Painel ao Chat");

  await page.getByLabel("Conversas", { exact: true }).click();
  await page.getByRole("dialog").getByText("What is the capital of France?").waitFor();
  await page.waitForTimeout(500);
  await shot("5-conversas");
  await page.getByRole("dialog").getByText("Nova conversa", { exact: true }).click();
  await page.getByText("Respondido por").first().waitFor({ state: "detached" });
  report("Menu lateral lista a conversa e abre uma nova");

  // cascata real: porta fechada, modelo inexistente (HTTP 404) e por fim a API compatível
  await page.evaluate(
    ([host, model]) => {
      const key = "assistente-ia/settings";
      const s = JSON.parse(localStorage.getItem(key));
      const local = s.ais.find((a) => a.adapter === "ollama");
      const compat = { ...local, adapter: "openai", baseUrl: `${host}/v1`, apiKey: "" };
      s.ais = [
        { ...local, id: "1", name: "Fora do ar", baseUrl: "http://10.0.2.2:9" },
        { ...compat, id: "2", name: "Sem modelo", model: "nao-existe" },
        { ...compat, id: "3", name: "Terceira", model },
      ];
      localStorage.setItem(key, JSON.stringify(s));
    },
    [HOST, MODEL]
  );
  await page.reload();
  await page.getByLabel("Conversas", { exact: true }).click();
  await page.getByRole("dialog").getByText("What is the capital of France?").click();
  await page.getByText("Respondido por").first().waitFor();
  report("Configuração e conversa persistiram após recarregar");
  await page.getByPlaceholder("Pergunte").fill("Say hello");
  await page.getByLabel("Enviar").click();
  await page.getByText("Fallback · Terceira").waitFor({ timeout: LONG });
  report(`Cascata real: ${JSON.stringify(await page.getByLabel("Tentativas").innerText())} e a Terceira respondeu`);
  await page.waitForTimeout(800);
  await shot("6-fallback");
} catch (e) {
  await shot("erro").catch(() => undefined);
  const log = execSync(`adb logcat -d -t 400 | grep -iE "capacitor|chromium|AndroidRuntime|${PKG}" | tail -25 || true`).toString();
  console.log(`::error title=E2E Android::${`${e.stack}\n${log}`.slice(0, 3500).replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
  process.exitCode = 1;
} finally {
  await device.close();
}
