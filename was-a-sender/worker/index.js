import express from 'express';
import cors from 'cors';
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '2.0.0';
const FILE = fileURLToPath(import.meta.url);
const HERE = path.dirname(FILE);
const HOST = String(process.env.HOST || '127.0.0.1').trim();
const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const WORKER_TOKEN = String(process.env.WORKER_TOKEN || '');
const AUTH_DIR = path.resolve(process.env.AUTH_DIR || path.join(HERE, 'auth_info'));
const SCHEDULES_FILE = path.resolve(process.env.SCHEDULES_FILE || path.join(HERE, 'schedules.json'));
const MAX_RECIPIENTS = Math.max(1, Number.parseInt(process.env.MAX_RECIPIENTS || '5000', 10) || 5000);
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 3000;
const MAX_CAPTION_LENGTH = 1024;
const MAX_LOGS = 200;
/** Esperas em ms; os testes encurtam estes valores. */
const timing = { ack: 30_000, delivery: 30_000, pairing: 30_000, reconnect: 1_500, reconnectWait: 300_000, afterMedia: 1_000, second: 1_000, tick: 250 };
const app = express();

/* Sessão: existe no máximo um socket vivo neste processo, sempre sobre AUTH_DIR. */
let createSocket = makeWASocket;
let socket = null;
let authState = null;
let socketStartPromise = null;
let pairingPromise = null;
let reconnectTimer = null;
let schedulerTimer = null;
let server = null;
let connectionState = 'disconnected';
let sessionError = null;
let pairing = null;
let currentUser = null;
let reconnectAttempt = 0;
let activeJob = null;
let latestJob = null;
const jobs = new Map();
const contactsCache = new Map();
const chatsCache = new Map();
const resolvedJids = new Map();
const deliveries = new Map();
const logs = [];
let schedules = [];
let schedulesLoaded = false;

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const isActive = job => !!job && ['queued', 'running', 'paused'].includes(job.status);
const maskPhone = value => String(value || '').replace(/\d(?=\d{4})/g, '•');

function log(level, event, message, extra = {}) {
  const entry = { at: new Date().toISOString(), level, event, message: String(message || '').slice(0, 400), ...extra };
  logs.push(entry);
  if (logs.length > MAX_LOGS) logs.shift();
  console[level === 'error' ? 'error' : 'log'](`[${entry.at}] ${event}: ${entry.message}`);
  return entry;
}

function lastError() {
  for (let index = logs.length - 1; index >= 0; index--) if (logs[index].level === 'error') return logs[index];
  return null;
}

/** Traduz falhas do Baileys (Boom, rede, texto) sem perder o código original. */
function describeError(error) {
  const code = Number(error?.output?.statusCode || error?.data?.statusCode || error?.status || 0);
  const text = String(error?.message || error || 'Erro desconhecido');
  return code && !text.includes(String(code)) ? `${text} (código ${code})` : text;
}

function isPrivateIpv4(host) {
  const octets = String(host || '').split('.').map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b] = octets;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function isLoopbackHost(host) {
  const value = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return value === 'localhost' || value === '::1' || value.startsWith('127.') || value.endsWith('.localhost') || value.endsWith('.local') || isPrivateIpv4(value);
}

function isLoopbackOnlyHost(host) {
  const value = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (value === 'localhost' || value === '::1' || value.endsWith('.localhost')) return true;
  const octets = value.split('.').map(Number);
  return octets.length === 4 && octets[0] === 127 && octets.every(part => Number.isInteger(part) && part >= 0 && part <= 255);
}

