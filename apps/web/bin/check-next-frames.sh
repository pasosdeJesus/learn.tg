#!/bin/sh
#
# Prueba a fondo del parche de code frames de Next en OpenBSD/adJ
# (https://github.com/pasosdeJesus/learn.tg/issues/302, §4.3 y §4.4).
#
# Comprueba, en una COPIA del árbol (nunca en el sitio que sirve):
#   --dev    §4.3: `next dev` en un puerto libre, una página que lanza ENOENT, y se exige
#            500 + el error real + su code frame, sin `invalid type ... CodeFrameColorMode`.
#   --build  §4.4: `make all` con un error de sintaxis plantado, y se exige el diagnóstico
#            con code frame (no el error del binding); después, sin el error, build verde.
#
# Uso (desde apps/web):
#   bin/check-next-frames.sh --dev           # ~2-5 min con motores ya compilados
#   bin/check-next-frames.sh --build         # dos builds (2,3 min c/u en la máquina real)
#   bin/check-next-frames.sh --dev --build   # todo
#   bin/check-next-frames.sh --build --dry-run
#   bin/check-next-frames.sh --build --keep  # conserva la copia para inspeccionar
#
# Sale con 0 sólo si todas las comprobaciones pasan. No toca el árbol de trabajo: copia
# con rsync a $TMPDIR (o --work) y borra la copia al terminar salvo --keep.
#
# Requisitos: rsync, pnpm, node (fetch), awk, grep. En esta app `make all` necesita
# `ulimit -d 7340032` (7 GB); el script lo sube y avisa si no puede.

set -u

AI=0
AB=0
DRY=0
KEEP=0
PORT=4173
TIMEOUT=900
WORK=""
HERE=$(cd "$(dirname "$0")" && pwd)
APP=$(cd "$HERE/.." && pwd)
ROOT=$(cd "$APP/../.." && pwd)
FAILS=0
CHECKS=0

usage() {
  sed -n '3,26p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dev) AI=1 ;;
    --build) AB=1 ;;
    --dry-run) DRY=1 ;;
    --keep) KEEP=1 ;;
    --port) shift; PORT=${1:-4173} ;;
    --timeout) shift; TIMEOUT=${1:-900} ;;
    --work) shift; WORK=${1:-} ;;
    -h|--help) usage ;;
    *) echo "Opción desconocida: $1" >&2; exit 2 ;;
  esac
  shift
done
[ "$AI" -eq 0 ] && [ "$AB" -eq 0 ] && AB=1

ok()   { CHECKS=$((CHECKS + 1)); echo "[OK]   $*"; }
bad()  { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); echo "[FAIL] $*"; }
info() { echo "[INFO] $*"; }

# Errores del binding WASM que delatan que el parche no está haciendo efecto.
BINDING_RE='invalid type: boolean|expected enum CodeFrameColorMode|unit value|expected usize'

raise_data_limit() {
  cur=$(ulimit -d 2>/dev/null || echo unlimited)
  if [ "$cur" != "unlimited" ] && [ "$cur" -lt 7340032 ] 2>/dev/null; then
    for n in 7340032 unlimited; do
      ulimit -d "$n" 2>/dev/null && break
    done
    cur=$(ulimit -d 2>/dev/null || echo unlimited)
  fi
  info "ulimit -d = $cur"
}

make_copy() {
  WORK=${WORK:-$(mktemp -d "${TMPDIR:-/var/tmp}/learn-tg-frames.XXXXXX")}
  info "copia en $WORK"
  if [ "$DRY" -eq 1 ]; then
    info "[dry-run] rsync -a --exclude node_modules --exclude .next --exclude .git $ROOT/ $WORK/"
    return 0
  fi
  mkdir -p "$WORK"
  rsync -a --exclude node_modules --exclude .next --exclude .git \
    "$ROOT/" "$WORK/" || return 1
  ( cd "$WORK" && pnpm install ) >"$WORK/install.log" 2>&1 || {
    tail -20 "$WORK/install.log" >&2
    return 1
  }
}

drop_copy() {
  if [ "$DRY" -eq 1 ]; then
    rmdir "$WORK" 2>/dev/null || rm -rf "$WORK"
    return 0
  fi
  if [ "$KEEP" -eq 1 ]; then
    info "copia conservada en $WORK"
  else
    rm -rf "$WORK"
  fi
}

# ── §4.4 build ───────────────────────────────────────────────────────────────

check_build() {
  CP="$WORK/apps/web"
  mkdir -p "$CP/app/[lang]/codeframe-syntax-probe" || return 1
  cat > "$CP/app/[lang]/codeframe-syntax-probe/page.tsx" <<'EOF'
export default function Page() {
  const broken = ;
  return <p>{broken}</p>
}
EOF
  info "build con error de sintaxis plantado (esperado: falla)…"
  ( cd "$CP" && ulimit -d 7340032 2>/dev/null; /usr/bin/time -l make all ) \
    >"$WORK/build-syntax.log" 2>&1
  code=$?
  if [ "$code" -eq 0 ]; then
    bad "el build debía fallar con el error plantado y salió 0"
  else
    ok "el build falla con el error plantado (exit $code)"
  fi
  if grep -qE "$BINDING_RE" "$WORK/build-syntax.log"; then
    bad "aparece el error del binding WASM en el build roto"
    grep -nE "$BINDING_RE" "$WORK/build-syntax.log" | head -5
  else
    ok "sin error del binding en el build roto"
  fi
  frame=$(awk '/Syntax error|Module parse failed|Unexpected token/{c=14} c&&c--' "$WORK/build-syntax.log" | head -30)
  if echo "$frame" | grep -qE '^ *>? *[0-9]+ *\|'; then
    ok "el diagnóstico trae code frame"
    echo "$frame" | sed 's/^/       /'
  elif echo "$frame" | grep -qiE 'syntax|unexpected'; then
    bad "hay diagnóstico de sintaxis pero sin code frame"
    echo "$frame" | sed 's/^/       /'
  else
    bad "no se encontró el diagnóstico del error plantado"
    tail -20 "$WORK/build-syntax.log" | sed 's/^/       /'
  fi

  rm -rf "$CP/app/[lang]/codeframe-syntax-probe"
  info "build limpio (esperado: verde)…"
  ( cd "$CP" && ulimit -d 7340032 2>/dev/null; /usr/bin/time -l make all ) \
    >"$WORK/build-ok.log" 2>&1
  code=$?
  if [ "$code" -eq 0 ]; then
    ok "el build vuelve a verde (exit 0)"
  else
    bad "el build limpio falló (exit $code)"
    tail -20 "$WORK/build-ok.log" | sed 's/^/       /'
  fi
  rss=$(grep -E "maximum resident set size" "$WORK/build-ok.log" | tail -1 | awk '{print $1}')
  real=$(grep -E "^ *[0-9.]+ real" "$WORK/build-ok.log" | tail -1)
  [ -n "$real" ] && info "build limpio: $real${rss:+ · máx RSS $rss KB}"
}

