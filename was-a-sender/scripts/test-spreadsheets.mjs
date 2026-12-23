import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import XLSX from '@e965/xlsx';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
function sourceBetween(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  assert.notEqual(from, -1, `missing function ${start}`);
  assert.notEqual(to, -1, `missing delimiter ${end}`);
  return html.slice(from, to);
}
let id = 0;
const context = vm.createContext({ window: { XLSX }, NO_NAME: 'Sem nome', makeId: () => `test-${++id}`, TextDecoder, Uint8Array });
vm.runInContext([
  sourceBetween('function normalizePhone(', '\nfunction displayPhone('),
  sourceBetween('function varKey(', '\nfunction normalizeItem('),
  sourceBetween('function csvRows(', '\nasync function importList(')
].join('\n'), context, { filename: 'index.html:spreadsheet-functions' });
const run = name => vm.runInContext(name, context);
const [csvRows, readRows, readSpreadsheet, pastedRows, normalizePhone, formatName] = ['csvRows', 'readRows', 'readSpreadsheet', 'pastedRows', 'normalizePhone', 'varKey'].map(run);
const plain = value => JSON.parse(JSON.stringify(value));
const contacts = rows => plain(readRows(rows, 'chat').items.map(({ number, name, vars }) => ({ number, name, vars })));

function spreadsheetFile(name, data) {
  const bytes = Buffer.from(data);
  return {
    name,
    size: bytes.length,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    async text() { return bytes.toString('utf8'); }
  };
}
function workbookBytes(rows, bookType) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Contatos');
  return XLSX.write(workbook, { bookType, type: 'buffer' });
}

test('phones become digits with DDI', () => {
  for (const text of ['5511999999999', '+55 (11) 99999-9999', '11999999999', '0055 11 99999-9999', ' 11 99999 9999 ']) assert.equal(normalizePhone(text), '5511999999999', text);
  assert.equal(normalizePhone('+1 415 555 2671'), '14155552671');
  for (const text of ['', '123', '5.512E+12', 'Ana 11999999999', '99999-9999']) assert.equal(normalizePhone(text), '', text);
});

test('pasted text gives one contact per line in every accepted format', () => {
  const text = '5511999999991\r\n5511999999992, João\n5511999999993; Maria\n5511999999994\tAna\tSantos\n\n+55 11 99999-9995 Pedro Lima\nCarla 11 99999-9996\n11 99999-9997\nsem telefone\n5511999999991';
  const result = readRows(pastedRows(text), 'chat');
  assert.deepEqual(plain(result.items.map(item => [item.number.slice(-1), item.name])), [['1', 'Sem nome'], ['2', 'João'], ['3', 'Maria'], ['4', 'Ana'], ['5', 'Pedro Lima'], ['6', 'Carla'], ['7', 'Sem nome']]);
  assert.equal(result.items.every(item => item.consent === true), true);
  assert.equal(result.repeated, 1);
  assert.deepEqual(plain(result.invalid), ['sem telefone']);
});

test('pasting thousands of lines or a comma list on one line keeps every contact', () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `55119${10000000 + i}, Cliente ${i}`).join('\n');
  assert.equal(readRows(pastedRows(lines), 'chat').items.length, 5000);
  assert.equal(readRows(pastedRows('5511999999991, 5511999999992, 5511999999993'), 'chat').items.length, 3);
});

test('CSV finds phone and name columns, keeps extra columns as variables and never requires consent', () => {
  for (const header of ['phone;name;Cidade Natal', 'telefone;nome;cidade natal', 'Número;Nome;Cidade Natal']) {
    assert.deepEqual(contacts(csvRows(`${header}\r\n5511999999999;"Ana; Souza";São Paulo\r\n(11) 98888-7777;;`)), [
      { number: '5511999999999', name: 'Ana; Souza', vars: { cidade_natal: 'São Paulo' } },
      { number: '5511988887777', name: 'Sem nome', vars: {} }
    ], header);
  }
  assert.equal(formatName(' Pedido Nº 1 '), 'pedido_n_1');
  const flags = readRows(csvRows('telefone\tnome\tconsentimento\n5511988887771\tBruno\tnao\n5511988887772\tCaio\t\n5511988887773\tDora\tqualquer'), 'chat').items;
  assert.deepEqual(plain(flags.map(item => item.consent)), [false, true, true]);
});

