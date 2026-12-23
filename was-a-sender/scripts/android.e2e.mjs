/**
 * APK instalado no emulador falando por HTTP com o worker real. Só o socket do WhatsApp é falso: aqui não há conta para parear.
 * Uso: node scripts/android.e2e.mjs <app.apk>   (`adb reverse` faz 127.0.0.1:3000 do aparelho chegar a este computador, como no Termux)
 */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _android } from 'playwright-core';

const PKG = 'com.wasasender.mobile';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'was-e2e-'));
process.env.AUTH_DIR = path.join(dir, 'auth_info');
process.env.SCHEDULES_FILE = path.join(dir, 'schedules.json');
const { configureForTests, startWorker, stopWorker } = await import('../worker/index.js');
const delivered = [];
let connect;
configureForTests({
  timings: { second: 100, tick: 50 },
  socketFactory({ auth }) {
    const sock = {
      ev: new EventEmitter(), ws: new EventEmitter(), end: async () => {}, logout: async () => {},
      requestPairingCode: async () => '89GVC3XB',
      onWhatsApp: async phone => phone.endsWith('0000') ? [] : [{ jid: `${phone}@s.whatsapp.net`, exists: true }],
      sendMessage: async (jid, content) => {
        delivered.push([jid.split('@')[0], content.text]);
        const id = `MSG${delivered.length}`;
        setTimeout(() => sock.ws.emit('CB:ack,class:message', { attrs: { id } }), 20);
        return { key: { id } };
      }
    };
    connect = () => {
      auth.creds.registered = true;
      sock.user = { id: '5511999999999:1@s.whatsapp.net', name: 'Loja' };
      sock.ev.emit('creds.update');
      sock.ev.emit('connection.update', { connection: 'open' });
    };
    setTimeout(() => sock.ev.emit('connection.update', { qr: 'x' }), 20);
    return sock;
  }
});

const report = text => { console.log(text); if (process.env.GITHUB_ACTIONS) console.log(`::notice title=E2E Android::${text}`); };
const [device] = await _android.devices();
assert(device, 'nenhum aparelho no adb');
device.setDefaultTimeout(90_000);
let page;
try {
  execSync(`adb install -r "${process.argv[2]}"`, { stdio: 'inherit' });
  execSync('adb reverse tcp:3000 tcp:3000');
  await device.shell('settings put global hide_error_dialogs 1');
  await device.shell(`am start -W -n ${PKG}/.MainActivity`);
  page = await (await device.webView({ pkg: PKG })).page();
  page.setDefaultTimeout(30_000);
  await page.evaluate(() => localStorage.setItem('was_lic', JSON.stringify({ key: 'WAS1-ABCD-EFGH-JKLM-NPQR', exp: Date.now() + 864e6 })));
  await page.reload();
  const click = action => page.locator(`[data-action="${action}"]`).first().click();
  const modal = page.locator('#modalLayer');
  const panel = text => page.waitForFunction(value => document.querySelector('[data-job-panel]')?.textContent.includes(value), text);

  await click('paste-contacts');
  await page.fill('#pasteText', '5511999999901, Ana\n5511999999902; João\n5511999990000\tInexistente');
  await modal.getByRole('button', { name: 'Conferir lista' }).click();
  await modal.getByRole('button', { name: 'Salvar 3' }).click();
  await page.locator('textarea').first().fill('Olá {nome}');
  await click('start-campaign');
  await panel('Sem conexão com http://127.0.0.1:3000');
  report('Colou 3 contatos; sem worker, o app mostra a falha de conexão');

  await startWorker();
  await click('start-campaign');
  await panel('HTTP 409');
  await click('go-accounts');
  await page.locator('#screenHost form input').first().fill('11999999999');
  await page.click('#pairSubmit');
  await page.getByText('89GV-C3XB', { exact: true }).last().waitFor();
  connect();
  await page.getByText('Loja').waitFor();
  report('WebView fala com http://127.0.0.1:3000; código alfanumérico exibido e sessão conectada');

  await page.locator('#bottomnav button').first().click();
  await click('start-campaign');
  await panel('Campanha concluída com falhas');
  await panel('HTTP 404 · O número 5511999990000 não tem WhatsApp.');
  assert.deepEqual(delivered, [['5511999999901', 'Olá Ana'], ['5511999999902', 'Olá João']]);
  report('Campanha: 2 aceitas, 1 falha com o motivo por contato');

  await page.locator('#bottomnav button').last().click();
  await click('backup-export');
  await page.waitForFunction(() => /Backup salvo em Download/.test(document.querySelector('#toast')?.textContent));
  const folder = '/sdcard/Download/Was a Sender';
  const name = (await device.shell(`ls "${folder}"`)).toString().trim();
  assert.match(name, /^was_mobile_backup_.*\.json$/);
  const backup = JSON.parse((await device.shell(`cat "${folder}/${name}"`)).toString());
  assert.equal(backup.data.campaigns.chat.items.length, 3);
  await page.evaluate(text => {
    const files = new DataTransfer();
    files.items.add(new File([text], 'backup.json', { type: 'application/json' }));
    const input = document.querySelector('#backup-file');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, JSON.stringify(backup));
  await page.waitForFunction(() => /Backup restaurado: 3 contatos/.test(document.querySelector('#toast')?.textContent));
  report(`Backup gravado em Downloads (${name}) e restaurado`);
} catch (error) {
  const screen = await page?.evaluate(() => document.querySelector('#toast')?.textContent + ' | ' + document.querySelector('#screenHost')?.innerText.slice(0, 600)).catch(() => '');
  console.log(`::error title=E2E Android::${`${error.message}\n${screen}`.replaceAll('%', '%25').replaceAll('\n', '%0A').slice(0, 3000)}`);
  process.exitCode = 1;
} finally {
  await stopWorker().catch(() => {});
  await device.close();
  process.exit();
}
