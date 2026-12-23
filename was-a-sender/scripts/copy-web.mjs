import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'index.html');
const destination = resolve(root, 'www/index.html');
const sourceBytes = await readFile(source);
if (!sourceBytes.length || !sourceBytes.toString('utf8').includes('<title>Was a Sender Mobile</title>')) {
  throw new Error('index.html não parece ser o preview Was a Sender Mobile.');
}
await mkdir(dirname(destination), { recursive: true });
await copyFile(source, destination);

const requiredAssets = [
  ['vendor/xlsx.full.min.js', 'www/vendor/xlsx.full.min.js'],
  ['vendor/XLSX-LICENSE.txt', 'www/vendor/XLSX-LICENSE.txt'],
  ['vendor/fflate.umd.js', 'www/vendor/fflate.umd.js'],
  ['vendor/FFLATE-LICENSE.txt', 'www/vendor/FFLATE-LICENSE.txt'],
  ['www/assets/was-sender-mobile-logo.png', 'www/assets/was-sender-mobile-logo.png'],
];
for (const [sourcePath, destinationPath] of requiredAssets) {
  const assetSource = resolve(root, sourcePath);
  const assetDestination = resolve(root, destinationPath);
  try {
    const bytes = await readFile(assetSource);
    if (!bytes.length) throw new Error('arquivo vazio');
    if (assetSource !== assetDestination) {
      await mkdir(dirname(assetDestination), { recursive: true });
      await copyFile(assetSource, assetDestination);
    }
  } catch {
    throw new Error(`Asset local obrigatório ausente ou inválido: ${sourcePath}`);
  }
}
console.log(`Web client and bundled offline assets synchronized: ${destination}`);
