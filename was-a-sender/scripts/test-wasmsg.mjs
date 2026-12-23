import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as fflate from 'fflate';

const HTML = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = HTML.indexOf('function safeArchiveEntryName(');
const end = HTML.indexOf('\nfunction exportBackup(', start);
assert.ok(start >= 0 && end > start, 'Was a Sender ZIP import/export functions are present');
let downloaded;
let lastToast = '';
let sequence = 0;
let campaigns = {};
const AppStore = {
  campaign(type) { return campaigns[type]; },
  save() {}
};
class FileReaderMock {
  async readAsDataURL(blob) {
    const bytes = Buffer.from(await blob.arrayBuffer());
    this.result = `data:${blob.type || 'application/octet-stream'};base64,${bytes.toString('base64')}`;
    this.onload?.();
  }
}
const context = vm.createContext({
  window: { fflate },
  AppStore,
  Router: { go() {} },
  showToast(message) { lastToast = String(message || ''); },
  async saveFile(name, data, mime) { downloaded = { name, data, mime }; return "Downloads"; },
  normalizeItem: (_type, item) => item,
  makeId: () => `wasmsg-test-${++sequence}`,
  Blob,
  FileReader: FileReaderMock,
  TextDecoder,
  TextEncoder,
  Uint8Array,
  DataView,
  Buffer,
  atob,
  console
});
vm.runInContext(HTML.slice(start, end), context, { filename: 'index.html:wasmsg-functions' });
const exportWasmsg = vm.runInContext('exportWasmsg', context);
const importWasmsg = vm.runInContext('importWasmsg', context);
const inspectWasmsgZip = vm.runInContext('inspectWasmsgZip', context);
const safeArchiveEntryName = vm.runInContext('safeArchiveEntryName', context);

function campaign(messages = []) {
  return {
    items: [], selected: [], activeMessage: 0,
    messages: Array.from({ length: 5 }, (_, i) => messages[i] || ({ text: '', poll: { question: '', options: [] } })),
    attachment: { type: 'doc', name: '', mime: '', caption: '', dataUrl: '' },
    delays: { min: 8, max: 15, batch: 15, pause: 60 }
  };
}
function reset(type = 'chat') {
  downloaded = null;
  campaigns = { [type]: campaign() };
  return campaigns[type];
}
function fileFromBytes(name, data) {
  const bytes = Buffer.from(data);
  return { name, size: bytes.length, async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } };
}

 test('mobile .wasmsg export is a Windows-compatible v2 ZIP with indexed messages', async () => {
  const value = reset();
  value.messages[0].text = 'Olá {nome}';
  value.messages[2].text = 'Mensagem três';
  await exportWasmsg('chat');
  assert.equal(downloaded.name.endsWith('.wasmsg'), true);
  assert.equal(downloaded.mime, 'application/zip');
  const entries = inspectWasmsgZip(await downloaded.data.arrayBuffer());
  const manifest = JSON.parse(new TextDecoder().decode(entries['mensagem.json']));
  assert.equal(manifest.Version, 2);
  assert.deepEqual(manifest.Messages.map(item => item.Index), [0, 2]);
  assert.deepEqual(manifest.Messages.map(item => item.Message), ['Olá {nome}', 'Mensagem três']);
  assert.ok(Array.isArray(manifest.Messages[0].Files));
  assert.equal(manifest.MobileCampaign.messages.length, 5);
});

test('mobile .wasmsg export embeds an attachment in the desktop archive format', async () => {
  const value = reset('groups');
  value.messages[0].text = 'Arquivo autorizado';
  value.attachment = {
    type: 'doc', name: 'aviso.txt', mime: 'text/plain', caption: 'Leia',
    dataUrl: 'data:text/plain;base64,SGVsbG8='
  };
  await exportWasmsg('groups');
  assert.ok(downloaded, lastToast);
  const entries = inspectWasmsgZip(await downloaded.data.arrayBuffer());
  const manifest = JSON.parse(new TextDecoder().decode(entries['mensagem.json']));
  assert.equal(manifest.Version, 1);
  assert.equal(manifest.Files[0].type, 'media');
  assert.equal(manifest.Files[0].Caption, 'Leia');
  assert.equal(Buffer.from(entries[manifest.Files[0].filePath]).toString('utf8'), 'Hello');
  assert.equal(manifest.MobileCampaign.mode, 'groups');
});

test('mobile imports a desktop v1 .wasmsg ZIP with its attached file', async () => {
  const value = reset();
  const attachment = Buffer.from('desktop attachment');
  const archivePath = 'anexos/000_notice.txt';
  const manifest = {
    Version: 1,
    Message: 'Mensagem do Desktop',
    Files: [{ type: 'media', filePath: archivePath, fileName: 'notice.txt', Caption: 'Legenda Desktop', attachWithMainMessage: true }]
  };
  const zip = fflate.zipSync({ 'mensagem.json': fflate.strToU8(JSON.stringify(manifest)), [archivePath]: new Uint8Array(attachment) });
  await importWasmsg('chat', fileFromBytes('desktop.wasmsg', zip));
  assert.equal(value.messages[0].text, 'Mensagem do Desktop');
  assert.equal(value.attachment.name, 'notice.txt');
  assert.equal(value.attachment.caption, 'Legenda Desktop');
  assert.equal(value.attachment.dataUrl, `data:text/plain;base64,${attachment.toString('base64')}`);
});

test('ZIP attachment entries reject traversal and non-anexos paths', () => {
  assert.equal(safeArchiveEntryName('anexos/000_notice.txt'), 'anexos/000_notice.txt');
  assert.equal(safeArchiveEntryName('anexos/../outside.txt'), '');
  assert.equal(safeArchiveEntryName('C:/outside.txt'), '');
  assert.equal(safeArchiveEntryName('anexos/folder/file.txt'), '');
});