test('a wrong or missing header does not hide the phone column', () => {
  assert.equal(contacts([['Código', 'Contato', 'WhatsApp'], ['17', 'Ana', '11 99999-9999']])[0].number, '5511999999999');
  assert.equal(contacts([['numero', 'cliente', 'celular'], ['17', 'Ana', '11 99999-9999']])[0].number, '5511999999999');
  assert.deepEqual(contacts([['Ana', '11 99999-9999']]), [{ number: '5511999999999', name: 'Ana', vars: {} }]);
});

test('group files accept comma and tab, and a missing permission column means yes', () => {
  assert.equal(readRows(csvRows('nome,id_grupo,pode_enviar\nEquipe,120363000000000000@g.us,sim'), 'groups').items[0].canSend, 'Sim');
  const items = readRows(csvRows('nome\tid_grupo\nAvisos\t120363000000000001@g.us'), 'groups').items;
  assert.deepEqual(plain(items.map(({ name, groupId, canSend }) => ({ name, groupId, canSend }))), [{ name: 'Avisos', groupId: '120363000000000001@g.us', canSend: 'Sim' }]);
});

test('bundled SheetJS reads numeric phone cells from .xlsx and .xls without losing digits', async () => {
  for (const type of ['xlsx', 'xls']) {
    const rows = await readSpreadsheet(spreadsheetFile(`lista.${type}`, workbookBytes([['telefone', 'nome', 'valor'], [5511999999999, 'Ana', 1234.5], ['11 98888-7777', 'Bia', '']], type)), type);
    assert.deepEqual(contacts(rows), [{ number: '5511999999999', name: 'Ana', vars: { valor: '1234.5' } }, { number: '5511988887777', name: 'Bia', vars: {} }], type);
  }
});

test('.csv saved by Excel in Portuguese (Windows-1252) and .tsv keep accents and columns', async () => {
  const ansi = Buffer.from('sep=;\r\nnome;telefone\r\nJoão;11999999999\r\n', 'latin1');
  assert.equal(contacts(await readSpreadsheet(spreadsheetFile('a.csv', ansi), 'csv'))[0].name, 'João');
  assert.equal(contacts(await readSpreadsheet(spreadsheetFile('a.tsv', 'phone\tname\n5511999999999\tZé'), 'tsv'))[0].name, 'Zé');
  await assert.rejects(readSpreadsheet(spreadsheetFile('a.pdf', 'x'), 'pdf'), /Formato não suportado/);
});

test('Chat and Groups campaign inputs share all required offline extensions', () => {
  const start = html.indexOf('function renderCampaign(type)');
  const end = html.indexOf('\nfunction smallButton(', start);
  const campaignView = html.slice(start, end);
  assert.equal((campaignView.match(/id="file-\$\{type\}"/g) || []).length, 2);
  assert.equal((campaignView.match(/\.csv,\.tsv,\.txt,\.xlsx,\.xls/g) || []).length, 2);
  assert.match(html, /input\.id==='file-chat'\|\|input\.id==='file-groups'.*await importList\(input\.id\.slice\(5\),file\)/);
});

test('Add contact button no longer renders a duplicate plus label', () => {
  assert.match(html, /smallButton\('add-contact','plus','Adicionar'\)/);
  assert.doesNotMatch(html, /\+\s*\+\s*Adicionar/);
});

test('no consent gate is left between the user and the campaign', () => {
  assert.doesNotMatch(html, /Confirme a permissão|openConsentNotice|consent-row/);
});