function allowOrigin(origin) {
  if (!origin) return true;
  const configured = String(process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (configured.includes(origin)) return true;
  if (origin === 'capacitor://localhost' || origin === 'ionic://localhost') return true;
  try {
    const parsed = new URL(origin);
    return ['http:', 'https:'].includes(parsed.protocol) && isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  // o Chrome/WebView pergunta antes de falar com o loopback a partir de outra origem
  if (req.get('access-control-request-private-network')) res.set('Access-Control-Allow-Private-Network', 'true');
  next();
});
app.use(cors({
  origin(origin, callback) {
    if (allowOrigin(origin)) return callback(null, true);
    return callback(new HttpError(403, `Origem não permitida pelo worker local: ${origin}`));
  },
  methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
  allowedHeaders: ['Accept', 'Authorization', 'Content-Type'],
  maxAge: 600
}));
app.use(express.json({ limit: '22mb', strict: true }));
app.use((req, res, next) => {
  if (req.path === '/healthz' || !WORKER_TOKEN) return next();
  const provided = Buffer.from(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(WORKER_TOKEN);
  if (provided.length !== expected.length || !timingSafeEqual(expected, provided)) {
    return res.status(401).json({ ok: false, error: 'Token do worker inválido ou ausente.' });
  }
  return next();
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

/** Só dígitos com DDI. Sem “+”, 10 ou 11 dígitos são tratados como DDD + número do Brasil. */
function normalizePhone(value) {
  const raw = String(value ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  const international = raw.startsWith('+') || raw.startsWith('00');
  if (raw.startsWith('00')) digits = digits.slice(2);
  if (!international && (digits.length === 10 || digits.length === 11)) digits = `55${digits}`;
  if (!/^\d{10,15}$/.test(digits)) throw new HttpError(400, `Telefone inválido: informe DDI + DDD + número (10 a 15 dígitos). Recebido: "${raw.slice(0, 30)}".`);
  return digits;
}

/** O WhatsApp devolve 8 caracteres alfanuméricos (ex.: 89GV-C3XB). */
function formatPairCode(value) {
  const code = String(value || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  if (code.length !== 8) throw new HttpError(502, `O WhatsApp devolveu um código de pareamento inesperado: "${String(value || '').slice(0, 20)}".`);
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const hasSession = () => !!(authState?.creds?.registered || authState?.creds?.account);

function sessionStatus() {
  const userId = String(currentUser?.id || '');
  const connected = connectionState === 'connected' && !!socket;
  return {
    ok: true,
    connected,
    linked: hasSession(),
    status: connectionState,
    session_id: 'local',
    phone: (userId && userId.split(':')[0].split('@')[0]) || pairing?.phone || null,
    name: currentUser?.name || currentUser?.notify || null,
    code: pairing?.code || null,
    error: sessionError,
    last_error: lastError(),
    version: VERSION
  };
}

function requireConnected() {
  if (socket && connectionState === 'connected') return socket;
  if (connectionState !== 'disconnected') throw new HttpError(409, 'O WhatsApp ainda está conectando. Tente de novo em alguns segundos.');
  throw new HttpError(409, hasSession() && sessionError ? sessionError : 'Nenhuma conta WhatsApp conectada. Faça o pareamento em Contas WhatsApp.');
}

function withTimeout(promise, milliseconds, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new HttpError(504, message)), milliseconds); })
  ]).finally(() => clearTimeout(timer));
}

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

/** Devolve o socket existente ou abre um. Chamadas simultâneas recebem a mesma promessa. */
async function ensureSocket() {
  if (socket) return socket;
  if (socketStartPromise) return socketStartPromise;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  socketStartPromise = (async () => {
    await fs.mkdir(AUTH_DIR, { recursive: true, mode: 0o700 });
    await fs.chmod(AUTH_DIR, 0o700).catch(() => {});
    const auth = await useMultiFileAuthState(AUTH_DIR);
    authState = auth.state;
    const client = createSocket({
      auth: auth.state,
      logger: pino({ level: 'silent' }),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      connectTimeoutMs: 30_000,
      defaultQueryTimeoutMs: 30_000
    });
    socket = client;
    connectionState = 'connecting';
    client.ev.on('creds.update', () => {
      if (client !== socket) return; // um socket encerrado não pode regravar a pasta
      Promise.resolve(auth.saveCreds()).catch(error => log('error', 'auth_info', `Não foi possível gravar a sessão: ${describeError(error)}`));
    });
    client.ev.on('connection.update', update => onConnectionUpdate(client, update));
    client.ev.on('contacts.upsert', cacheContacts);
    client.ev.on('contacts.update', cacheContacts);
    client.ev.on('chats.upsert', cacheChats);
    client.ev.on('messaging-history.set', event => {
      cacheContacts(event?.contacts || []);
      cacheChats(event?.chats || []);
    });
    client.ev.on('messages.update', updates => {
      for (const { key, update } of updates || []) {
        if (key?.id && update?.status !== undefined) noteDelivery(key.id, update.status, update.messageStubParameters?.[0]);
      }
    });
    // o Baileys só emite evento quando a mensagem é recusada; o aceite do servidor chega neste nó
    client.ws?.on?.('CB:ack,class:message', node => {
      if (node?.attrs?.id) noteDelivery(node.attrs.id, node.attrs.error ? 0 : 2, node.attrs.error);
    });
    return client;
  })().finally(() => { socketStartPromise = null; });
  return socketStartPromise;
}

async function closeSocket(reason) {
  if (socketStartPromise) await socketStartPromise.catch(() => {});
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  const old = socket;
  socket = null;
  currentUser = null;
  connectionState = 'disconnected';
  if (old) await Promise.resolve(old.end(new Error(reason))).catch(() => {});
}

function cacheContacts(records) {
  if (!Array.isArray(records)) return;
  for (const record of records) {
    const id = String(record?.id || '');
    if (!id || id.endsWith('@g.us') || id.endsWith('@broadcast')) continue;
    contactsCache.set(id, {
      number: id.split(':')[0].split('@')[0],
      name: String(record.name || record.notify || record.verifiedName || '')
    });
  }
}

function cacheChats(records) {
  if (!Array.isArray(records)) return;
  for (const record of records) {
    const id = String(record?.id || '');
    if (!id) continue;
    chatsCache.set(id, {
      id,
      name: String(record.name || record.subject || record.id),
      unread_count: Math.max(0, Number(record.unreadCount || 0))
    });
  }
}

function scheduleReconnect() {
  if (reconnectTimer || socket) return;
  const delay = Math.min(30_000, timing.reconnect * (2 ** Math.min(reconnectAttempt++, 5)));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureSocket().catch(error => {
      sessionError = `Falha ao reabrir a sessão: ${describeError(error)}`;
      log('error', 'conexao', sessionError);
      connectionState = 'reconnecting';
      scheduleReconnect();
    });
  }, delay);
  reconnectTimer.unref?.();
}

const CLOSE_REASONS = {
  [DisconnectReason.loggedOut]: 'O WhatsApp removeu este aparelho (401). Gere um novo código de pareamento.',
  [DisconnectReason.connectionReplaced]: 'Outra instância abriu a mesma sessão (440 conflict). Encerre o outro worker e toque em Reconectar.',
  [DisconnectReason.forbidden]: 'O WhatsApp recusou esta conta (403). Verifique se o número está restrito.',
  [DisconnectReason.multideviceMismatch]: 'A sessão salva é incompatível (411). Desconecte e pareie novamente.'
};

function onConnectionUpdate(client, update) {
  if (client !== socket) return; // eventos atrasados de um socket substituído
  if (update.qr) pairing?.onReady?.();
  if (update.connection === 'open') {
    reconnectAttempt = 0;
    pairing = null;
    sessionError = null;
    connectionState = 'connected';
    currentUser = client.user || null;
    log('info', 'conexao', `WhatsApp conectado: ${maskPhone(sessionStatus().phone)}`);
    return;
  }
  if (update.connection !== 'close') return;

  const error = update.lastDisconnect?.error;
  const code = Number(error?.output?.statusCode || error?.data?.statusCode || 0);
  const reason = describeError(error || 'conexão encerrada');
  socket = null;
  currentUser = null;

  // depois do pareamento o WhatsApp manda reiniciar (515): reabre já com as credenciais novas
  if (code === DisconnectReason.restartRequired) {
    if (pairing) pairing.code = null;
    connectionState = 'connecting';
    void ensureSocket().catch(failure => { log('error', 'conexao', describeError(failure)); connectionState = 'reconnecting'; scheduleReconnect(); });
    return;
  }
  if (CLOSE_REASONS[code]) {
    pairing?.onFail?.(new HttpError(502, CLOSE_REASONS[code]));
    pairing = null;
    sessionError = CLOSE_REASONS[code];
    connectionState = 'disconnected';
    log('error', 'conexao', sessionError, { code });
    if (code === DisconnectReason.loggedOut) void clearAuth();
    return;
  }
  if (!hasSession()) {
    // sem conta vinculada não há o que reconectar: o código venceu ou a rede caiu
    const hadCode = !!pairing?.code;
    sessionError = hadCode ? 'O código de pareamento expirou. Gere um novo código.' : `Não foi possível conectar ao WhatsApp: ${reason}`;
    pairing?.onFail?.(new HttpError(502, sessionError));
    pairing = null;
    connectionState = 'disconnected';
    log('error', 'pareamento', sessionError, { code });
    return;
  }
  connectionState = 'reconnecting';
  sessionError = `Conexão com o WhatsApp perdida, reconectando: ${reason}`;
  log('error', 'conexao', sessionError, { code });
  scheduleReconnect();
}

