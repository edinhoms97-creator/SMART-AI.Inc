import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'was-worker-'));
process.env.AUTH_DIR = path.join(dir, 'auth_info');
process.env.SCHEDULES_FILE = path.join(dir, 'schedules.json');
const { app, configureForTests, formatPairCode, normalizePhone, prepareCampaign, renderTemplate, stopWorker } = await import('./index.js');

/* Socket falso com a mesma superfície do Baileys usada pelo worker. */
const sockets = [];
const alive = () => sockets.filter(item => !item.ended).length;
let sequence = 0;
let onSend = () => ({ ack: true });
const until = async (check, label = 'condição') => {
  for (let i = 0; i < 400; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail(`tempo esgotado: ${label}`);
};
function fakeSocket({ auth }) {
  const sock = {
    auth, ev: new EventEmitter(), ws: new EventEmitter(), sent: [], ended: false,
    end: async () => { sock.ended = true; },
    logout: async () => { sock.ended = true; },
    requestPairingCode: async phone => { auth.creds.me = { id: `${phone}@s.whatsapp.net`, name: '~' }; sock.ev.emit('creds.update'); return '89GVC3XB'; },
    onWhatsApp: async phone => phone.endsWith('0000') ? [{ jid: `${phone}@s.whatsapp.net`, exists: false }]
      : [{ jid: `${phone.replace(/^(55\d\d)9(\d{8})$/, '$1$2')}@s.whatsapp.net`, exists: true }],
    groupFetchAllParticipating: async () => ({ '120363000000000000@g.us': { subject: 'Grupo A', participants: [1, 2] } }),
    sendMessage: async (jid, content) => {
      const id = `MSG${++sequence}`;
      const plan = onSend(jid, content) || {};
      if (plan.throws) throw plan.throws;
      sock.sent.push({ jid, content });
      if (plan.error) setTimeout(() => sock.ws.emit('CB:ack,class:message', { attrs: { id, error: plan.error } }), 1);
      else if (plan.ack) setTimeout(() => sock.ws.emit('CB:ack,class:message', { attrs: { id } }), 1);
      if (plan.delivered) setTimeout(() => sock.ev.emit('messages.update', [{ key: { id, fromMe: true }, update: { status: 3 } }]), 5);
      return { key: { id } };
    }
  };
  sockets.push(sock);
  if (!auth.creds.registered) setTimeout(() => sock.ev.emit('connection.update', { qr: 'x' }), 2);
  return sock;
}
const close = (sock, code, message = 'fechou') => sock.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: Object.assign(new Error(message), { output: { statusCode: code } }) } });
const last = () => sockets.at(-1);
function open(sock = last()) {
  sock.auth.creds.registered = true;
  sock.user = { id: '5511999999999:7@s.whatsapp.net', name: 'Loja' };
  sock.ev.emit('creds.update');
  sock.ev.emit('connection.update', { connection: 'open' });
}

