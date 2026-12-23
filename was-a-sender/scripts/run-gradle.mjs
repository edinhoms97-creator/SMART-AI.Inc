import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const android = resolve(root, 'android');
const wrapper = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
const tasks = process.argv.slice(2);
if (!tasks.length) throw new Error('Informe uma tarefa Gradle, por exemplo assembleDebug.');

const child = spawn(wrapper, ['--no-daemon', ...tasks], {
  cwd: android,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
child.on('error', error => {
  console.error(`Não foi possível iniciar o Gradle: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  if (signal) console.error(`Gradle finalizado por ${signal}.`);
  process.exitCode = code ?? 1;
  if (code !== 0) return;

  const isDebug = tasks.includes('assembleDebug');
  const isRelease = tasks.includes('assembleRelease');
  if (!isDebug && !isRelease) return;
  const outputDir = resolve(android, 'app/build/outputs/apk', isDebug ? 'debug' : 'release');
  const candidates = isDebug
    ? ['app-debug.apk']
    : ['app-release.apk', 'app-release-unsigned.apk'];
  const artifact = candidates.map(name => resolve(outputDir, name)).find(existsSync);
  if (!artifact) {
    console.error(`Gradle terminou sem encontrar o APK esperado em ${outputDir}.`);
    process.exitCode = 1;
    return;
  }
  console.log(`APK gerado: ${artifact}`);
});