/** Conta já vinculada em disco; credenciais de um pareamento incompleto não contam. */
async function savedSession() {
  const creds = await fs.readFile(path.join(AUTH_DIR, 'creds.json'), 'utf8').then(JSON.parse).catch(() => null);
  return !!(creds?.registered || creds?.account);
}

async function clearAuth() {
  authState = null;
  await fs.rm(AUTH_DIR, { recursive: true, force: true }).catch(error => log('error', 'auth_info', describeError(error)));
}

async function requestPairing(phone) {
  if (connectionState === 'connected') throw new HttpError(409, 'Já existe uma conta conectada. Desconecte antes de parear outra.');
  if (hasSession() || await savedSession()) throw new HttpError(409, 'Já existe uma conta vinculada, mas ela está fora do ar. Toque em Reconectar, ou desconecte antes de parear outra.');
  // um pareamento abandonado deixa credenciais pela metade, e o WhatsApp recusaria o próximo código
  await closeSocket('Novo pareamento solicitado.');
  await clearAuth();
  sessionError = null;
  let ready;
  const opened = new Promise((resolve, reject) => { ready = { onReady: resolve, onFail: reject }; });
  opened.catch(() => {});
  pairing = { phone, code: null, ...ready };
  const client = await ensureSocket();
  await withTimeout(opened, timing.pairing, 'O WhatsApp não respondeu a tempo. Confira a internet e tente novamente.');
  const code = formatPairCode(await client.requestPairingCode(phone));
  if (!pairing) throw new HttpError(502, sessionError || 'A conexão caiu enquanto o código era gerado.');
  pairing.code = code;
  connectionState = 'awaiting_code';
  log('info', 'pareamento', `Código gerado para ${maskPhone(phone)}`);
  return { ...sessionStatus(), code };
}

async function disconnectSession() {
  if (isActive(activeJob)) activeJob.stopRequested = true;
  const old = connectionState === 'connected' ? socket : null;
  if (old) socket = null; // o logout também emite um 401, que aqui não é erro
  if (old) await withTimeout(Promise.resolve(old.logout()), 10_000, 'logout').catch(error => log('error', 'logout', describeError(error)));
  await closeSocket('Sessão encerrada pelo usuário.');
  await clearAuth();
  pairing = null;
  sessionError = null;
  resolvedJids.clear();
  return sessionStatus();
}

/* ---- confirmação de envio ---- */
const DELIVERY_NAMES = { 0: 'error', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'played' };
const NACKS = {
  463: 'o WhatsApp restringiu esta conta para iniciar conversas com quem ainda não falou com ela',
  479: 'sessão do destinatário desatualizada; tente de novo'
};

function delivery(id) {
  if (!deliveries.has(id)) {
    deliveries.set(id, { status: 1, code: null, waiters: new Set() });
    if (deliveries.size > 5000) deliveries.delete(deliveries.keys().next().value);
  }
  return deliveries.get(id);
}

function noteDelivery(id, status, code = null) {
  const item = delivery(id);
  if (status === 0) { item.status = 0; item.code = code; }
  else if (item.status === 0) return;
  else item.status = Math.max(item.status, status);
  for (const check of [...item.waiters]) check();
}

/** Resolve com o estado atual quando a mensagem atinge o nível pedido, é recusada ou o tempo acaba. */
function waitDelivery(id, level, milliseconds) {
  const item = delivery(id);
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); item.waiters.delete(check); resolve(item); };
    const check = () => { if (item.status === 0 || item.status >= level) done(); };
    const timer = setTimeout(done, milliseconds);
    item.waiters.add(check);
    check();
  });
}

/** O número digitado nem sempre é o endereço da conta (ex.: nono dígito no Brasil): pergunta ao WhatsApp. */
async function resolveJid(client, phone) {
  if (resolvedJids.has(phone)) return resolvedJids.get(phone);
  let found;
  try { found = await client.onWhatsApp(phone); }
  catch (error) { throw new HttpError(502, `Não foi possível verificar o número no WhatsApp: ${describeError(error)}`); }
  const match = Array.isArray(found) ? found.find(item => item?.exists) : null;
  if (!match?.jid) throw new HttpError(404, `O número ${phone} não tem WhatsApp.`);
  resolvedJids.set(phone, match.jid);
  return match.jid;
}

async function deliver(client, jid, content) {
  let message;
  try { message = await client.sendMessage(jid, content); }
  catch (error) { throw new HttpError(502, `Falha ao enviar pelo WhatsApp: ${describeError(error)}`); }
  const messageId = String(message?.key?.id || '');
  if (!messageId) throw new HttpError(502, 'O WhatsApp não gerou um identificador para a mensagem.');
  const result = await waitDelivery(messageId, 2, timing.ack);
  if (result.status === 0) throw new HttpError(502, `Mensagem recusada pelo WhatsApp (código ${result.code || '?'})${NACKS[result.code] ? `: ${NACKS[result.code]}` : ''}.`, { messageId });
  if (result.status < 2) throw new HttpError(504, 'O WhatsApp não confirmou o recebimento da mensagem. Confira a conversa antes de reenviar.', { messageId });
  return messageId;
}

/** Envia texto, anexo e enquete na ordem; nada é cortado: texto que não cabe na legenda vai em seguida. */
async function sendContent(client, jid, { text = '', attachment = null, poll = null }) {
  let messageId = '';
  const parts = [];
  const fitsCaption = attachment && !isAudio(attachment) && text.length <= MAX_CAPTION_LENGTH;
  if (attachment) parts.push(buildMediaContent(attachment, fitsCaption ? text : ''));
  if (text.trim() && !fitsCaption) parts.push({ text });
  if (poll) parts.push({ poll: { name: poll.question, values: poll.options, selectableCount: 1 } });
  for (const [index, part] of parts.entries()) {
    if (index) await wait(timing.afterMedia);
    messageId = await deliver(client, jid, part);
  }
  return messageId;
}