let server;
let base;
async function call(route, body, { method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) {
  const response = await fetch(base + route, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
}
test.before(async () => {
  configureForTests({ socketFactory: fakeSocket, timings: { ack: 60, delivery: 60, pairing: 200, reconnect: 5, reconnectWait: 400, afterMedia: 1, second: 1, tick: 2 } });
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await stopWorker();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});

test('telefone: só dígitos com DDI, aceitando máscara', () => {
  assert.equal(normalizePhone('5511999999999'), '5511999999999');
  assert.equal(normalizePhone('+55 (11) 99999-9999'), '5511999999999');
  assert.equal(normalizePhone('11999999999'), '5511999999999');
  assert.equal(normalizePhone(5511999999999), '5511999999999');
  assert.equal(normalizePhone('+1 415 555 1234'), '14155551234');
  assert.throws(() => normalizePhone('123'), /DDI/);
});

test('código de pareamento alfanumérico', () => {
  assert.equal(formatPairCode('89GVC3XB'), '89GV-C3XB');
  assert.equal(formatPairCode('89gv-c3xb'), '89GV-C3XB');
  assert.equal(formatPairCode('12345678'), '1234-5678');
  assert.throws(() => formatPairCode('1234'), /inesperado/);
});

test('campanha não exige consentimento e isola o destinatário inválido', () => {
  const campaign = prepareCampaign({ mode: 'chat', recipients: [{ number: '5511999999999', name: 'Ana', vars: { 'Cidade Natal': 'Santos' } }, { number: '12' }], messages: [{ text: 'oi' }] });
  assert.equal(campaign.recipients.length, 2);
  assert.equal(campaign.recipients[0].invalid, '');
  assert.match(campaign.recipients[1].invalid, /Telefone inválido/);
  assert.equal(renderTemplate('{nome} de {cidade natal}{Cidade_Natal}', campaign.recipients[0]), 'Ana de SantosSantos');
  assert.equal(renderTemplate('[{cidade_natal}] {desconhecida}', campaign.recipients[1]), '[] {desconhecida}');
  assert.doesNotThrow(() => prepareCampaign({ mode: 'groups', recipients: [{ group_id: '120363000000000000@g.us' }], messages: [{ text: 'oi' }] }));
  assert.throws(() => prepareCampaign({ mode: 'chat', recipients: [], messages: [{ text: 'oi' }] }), /destinatário/);
});

test('sem sessão: status claro e /send recusa com 409', async () => {
  const status = await call('/session/status');
  assert.equal(status.body.connected, false);
  for (const key of ['phone', 'name', 'code', 'error']) assert.equal(status.body[key], null);
  const sent = await call('/send', { phone: '5511999999999', message: 'oi' });
  assert.equal(sent.status, 409);
  assert.equal(sent.body.ok, false);
  assert.match(sent.body.error, /pareamento/);
  assert.equal((await call('/campaigns/start', { mode: 'chat', recipients: [{ number: '5511999999999' }], messages: [{ text: 'oi' }] })).status, 409);
});

test('CORS: Capacitor e hosts locais entram; site externo não', async () => {
  for (const origin of ['capacitor://localhost', 'https://localhost', 'http://localhost', 'http://localhost:5173', 'http://127.0.0.1', 'http://127.0.0.1:8080']) {
    const result = await call('/send', undefined, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type', 'access-control-request-private-network': 'true' } });
    assert.equal(result.headers.get('access-control-allow-origin'), origin);
    assert.equal(result.headers.get('access-control-allow-private-network'), 'true');
  }
  const denied = await call('/session/status', undefined, { headers: { origin: 'https://site.example' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('pareamento: código alfanumérico, uma instância por vez, 515 e conexão', async () => {
  const [first, second] = await Promise.all([call('/pair-code', { phone: '+55 11 99999-9999' }), call('/pair-code', { phone: '5511999999999' })]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const ok = first.status === 200 ? first : second;
  assert.equal(ok.body.code, '89GV-C3XB');
  assert.equal(alive(), 1);
  let status = (await call('/session/status')).body;
  assert.equal(status.status, 'awaiting_code');
  assert.equal(status.code, '89GV-C3XB');
  assert.equal(status.connected, false);

  // pedir outro código descarta as credenciais pela metade e não abre um segundo socket
  assert.equal((await call('/pair-code', { phone: '5511999999999' })).status, 200);
  assert.equal(alive(), 1);

  const linked = last();
  linked.auth.creds.registered = true;
  linked.ev.emit('creds.update');
  linked.ended = true;
  await until(async () => JSON.parse(await fs.readFile(path.join(process.env.AUTH_DIR, 'creds.json'), 'utf8').catch(() => '{}')).registered, 'creds gravadas');
  close(linked, 515);
  await until(() => last() !== linked, 'socket reaberto');
  assert.equal(last().auth.creds.registered, true);
  open();
  status = (await call('/session/status')).body;
  assert.equal(status.connected, true);
  assert.equal(status.phone, '5511999999999');
  assert.equal(status.name, 'Loja');
  assert.equal(status.code, null);
  assert.equal(status.error, null);
  assert.equal(alive(), 1);
});

test('/send: messageId só depois do aceite, no endereço que o WhatsApp informa', async () => {
  onSend = () => ({ ack: true });
  const sent = await call('/send', { phone: '5511988887777', message: 'oi', poll: { question: 'Pode?', options: ['Sim', 'Não'] } });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.ok, true);
  assert.equal(sent.body.delivery, 'sent');
  assert.match(sent.body.messageId, /^MSG/);
  assert.equal(last().sent[0].jid, '551188887777@s.whatsapp.net');
  assert.equal(last().sent[1].content.poll.name, 'Pode?');

  onSend = () => ({ ack: true, delivered: true });
  const delivered = await call('/send', { phone: '5511988887777', message: 'oi', waitDelivery: true });
  assert.equal(delivered.body.delivery, 'delivered');
  assert.equal((await call(`/messages/${delivered.body.messageId}`)).body.delivery, 'delivered');
});

test('/send: cada falha tem HTTP e motivo próprios', async () => {
  onSend = () => ({ ack: true });
  const missing = await call('/send', { phone: '5511988880000', message: 'oi' });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /não tem WhatsApp/);
  onSend = () => ({ error: '463' });
  const refused = await call('/send', { phone: '5511988887777', message: 'oi' });
  assert.equal(refused.status, 502);
  assert.match(refused.body.error, /463.*restringiu/);
  assert.match(refused.body.messageId, /^MSG/);
  onSend = () => ({});
  assert.equal((await call('/send', { phone: '5511988887777', message: 'oi' })).status, 504);
  onSend = () => ({ throws: new Error('Connection Closed') });
  assert.match((await call('/send', { phone: '5511988887777', message: 'oi' })).body.error, /Connection Closed/);
  assert.equal((await call('/send', { phone: '5511988887777' })).status, 400);
  assert.equal((await call('/send', { phone: 'abc', message: 'oi' })).status, 400);
  const broken = await fetch(`${base}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(broken.status, 400);
  assert.deepEqual(await broken.json(), { ok: false, error: 'JSON inválido no corpo da requisição.' });
  assert.equal((await call('/nada', {})).status, 404);
  const report = (await call('/logs')).body;
  assert.match(report.last_error.message, /Rota inexistente/);
  assert.ok(report.logs.some(item => item.http === 502));
});

test('/send: mediaUrl baixa o arquivo; texto longo não é cortado e o áudio não perde o texto', async t => {
  onSend = () => ({ ack: true });
  const files = http.createServer((req, res) => {
    if (req.url === '/nao') return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': req.url.endsWith('ogg') ? 'audio/ogg' : 'image/png' }).end('dados');
  });
  await new Promise(resolve => files.listen(0, '127.0.0.1', resolve));
  t.after(() => files.close());
  const host = `http://127.0.0.1:${files.address().port}`;
  const from = last().sent.length;
  await call('/send', { phone: '5511988887777', message: 'curta', mediaUrl: `${host}/a.png` });
  await call('/send', { phone: '5511988887777', message: 'x'.repeat(2000), mediaUrl: `${host}/a.png` });
  await call('/send', { phone: '5511988887777', message: 'ouça', mediaUrl: `${host}/a.ogg` });
  const [short, image, long, audio, text] = last().sent.slice(from).map(item => item.content);
  assert.equal(short.caption, 'curta');
  assert.equal(image.caption, '');
  assert.equal(long.text.length, 2000);
  assert.ok(audio.audio);
  assert.equal(text.text, 'ouça');
  const bad = await call('/send', { phone: '5511988887777', mediaUrl: `${host}/nao` });
  assert.equal(bad.status, 502);
  assert.match(bad.body.error, /HTTP 404/);
  assert.equal((await call('/send', { phone: '5511988887777', mediaUrl: 'file:///etc/passwd' })).status, 400);
});

const numbers = count => Array.from({ length: count }, (_, i) => ({ ref: `r${i}`, number: `55119${String(10000001 + i)}`, name: `N${i}` }));
const start = (recipients, extra = {}) => call('/campaigns/start', { mode: 'chat', recipients, messages: [{ text: 'Oi {nome}' }], delays: { min: 8, max: 8, batch: 3, pause: 60 }, ...extra });
const job = id => call(`/v1/campaigns/${id}?full=1`).then(result => result.body);
const finished = id => until(async () => !['queued', 'running', 'paused'].includes((await job(id)).status), 'fim da campanha');

test('campanha: mais de 25 contatos, resultado por contato e falha que não para a fila', async () => {
  onSend = jid => jid.includes('10000003') ? { error: '479' } : { ack: true };
  const recipients = numbers(30);
  recipients[5].number = '12';
  const started = await start(recipients);
  assert.equal(started.status, 202);
  assert.equal((await start(numbers(1))).status, 409);
  await finished(started.body.job_id);
  const result = await job(started.body.job_id);
  assert.equal(result.status, 'completed_with_errors');
  assert.equal(result.sent, 28);
  assert.equal(result.failed, 2);
  assert.deepEqual([result.results[2].ref, result.results[2].status, result.results[2].http], ['r2', 'failed', 502]);
  assert.match(result.results[2].error, /479/);
  assert.equal(result.results[5].http, 400);
  assert.match(result.last_error.error, /Telefone inválido|479/);
  assert.equal((await call(`/v1/campaigns/${started.body.job_id}`)).body.results.length, 30);
});

test('campanha: pausar segura a fila, retomar continua, cancelar encerra', async () => {
  onSend = () => ({ ack: true });
  const { body } = await start(numbers(12));
  await until(async () => (await job(body.job_id)).sent >= 1, 'primeiro envio');
  assert.equal((await call('/campaigns/pause', { job_id: body.job_id, action: 'pause' })).body.status, 'paused');
  await new Promise(resolve => setTimeout(resolve, 40));
  const held = (await job(body.job_id)).sent;
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal((await job(body.job_id)).sent, held);
  assert.equal((await call('/campaigns/pause', { job_id: body.job_id, action: 'resume' })).body.status, 'running');
  await until(async () => (await job(body.job_id)).sent > held, 'retomada');
  assert.equal((await call('/campaigns/stop', { job_id: body.job_id })).status, 200);
  await finished(body.job_id);
  const result = await job(body.job_id);
  assert.equal(result.status, 'stopped');
  assert.ok(result.results.some(item => item.status === 'pending'));
  assert.equal((await call('/campaigns/stop', {})).status, 404);
});

test('campanha: respeita o atraso e a pausa por lote', async () => {
  onSend = () => ({ ack: true });
  const { body } = await start(numbers(4));
  const at = Date.now();
  await finished(body.job_id);
  assert.ok(Date.now() - at >= 8 * 3 + 60 - 10, 'três atrasos de 8 e uma pausa de 60');
});

test('queda no meio da campanha: reconecta com um socket só e termina a lista', async () => {
  onSend = () => ({ ack: true });
  const { body } = await start(numbers(5));
  await until(async () => (await job(body.job_id)).sent >= 1, 'primeiro envio');
  const dropped = last();
  dropped.ended = true;
  close(dropped, 428, 'Connection Closed');
  assert.equal((await call('/session/status')).body.status, 'reconnecting');
  await until(() => last() !== dropped, 'novo socket');
  open();
  await finished(body.job_id);
  const result = await job(body.job_id);
  assert.equal(result.status, 'completed');
  assert.equal(result.sent, 5);
  assert.equal(alive(), 1);
});

test('440 conflict: não disputa a sessão, explica e só volta quando pedem', async () => {
  const replaced = last();
  const { body } = await start(numbers(5));
  await until(async () => (await job(body.job_id)).sent >= 1, 'primeiro envio');
  replaced.ended = true;
  close(replaced, 440, 'conflict');
  await finished(body.job_id);
  assert.equal((await job(body.job_id)).status, 'failed');
  assert.match((await job(body.job_id)).message, /440/);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(last(), replaced);
  const status = (await call('/session/status')).body;
  assert.equal(status.status, 'disconnected');
  assert.match(status.error, /440/);
  assert.equal((await call('/pair-code', { phone: '5511999999999' })).status, 409);
  const [a, b] = await Promise.all([call('/session/reconnect', {}), call('/session/reconnect', {})]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(alive(), 1);
  open();
  assert.equal((await call('/session/status')).body.connected, true);
});

test('401: apaga a sessão recusada; código vencido avisa e permite outro', async () => {
  const removed = last();
  removed.ended = true;
  close(removed, 401, 'logged out');
  await until(() => fs.access(process.env.AUTH_DIR).then(() => false, () => true), 'auth_info removida');
  assert.match((await call('/session/status')).body.error, /401/);
  assert.equal((await call('/pair-code', { phone: '5511999999999' })).status, 200);
  last().ended = true;
  close(last(), 408, 'QR refs attempts ended');
  const expired = (await call('/session/status')).body;
  assert.equal(expired.code, null);
  assert.match(expired.error, /expirou/);
  assert.equal((await call('/pair-code', { phone: '5511999999999' })).status, 200);
  open();
  assert.equal((await call('/session/disconnect', {})).body.error, null);
  assert.equal(alive(), 0);
});