# ── §4.3 dev overlay ────────────────────────────────────────────────────────

check_dev() {
  CP="$WORK/apps/web"
  mkdir -p "$CP/app/[lang]/codeframe-probe" || return 1
  cat > "$CP/app/[lang]/codeframe-probe/page.tsx" <<'EOF'
import { readFile } from 'node:fs/promises'

export default async function CodeframeProbe() {
  const missing = await readFile('/nonexistent/codeframe-probe.txt', 'utf8')
  return <p>{missing}</p>
}
EOF
  log="$WORK/dev.log"
  info "next dev en :$PORT (espera hasta ${TIMEOUT}s)…"
  ( cd "$CP" || exit 1
    ulimit -d 7340032 2>/dev/null
    set -a; . ../.env 2>/dev/null; set +a
    NEXT_TELEMETRY_DISABLED=1 exec node_modules/next/dist/bin/next dev --webpack -p "$PORT"
  ) >"$log" 2>&1 &
  devpid=$!
  trap 'kill $devpid 2>/dev/null; rm -rf "$CP/app/[lang]/codeframe-probe"' EXIT INT TERM

  waited=0
  while [ "$waited" -lt "$TIMEOUT" ]; do
    grep -qE "Ready in" "$log" 2>/dev/null && break
    sleep 3; waited=$((waited + 3))
  done
  if grep -qE "Ready in" "$log"; then
    ok "el dev server arranca"
  else
    bad "el dev server no llegó a Ready en ${TIMEOUT}s"
    tail -20 "$log" | sed 's/^/       /'
    return 1
  fi

  out="$WORK/dev-check.txt"
  waited=0
  while [ "$waited" -lt "$TIMEOUT" ]; do
    node -e "const u='http://127.0.0.1:$PORT/en/codeframe-probe';fetch(u).then(async r=>{const t=await r.text();console.log(r.status, t.includes('ENOENT'), t.includes('codeframe-probe.txt'));}).catch(()=>console.log('ERR false false'))" >"$out" 2>/dev/null
    grep -qE "^500 true" "$out" && break
    sleep 3; waited=$((waited + 3))
  done
  st=$(awk '{print $1}' "$out" 2>/dev/null)
  has=$(awk '{print $2}' "$out" 2>/dev/null)
  if [ "$st" = "500" ] && [ "$has" = "true" ]; then
    ok "la ruta contesta 500 con el ENOENT real"
  else
    bad "la ruta no contestó 500 con ENOENT (status=$st ENOENT=$has)"
  fi

  if grep -qE "$BINDING_RE" "$log"; then
    bad "aparece el error del binding WASM en la consola del dev server"
    grep -nE "$BINDING_RE" "$log" | head -5
  else
    ok "sin error del binding en la consola del dev server"
  fi
  frame=$(awk '/ENOENT/{c=12} c&&c--' "$log" | head -24)
  if echo "$frame" | grep -qE '^ *>? *[0-9]+ *\|'; then
    ok "el log muestra el error con su code frame"
    echo "$frame" | sed 's/^/       /'
  else
    bad "el log no muestra el code frame del ENOENT"
    tail -20 "$log" | sed 's/^/       /'
  fi

  kill "$devpid" 2>/dev/null
  wait "$devpid" 2>/dev/null
  trap - EXIT INT TERM
  rm -rf "$CP/app/[lang]/codeframe-probe"
}

# ── principal ───────────────────────────────────────────────────────────────

info "raíz del repo: $ROOT"
if pgrep -f '[n]ext d''ev' >/dev/null 2>&1; then
  info "AVISO: hay un 'next dev' activo. 'make all' aborta con build-guard y el puerto puede"
  info "       chocar: deténlo antes de correr esta prueba (Ctrl-C o pkill -f 'next dev')."
fi
raise_data_limit
make_copy || { echo "[FAIL] no se pudo preparar la copia" >&2; exit 1; }
[ "$DRY" -eq 0 ] || { info "[dry-run] sólo se mostraría el plan"; drop_copy; exit 0; }

[ "$AI" -eq 1 ] && { info "── §4.3 dev overlay"; check_dev; }
[ "$AB" -eq 1 ] && { info "── §4.4 diagnóstico de build"; check_build; }

drop_copy
echo
if [ "$FAILS" -eq 0 ]; then
  echo "[DONE] $CHECKS comprobaciones, 0 fallos"
  exit 0
fi
echo "[DONE] $CHECKS comprobaciones, $FAILS fallo(s)"
exit 1