async function fetchMedia(mediaUrl) {
  const raw = String(mediaUrl);
  if (raw.startsWith('data:')) return cleanAttachment({ data_url: raw, type: mediaType(raw.slice(5).split(/[;,]/)[0]), name: 'anexo' });
  let url;
  try { url = new URL(raw); } catch { throw new HttpError(400, 'mediaUrl inválida.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new HttpError(400, 'mediaUrl precisa começar com http://, https:// ou data:.');
  let response;
  try { response = await fetch(url, { signal: AbortSignal.timeout(30_000) }); }
  catch (error) { throw new HttpError(502, `Não foi possível baixar mediaUrl: ${describeError(error?.cause || error)}`); }
  if (!response.ok) throw new HttpError(502, `Não foi possível baixar mediaUrl: HTTP ${response.status}`);
  if (Number(response.headers.get('content-length') || 0) > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'O arquivo de mediaUrl passa de 15 MB.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'O arquivo de mediaUrl passa de 15 MB.');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(502, 'mediaUrl devolveu um arquivo vazio.');
  const mime = String(response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  let name = 'anexo';
  try { name = decodeURIComponent(url.pathname.split('/').pop() || '') || name; } catch { /* nome mal codificado */ }
  return { buffer: Buffer.concat(chunks), mime, type: mediaType(mime), name: name.slice(0, 120), caption: '' };
}

const mediaType = mime => /^(image|video)\//.test(mime) ? 'image' : /^audio\//.test(mime) ? 'audio' : 'doc';
const isAudio = attachment => attachment.type === 'audio' || attachment.mime.startsWith('audio/');

function getGroups() {
  const client = requireConnected();
  return client.groupFetchAllParticipating().then(records => Object.entries(records || {}).map(([id, group]) => ({
    id,
    name: String(group.subject || group.name || id),
    participants_count: Array.isArray(group.participants) ? group.participants.length : 0,
    can_send: true
  })).sort((a, b) => a.name.localeCompare(b.name)));
}

function cleanPoll(poll) {
  if (!poll || typeof poll !== 'object') return null;
  const question = String(poll.question || poll.name || '').trim().slice(0, 180);
  const options = Array.isArray(poll.options) ? poll.options.map(value => String(value?.text ?? value ?? '').trim()).filter(Boolean).slice(0, 12) : [];
  if (!question && options.length === 0) return null;
  if (!question || options.length < 2) throw new HttpError(400, 'Uma enquete precisa de uma pergunta e pelo menos duas opções.');
  return { question, options };
}

function cleanAttachment(attachment) {
  if (!attachment || typeof attachment !== 'object' || !attachment.data_url) return null;
  const dataUrl = String(attachment.data_url);
  const match = dataUrl.match(/^data:([^;,]+)?;base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new HttpError(400, 'Anexo inválido; envie um arquivo de até 15 MB.');
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (!buffer.length || buffer.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'O anexo precisa ter até 15 MB.');
  const mime = String(match[1] || attachment.mime || 'application/octet-stream').toLowerCase();
  const type = String(attachment.type || 'image');
  if (!['image', 'doc', 'audio'].includes(type)) throw new HttpError(400, 'Tipo de anexo não suportado.');
  return {
    buffer,
    mime,
    type,
    name: path.basename(String(attachment.name || 'anexo')).replace(/[\r\n]/g, '').slice(0, 120) || 'anexo',
    caption: String(attachment.caption || '').slice(0, 1024)
  };
}

const varKey = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function cleanVars(vars) {
  const result = {};
  if (vars && typeof vars === 'object') for (const [key, value] of Object.entries(vars).slice(0, 40)) if (varKey(key)) result[varKey(key)] = String(value ?? '').slice(0, 500);
  return result;
}

/** Um destinatário inválido não derruba a campanha: ele entra na lista já com o próprio erro. */
function cleanRecipient(item, mode, index) {
  const base = { ref: String(item?.ref || index), name: String(item?.name || '').slice(0, 100), number: '', groupId: '', jid: '', vars: cleanVars(item?.vars), invalid: '' };
  if (mode === 'chat') {
    try { base.number = normalizePhone(item?.number ?? item?.phone); }
    catch (error) { base.number = String(item?.number ?? item?.phone ?? '').slice(0, 30); base.invalid = error.message; }
    return base;
  }
  base.groupId = String(item?.group_id || '');
  if (/^\d{5,30}(?:-[\d-]+)?@g\.us$/.test(base.groupId)) base.jid = base.groupId;
  else base.invalid = `ID de grupo inválido: "${base.groupId.slice(0, 40)}".`;
  return base;
}

const bounded = (value, min, max, fallback) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) && value !== '' && value !== null ? Number(value) : fallback));

function prepareCampaign(payload) {
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Corpo da campanha inválido.');
  const mode = ['chat', 'groups'].includes(payload.mode) ? payload.mode : '';
  if (!mode) throw new HttpError(400, 'Modo da campanha inválido: use "chat" ou "groups".');
  if (!Array.isArray(payload.recipients) || !payload.recipients.length) throw new HttpError(400, 'Selecione ao menos um destinatário.');
  if (payload.recipients.length > MAX_RECIPIENTS) throw new HttpError(413, `A campanha tem ${payload.recipients.length} destinatários e o limite do worker é ${MAX_RECIPIENTS} (variável MAX_RECIPIENTS).`);
  const recipients = payload.recipients.map((item, index) => cleanRecipient(item, mode, index));
  // coluna que existe para uns e falta para outros vira texto vazio, nunca {coluna} na mensagem
  const names = new Set(recipients.flatMap(item => Object.keys(item.vars)));
  for (const item of recipients) for (const name of names) item.vars[name] ??= '';
  const attachment = cleanAttachment(payload.attachment);
  let messages = (Array.isArray(payload.messages) ? payload.messages.slice(0, 5) : []).map(message => ({
    text: String(message?.text || '').slice(0, MAX_MESSAGE_LENGTH),
    poll: cleanPoll(message?.poll)
  })).filter(message => message.text.trim() || message.poll);
  if (!messages.length && attachment) messages = [{ text: '', poll: null }];
  if (!messages.length) throw new HttpError(400, 'Escreva pelo menos uma mensagem, enquete ou anexe um arquivo.');
  const delays = payload.delays || {};
  const first = bounded(delays.min, 8, 3600, 8);
  const second = bounded(delays.max, 8, 3600, 15);
  return {
    mode,
    recipients,
    messages,
    attachment,
    delays: {
      min: Math.min(first, second),
      max: Math.max(first, second),
      batch: Math.round(bounded(delays.batch, 1, 20, 15)),
      pause: Math.round(bounded(delays.pause, 60, 86_400, 60))
    },
    scheduledAt: payload.scheduled_at ? new Date(payload.scheduled_at).toISOString() : null,
    name: String(payload.name || '').slice(0, 80)
  };
}

function formatLocalParts(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(now));
  return {
    data: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now),
    hora: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(now),
    saudacao: hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
  };
}

