#!/data/data/com.termux/files/usr/bin/sh
# Instala ou atualiza o worker em ~/was-worker e o deixa rodando. A sessão (auth_info) e os agendamentos são mantidos.
set -eu
SOURCE="${WAS_SOURCE:-https://raw.githubusercontent.com/edinhoms97-creator/SMART-AI.Inc/arena/05dd4991-smart-ai-inc/was-a-sender/worker}"
DIR="$HOME/was-worker"
URL="http://127.0.0.1:${PORT:-3000}"

command -v pkg >/dev/null 2>&1 && pkg install -y nodejs-lts curl
node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(a<20||(a===20&&b<12)){console.error("É preciso Node.js 20.12 ou superior.");process.exit(1)}'
mkdir -p "$DIR"
cd "$DIR"

# baixa tudo antes de mexer no que está funcionando
NEW="$DIR/.novo"
rm -rf "$NEW"
mkdir "$NEW"
for file in index.js package.json package-lock.json; do
  curl -fsSL --retry 3 "$SOURCE/$file" -o "$NEW/$file"
done
node --check "$NEW/index.js"

# encerra qualquer worker desta pasta: dois ao mesmo tempo derrubam a sessão (erro 440)
for proc in /proc/[0-9]*; do
  if [ "$(readlink "$proc/cwd" 2>/dev/null)" = "$(pwd -P)" ] && tr '\0' ' ' < "$proc/cmdline" 2>/dev/null | grep -Eq 'node|npm'; then
    kill "${proc#/proc/}" 2>/dev/null || true
  fi
done
sleep 2
if curl -s --max-time 3 "$URL/session/status" >/dev/null; then
  echo "Ainda há outro programa respondendo em $URL. Feche-o (ex.: a outra sessão do Termux) e rode de novo." >&2
  exit 1
fi

[ ! -f index.js ] || cp index.js index.js.anterior
mv "$NEW"/* .
rmdir "$NEW"
npm ci --omit=dev --no-audit --no-fund

cat > iniciar.sh <<'I'
#!/bin/sh
cd "$HOME/was-worker"
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
nohup node index.js >> worker.log 2>&1 < /dev/null &
echo "$!" > worker.pid
I
chmod 700 iniciar.sh
# com o app Termux:Boot instalado, o worker volta sozinho quando o telefone reinicia
mkdir -p "$HOME/.termux/boot"
printf '#!/bin/sh\nexec sh "$HOME/was-worker/iniciar.sh"\n' > "$HOME/.termux/boot/was-worker"
chmod 700 "$HOME/.termux/boot/was-worker"

sh iniciar.sh
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  sleep 1
  if curl -fsS "$URL/session/status" 2>/dev/null; then
    printf '\nWorker no ar em %s. Registro: %s/worker.log\n' "$URL" "$DIR"
    exit 0
  fi
done
echo "O worker não respondeu. Últimas linhas do registro:" >&2
tail -n 20 worker.log >&2
exit 1