function renderTemplate(text, recipient, now = new Date()) {
  const local = formatLocalParts(now);
  const values = {
    data: local.data,
    hora: local.hora,
    saudacao: local.saudacao,
    random_num: String(randomInt(1000, 10_000)),
    ...recipient.vars, // uma coluna "data" da planilha vale mais que a data de hoje
    nome: recipient.name || '',
    numero: recipient.number || recipient.groupId || '',
    grupo: recipient.name || ''
  };
  return String(text || '').replace(/\{([^{}\n]{1,60})\}/g, (match, key) => values[varKey(key)] ?? match);
}

function buildMediaContent(attachment, text) {
  const caption = String(text || attachment.caption || '').slice(0, MAX_CAPTION_LENGTH);
  const { buffer, mime } = attachment;
  if (isAudio(attachment)) return { audio: buffer, mimetype: mime, ptt: false };
  if (attachment.type !== 'doc' && mime.startsWith('image/')) return { image: buffer, mimetype: mime, caption };
  if (attachment.type !== 'doc' && mime.startsWith('video/')) return { video: buffer, mimetype: mime, caption };
  return { document: buffer, mimetype: mime, fileName: attachment.name, caption };
}

/* ---- fila da campanha: um destinatário por vez, com atraso, lotes, pausa e cancelamento ---- */

/** Espera o tempo pedido, parando o relógio enquanto a campanha está pausada. */
async function waitForResume(job, milliseconds = 0) {
  let remaining = Math.max(0, milliseconds);
  while (!job.stopRequested && (job.pauseRequested || remaining > 0)) {
    const slice = Math.min(timing.tick, remaining || timing.tick);
    await wait(slice);
    if (!job.pauseRequested) remaining -= slice;
  }
}

/** Queda de conexão não vira uma lista de falhas: a fila espera o worker reconectar. */
async function connectedClient(job) {
  let waited = 0;
  while (connectionState !== 'connected' || !socket) {
    if (job.stopRequested) return null;
    if (connectionState === 'disconnected' || waited >= timing.reconnectWait) {
      throw new HttpError(409, sessionError || 'A conta WhatsApp foi desconectada durante a campanha.');
    }
    job.message = 'Aguardando o WhatsApp reconectar…';
    await wait(timing.tick);
    waited += timing.tick;
  }
  return socket;
}

function publicJob(job, full = false) {
  if (!job) return { ok: true, status: 'idle', sent: 0, failed: 0, total: 0, progress: 0, results: [] };
  const done = job.results.filter(item => item.status !== 'pending');
  return {
    ok: true,
    job_id: job.id,
    status: job.status,
    sent: job.sent,
    failed: job.failed,
    total: job.total,
    progress: job.total ? Math.round(((job.sent + job.failed) / job.total) * 100) : 0,
    message: job.message,
    last_error: job.lastError,
    next_at: job.nextAt,
    results: full ? job.results : done.slice(-30),
    started_at: job.startedAt,
    updated_at: job.updatedAt
  };
}

async function runJob(job, campaign) {
  const touch = message => { job.message = message; job.updatedAt = new Date().toISOString(); };
  job.status = job.pauseRequested ? 'paused' : 'running';
  job.startedAt = new Date().toISOString();
  log('info', 'campanha', `Início: ${job.total} destinatário(s)`, { job_id: job.id });
  const pause = async seconds => {
    job.nextAt = new Date(Date.now() + seconds * timing.second).toISOString();
    await waitForResume(job, seconds * timing.second);
    job.nextAt = null;
  };
  let attempted = 0;
  try {
    for (const [index, recipient] of campaign.recipients.entries()) {
      const result = job.results[index];
      if (!recipient.invalid) {
        if (attempted) {
          const batchEnd = attempted % campaign.delays.batch === 0;
          const seconds = randomInt(campaign.delays.min, campaign.delays.max + 1) + (batchEnd ? campaign.delays.pause : 0);
          touch(batchEnd ? `Pausa entre lotes: ${seconds} s` : `Próximo envio em ${seconds} s`);
          await pause(seconds);
        }
        await waitForResume(job);
      }
      if (job.stopRequested) break;
      try {
        if (recipient.invalid) throw new HttpError(400, recipient.invalid);
        const client = await connectedClient(job);
        if (!client) break;
        attempted++;
        touch(`Enviando para ${recipient.name || recipient.number || recipient.groupId}`);
        const message = campaign.messages[index % campaign.messages.length];
        const jid = recipient.jid || await resolveJid(client, recipient.number);
        result.messageId = await sendContent(client, jid, {
          text: renderTemplate(message.text, recipient),
          attachment: campaign.attachment,
          poll: message.poll && { question: renderTemplate(message.poll.question, recipient), options: message.poll.options.map(option => renderTemplate(option, recipient)) }
        });
        result.status = 'sent';
        job.sent++;
      } catch (error) {
        if (connectionState === 'disconnected' && !recipient.invalid) throw error; // sem conta não há o que tentar nos próximos
        result.status = 'failed';
        result.http = Number(error?.status) || 500;
        result.error = String(error?.message || 'Falha no envio.').slice(0, 300);
        result.messageId = error?.extra?.messageId || result.messageId;
        job.failed++;
        job.lastError = { at: new Date().toISOString(), number: result.number, name: result.name, http: result.http, error: result.error };
        log('error', 'envio', `${maskPhone(recipient.number || recipient.groupId)}: ${result.error}`, { http: result.http, job_id: job.id });
      }
      result.at = new Date().toISOString();
      job.updatedAt = result.at;
    }
    job.status = job.stopRequested ? 'stopped' : job.failed ? 'completed_with_errors' : 'completed';
    touch(job.stopRequested ? 'Campanha cancelada.' : job.failed ? `Campanha concluída com ${job.failed} falha(s).` : 'Campanha concluída.');
    log('info', 'campanha', `${job.message} Enviadas: ${job.sent}/${job.total}`, { job_id: job.id });
  } catch (error) {
    job.status = 'failed';
    touch(`Campanha interrompida: ${String(error?.message || error).slice(0, 300)}`);
    job.lastError = { at: job.updatedAt, http: Number(error?.status) || 500, error: job.message };
    log('error', 'campanha', job.message, { job_id: job.id });
  } finally {
    job.nextAt = null;
    if (activeJob?.id === job.id) activeJob = null;
  }
}

function createJob(payload) {
  const campaign = prepareCampaign(payload);
  requireConnected();
  if (isActive(activeJob)) throw new HttpError(409, 'Já existe uma campanha em andamento. Aguarde ou cancele antes de iniciar outra.', { job_id: activeJob.id });
  const job = {
    id: randomUUID(), status: 'queued', sent: 0, failed: 0, total: campaign.recipients.length,
    message: 'Campanha na fila.', lastError: null, nextAt: null, startedAt: null, updatedAt: new Date().toISOString(),
    stopRequested: false, pauseRequested: false,
    results: campaign.recipients.map(item => ({ ref: item.ref, number: item.number || item.groupId, name: item.name, status: 'pending' }))
  };
  jobs.set(job.id, job);
  activeJob = job;
  latestJob = job;
  while (jobs.size > 20) jobs.delete(jobs.keys().next().value);
  setImmediate(() => { void runJob(job, campaign); });
  return job;
}

function controlledJob(req, verb) {
  const job = jobs.get(String(req.body?.job_id || activeJob?.id || ''));
  if (!isActive(job)) throw new HttpError(404, `Não há campanha ativa para ${verb}.`);
  job.updatedAt = new Date().toISOString();
  return job;
}

async function loadSchedules() {
  if (schedulesLoaded) return schedules;
  schedulesLoaded = true;
  try {
    const parsed = JSON.parse(await fs.readFile(SCHEDULES_FILE, 'utf8'));
    schedules = Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error?.code !== 'ENOENT') log('error', 'agenda', 'Não foi possível ler schedules.json; as agendas permanecem vazias.');
    schedules = [];
  }
  return schedules;
}

async function saveSchedules() {
  const temp = `${SCHEDULES_FILE}.tmp`;
  await fs.writeFile(temp, JSON.stringify(schedules, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temp, SCHEDULES_FILE);
  try { await fs.chmod(SCHEDULES_FILE, 0o600); } catch { /* best effort */ }
}

function publicSchedule(item) {
  return {
    id: item.id,
    schedule_id: item.id,
    name: item.name,
    status: item.status,
    scheduled_at: item.scheduled_at,
    job_id: item.job_id || null,
    error: item.error || null
  };
}

async function dispatchSchedule(item) {
  try {
    const job = createJob(item.payload);
    item.job_id = job.id;
    item.status = 'running';
    item.error = null;
  } catch (error) {
    item.status = error?.status === 409 ? 'waiting_connection' : 'failed';
    item.error = String(error?.message || 'Falha ao iniciar agendamento.').slice(0, 300);
  }
  await saveSchedules();
}

async function tickSchedules() {
  try {
    await loadSchedules();
    for (const item of schedules) {
      if (['scheduled', 'waiting_connection'].includes(item.status) && Date.parse(item.scheduled_at) <= Date.now()) {
        const before = item.error;
        await dispatchSchedule(item);
        if (item.error && item.error !== before) log('error', 'agenda', `${item.name}: ${item.error}`);
      } else if (item.status === 'running' && item.job_id) {
        const job = jobs.get(item.job_id);
        if (isActive(job)) continue;
        item.status = job ? job.status : 'failed';
        if (!job) item.error = 'O worker foi reiniciado durante esta campanha.';
        await saveSchedules();
      }
    }
  } catch (error) {
    log('error', 'agenda', describeError(error));
  }
}

function scheduleInput(body) {
  const campaign = prepareCampaign(body);
  const scheduledAt = new Date(body.scheduled_at || '').getTime();
  if (!Number.isFinite(scheduledAt) || scheduledAt <= Date.now()) throw new HttpError(400, 'O agendamento precisa estar em uma data futura válida.');
  campaign.scheduledAt = new Date(scheduledAt).toISOString();
  campaign.name = String(body.name || 'Campanha agendada').trim().slice(0, 80);
  return campaign;
}

async function handleTool(toolId, body) {
  const allowed = new Set(['e1', 'e2', 'e3', 'e4', 'e5', 'g1', 'g2', 'g3', 'g4', 'g5', 'a1', 'a2', 'a3', 'a4', 'a5', 'l1', 'l2', 'l3', 'l4', 'l5']);
  if (!allowed.has(toolId)) throw new HttpError(404, 'Ferramenta desconhecida.');
  if (toolId === 'e1') return { groups: await getGroups(), message: 'Grupos da sessão conectada carregados. O worker não estima atividade nem inventa membros.' };
  if (toolId === 'e2') return { contacts: [...contactsCache.entries()].map(([id, contact]) => ({ id, ...contact })), message: 'Contatos recebidos pela sessão atual do WhatsApp.' };
  if (toolId === 'e4') return { conversations: [...chatsCache.values()], message: 'Conversas presentes no cache da sessão atual.' };
  if (toolId === 'g4') {
    const query = String(body.query || '').trim().toLowerCase();
    const groups = await getGroups();
    return { groups: query ? groups.filter(group => group.name.toLowerCase().includes(query)) : groups, message: 'Pesquisa limitada aos grupos em que a conta já participa.' };
  }
  if (toolId === 'a2') {
    const numbers = Array.isArray(body.numbers) ? body.numbers : [];
    const seen = new Set();
    const valid = [];
    const invalid = [];
    for (const value of numbers) {
      let digits = '';
      try { digits = normalizePhone(value); } catch { /* vai para a lista de inválidos */ }
      if (!digits || seen.has(digits)) invalid.push(String(value || ''));
      else { seen.add(digits); valid.push(digits); }
    }
    return { valid, invalid, message: `${valid.length} número(s) válido(s), ${invalid.length} inválido(s) ou duplicado(s).` };
  }
  if (toolId === 'a3' || toolId === 'a4') {
    return { message: 'Este recurso só oferece cadência responsável. Não simula atividade, não contorna limites e não envia mensagens sem confirmação.' };
  }
  if (toolId === 'l5') {
    await loadSchedules();
    return { schedules: schedules.map(publicSchedule), message: 'Agendamentos locais do worker.' };
  }
  if (toolId === 'l4') {
    const raw = Array.isArray(body.links) ? body.links : [];
    if (!raw.length || raw.length > 10) throw new HttpError(400, 'Informe de 1 a 10 convites de grupo para validar.');
    const client = requireConnected();
    const results = [];
    for (const value of raw) {
      const text = String(value || '').trim();
      const code = text.match(/(?:chat\.whatsapp\.com\/|^)([A-Za-z0-9_-]{10,})/)?.[1];
      if (!code) { results.push({ input: text.slice(0, 120), valid: false }); continue; }
      try {
        const info = await client.groupGetInviteInfo(code);
        results.push({ input: text.slice(0, 120), valid: true, name: String(info.subject || ''), id: String(info.id || '') });
      } catch {
        results.push({ input: text.slice(0, 120), valid: false });
      }
    }
    return { results, message: 'Convites verificados sem ingressar nos grupos.' };
  }
  if (toolId === 'a1') return { message: 'Bot de resposta automática não está ativo: configure regras explícitas e contatos autorizados antes de habilitar respostas.' };
  if (toolId === 'e3') throw new HttpError(501, 'A API não fornece presença ou atividade histórica confiável; este worker não inventa esse dado.');
  if (toolId === 'e5') throw new HttpError(501, 'O worker não mantém histórico de enquetes. Relatórios só ficam disponíveis após integrar uma fonte autorizada de dados.');
  if (['g1', 'g2', 'g3', 'g5', 'l1', 'l2', 'l3'].includes(toolId)) {
    throw new HttpError(501, 'Esta ferramenta não é executada pelo worker local. Nenhum scraping, ingresso em grupo ou adição em massa será simulado.');
  }
  return { message: 'Ação recebida.' };
}

app.get('/healthz', (_req, res) => res.json({ ok: true, service: 'was-a-sender-worker', version: VERSION }));
app.get(['/session/status', '/v1/session/status', '/v1/sessions/:id'], (_req, res) => res.json(sessionStatus()));
app.get('/logs', (_req, res) => res.json({ ok: true, version: VERSION, last_error: lastError(), logs: logs.slice(-100) }));

app.post(['/pair-code', '/v1/sessions/pairing-code'], asyncRoute(async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  if (pairingPromise) throw new HttpError(409, 'Um código já está sendo gerado. Aguarde alguns segundos.');
  pairingPromise = requestPairing(phone);
  try {
    res.json(await pairingPromise);
  } catch (error) {
    // falhou no meio: não deixa um socket sem dono preso à pasta da sessão
    if (pairing) { pairing = null; await closeSocket('Falha no pareamento.'); }
    if (connectionState !== 'connected' && !hasSession()) sessionError = String(error?.message || error);
    throw error instanceof HttpError ? error : new HttpError(502, `O WhatsApp recusou o pareamento: ${describeError(error)}`);
  } finally {
    pairingPromise = null;
  }
}));
app.post('/session/reconnect', asyncRoute(async (_req, res) => {
  if (connectionState !== 'connected') {
    await closeSocket('Reconexão solicitada.');
    if (!await savedSession()) throw new HttpError(409, 'Não há sessão salva. Gere um código de pareamento.');
    sessionError = null;
    reconnectAttempt = 0;
    await ensureSocket();
  }
  res.json(sessionStatus());
}));
app.post(['/session/disconnect', '/v1/sessions/:id/disconnect'], asyncRoute(async (_req, res) => res.json(await disconnectSession())));
app.post('/v1/sessions/:id/confirm', (_req, res) => res.status(connectionState === 'connected' ? 200 : 202).json(sessionStatus()));

/**
 * POST /send { phone, message, mediaUrl?, poll?, waitDelivery? }
 * ok:true só depois que o servidor do WhatsApp aceita a mensagem. Com waitDelivery, espera também
 * a entrega no aparelho; `delivery` diz até onde a mensagem chegou.
 */
app.post('/send', asyncRoute(async (req, res) => {
  const body = req.body || {};
  const target = String(body.phone ?? '');
  const phone = target.endsWith('@g.us') ? target : normalizePhone(target);
  const text = String(body.message ?? '');
  if (text.length > MAX_MESSAGE_LENGTH) throw new HttpError(400, `A mensagem passa de ${MAX_MESSAGE_LENGTH} caracteres.`);
  const poll = cleanPoll(body.poll);
  if (!text.trim() && !body.mediaUrl && !poll) throw new HttpError(400, 'Informe message, mediaUrl ou poll.');
  requireConnected();
  const attachment = body.mediaUrl ? await fetchMedia(body.mediaUrl) : null;
  const client = requireConnected();
  const jid = phone === target && phone.endsWith('@g.us') ? phone : await resolveJid(client, phone);
  const messageId = await sendContent(client, jid, { text, attachment, poll });
  const state = body.waitDelivery ? await waitDelivery(messageId, 3, timing.delivery) : delivery(messageId);
  log('info', 'envio', `${maskPhone(phone)}: ${DELIVERY_NAMES[state.status]}`);
  res.json({ ok: true, messageId, delivery: DELIVERY_NAMES[state.status] });
}));
app.get('/messages/:id', (req, res, next) => {
  const item = deliveries.get(String(req.params.id));
  if (!item) return next(new HttpError(404, 'Mensagem não encontrada neste worker.'));
  return res.json({ ok: item.status !== 0, messageId: req.params.id, delivery: DELIVERY_NAMES[item.status], ...(item.code ? { error: `Recusada pelo WhatsApp (código ${item.code})` } : {}) });
});

app.get(['/groups', '/v1/groups'], asyncRoute(async (_req, res) => res.json({ ok: true, groups: await getGroups() })));
app.post('/v1/groups/extract', asyncRoute(async (_req, res) => res.json({ ok: true, groups: await getGroups() })));

app.post(['/campaigns/start', '/v1/campaigns'], (req, res) => {
  const job = createJob(req.body);
  res.status(202).json(publicJob(job));
});
app.get(['/campaigns/status', '/v1/campaigns/status'], (req, res) => res.json(publicJob(latestJob, req.query.full === '1')));
app.get('/v1/campaigns/:id', (req, res) => {
  const job = jobs.get(String(req.params.id));
  if (!job) throw new HttpError(404, 'Campanha não encontrada: o worker foi reiniciado depois que ela começou.');
  res.json(publicJob(job, req.query.full === '1'));
});
app.post(['/campaigns/pause', '/v1/campaigns/pause'], (req, res) => {
  const job = controlledJob(req, 'pausar');
  const action = String(req.body?.action || 'toggle');
  job.pauseRequested = action === 'pause' ? true : action === 'resume' ? false : !job.pauseRequested;
  job.status = job.pauseRequested ? 'paused' : 'running';
  res.json(publicJob(job));
});
app.post(['/campaigns/stop', '/v1/campaigns/stop'], (req, res) => {
  const job = controlledJob(req, 'cancelar');
  job.stopRequested = true;
  job.pauseRequested = false;
  job.message = 'Cancelando…';
  res.json(publicJob(job));
});

app.get('/v1/schedules', asyncRoute(async (_req, res) => {
  await loadSchedules();
  res.json({ ok: true, schedules: schedules.map(publicSchedule) });
}));
app.post('/v1/schedules', asyncRoute(async (req, res) => {
  await loadSchedules();
  const campaign = scheduleInput(req.body);
  const item = { id: randomUUID(), name: campaign.name, scheduled_at: campaign.scheduledAt, status: 'scheduled', job_id: null, error: null, payload: { ...req.body, scheduled_at: campaign.scheduledAt } };
  schedules.push(item);
  await saveSchedules();
  res.status(201).json(publicSchedule(item));
}));
app.put('/v1/schedules/:id', asyncRoute(async (req, res) => {
  const item = await findSchedule(req.params.id);
  if (item.status === 'running') throw new HttpError(409, 'Não é possível alterar um agendamento em execução.');
  const campaign = scheduleInput(req.body);
  Object.assign(item, { name: campaign.name, scheduled_at: campaign.scheduledAt, status: 'scheduled', job_id: null, error: null, payload: { ...req.body, scheduled_at: campaign.scheduledAt } });
  await saveSchedules();
  res.json(publicSchedule(item));
}));
app.post('/v1/schedules/:id/run', asyncRoute(async (req, res) => {
  const item = await findSchedule(req.params.id);
  const job = createJob(item.payload);
  Object.assign(item, { job_id: job.id, status: 'running', error: null });
  await saveSchedules();
  res.status(202).json({ ...publicSchedule(item), job_id: job.id });
}));

async function findSchedule(id) {
  await loadSchedules();
  const item = schedules.find(value => value.id === String(id));
  if (!item) throw new HttpError(404, 'Agendamento não encontrado.');
  return item;
}

app.post('/v1/tools/:id', asyncRoute(async (req, res) => res.json({ ok: true, ...await handleTool(String(req.params.id), req.body || {}) })));

app.use((req, _res, next) => next(new HttpError(404, `Rota inexistente no worker: ${req.method} ${req.path}`)));
app.use((error, req, res, _next) => {
  const status = Number(error?.status) || 500;
  const message = error?.type === 'entity.too.large' ? 'O conteúdo enviado passa do limite de 22 MB.'
    : error?.type === 'entity.parse.failed' ? 'JSON inválido no corpo da requisição.'
      : describeError(error?.status ? { message: error.message } : error);
  log('error', `${req.method} ${req.path}`, message, { http: status });
  res.status(status).json({ ok: false, error: message, ...error?.extra });
});

/** Só para testes: troca o Baileys por um socket falso e encurta as esperas. */
function configureForTests({ socketFactory, timings } = {}) {
  if (socketFactory) createSocket = socketFactory;
  Object.assign(timing, timings);
}

export { app, normalizePhone, formatPairCode, prepareCampaign, renderTemplate, isPrivateIpv4, sessionStatus, publicJob, startWorker, stopWorker, configureForTests };

async function startWorker() {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('PORT precisa estar entre 1 e 65535.');
  if (!isLoopbackOnlyHost(HOST) && !WORKER_TOKEN) throw new Error('Defina WORKER_TOKEN antes de expor o worker na rede local; use HOST=127.0.0.1 para modo somente neste dispositivo.');
  // a porta vem antes da sessão: um segundo worker para aqui e não disputa auth_info (440)
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(PORT, HOST, error => error ? reject(error) : resolve(instance));
    instance.once('error', reject);
  }).catch(error => {
    if (error?.code === 'EADDRINUSE') throw new Error(`A porta ${PORT} já está em uso: provavelmente outro worker está aberto. Encerre-o antes (pkill -f index.js).`);
    throw error;
  });
  await fs.mkdir(AUTH_DIR, { recursive: true, mode: 0o700 });
  await loadSchedules();
  console.log(`Was a Sender Worker ${VERSION} em http://${HOST}:${PORT} · sessão: ${AUTH_DIR}`);
  schedulerTimer = setInterval(() => { void tickSchedules(); }, 5_000);
  schedulerTimer.unref?.();
  if (await savedSession()) {
    void ensureSocket().catch(error => { sessionError = describeError(error); log('error', 'conexao', sessionError); connectionState = 'reconnecting'; scheduleReconnect(); });
  }
  return server;
}

async function stopWorker() {
  clearInterval(schedulerTimer);
  schedulerTimer = null;
  if (isActive(activeJob)) activeJob.stopRequested = true;
  await closeSocket('Worker encerrado.');
  if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
  server = null;
}

const real = file => { try { return realpathSync(file); } catch { return ''; } };
if (process.argv[1] && real(process.argv[1]) === real(FILE)) {
  // erro solto dentro do Baileys não pode derrubar a campanha nem sumir
  process.on('unhandledRejection', error => log('error', 'interno', describeError(error)));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stopWorker().finally(() => process.exit(0)); });
  startWorker().catch(error => {
    console.error(String(error?.message || 'Falha ao iniciar worker.'));
    process.exit(1);
  });
}
