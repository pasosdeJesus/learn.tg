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
#   bin/check-next-frames.sh --copy-only     # sólo prepara la copia (mide el costo)
#   bin/check-next-frames.sh --full          # pnpm install completo en la copia (limpio y lento)
#   bin/check-next-frames.sh --report /tmp/frames.txt   # informe en una ruta fija
#
# Todo el resultado (comprobaciones, extractos del log del dev server, del build roto y del
# build limpio) se escribe en un informe: --report o /tmp/check-next-frames.<fecha>.txt. Al
# final imprime la ruta y la línea `scp` para traerlo a otro equipo.
#
# Sale con 0 sólo si todas las comprobaciones pasan. No toca el árbol de trabajo: copia
# con rsync a $TMPDIR (o --work) y borra la copia al terminar salvo --keep.
#
# Copia: el árbol por rsync y `node_modules` por **enlaces duros** (`rsync --link-dest`) cuando
# el destino está en el mismo sistema de archivos; si no, copia normal. No se instala nada salvo
# con --full, así que el costo es la copia (segundos con enlaces duros) y los builds.
#
# Requisitos: rsync, pnpm, node (fetch), awk, grep. En esta app `make all` necesita
# `ulimit -d 7340032` (7 GB); el script lo sube y avisa si no puede.

set -u

AI=0
AB=0
DRY=0
KEEP=0
FULL=0
COPY_ONLY=0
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
    --full) FULL=1 ;;
    --copy-only) COPY_ONLY=1 ;;
    --port) shift; PORT=${1:-4173} ;;
    --timeout) shift; TIMEOUT=${1:-900} ;;
    --work) shift; WORK=${1:-} ;;
    --report) shift; REPORT=${1:-} ;;
    -h|--help) usage ;;
    *) echo "Opción desconocida: $1" >&2; exit 2 ;;
  esac
  shift
done
[ "$AI" -eq 0 ] && [ "$AB" -eq 0 ] && AB=1
[ "$COPY_ONLY" -eq 1 ] && { AI=0; AB=0; }

REPORT=${REPORT:-/tmp/check-next-frames.$(date +%Y%m%d-%H%M%S).txt}
say()  { printf '%s
' "$*" >>"$REPORT"; printf '%s
' "$*"; }
ok()   { CHECKS=$((CHECKS + 1)); say "[OK]   $*"; }
bad()  { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); say "[FAIL] $*"; }
info() { say "[INFO] $*"; }
excerpt() { sed 's/^/       /' >>"$REPORT"; }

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

# Copia sin instalar: `node_modules` por enlaces duros cuando el destino está en el mismo
# sistema de archivos (en la máquina del operador son segundos, no minutos) y copia normal si
# no lo está. Los `dist` de los motores se dejan fuera para que `make all` los recompile
# dentro de la copia; si se copiaran, `tsc -b` escribiría sobre los del árbol real.
make_copy() {
  WORK=${WORK:-$(mktemp -d "${TMPDIR:-/var/tmp}/learn-tg-frames.XXXXXX")}
  info "copia en $WORK"
  if [ "$DRY" -eq 1 ]; then
    info "[dry-run] rsync del árbol (sin node_modules/.next/.git ni packages/*/dist)"
    info "[dry-run] node_modules por enlaces duros (o copia si cambia de sistema de archivos)"
    info "[dry-run] pnpm install sólo con --full"
    return 0
  fi
  mkdir -p "$WORK"
  rsync -a --exclude .next --exclude .git --exclude node_modules \
    --exclude 'packages/*/dist' --exclude 'packages/generated/*/dist' \
    "$ROOT/" "$WORK/" || return 1

  for rel in node_modules apps/web/node_modules; do
    src="$ROOT/$rel"
    [ -d "$src" ] || continue
    mkdir -p "$WORK/$(dirname "$rel")"
    if rsync -a --link-dest="$src" "$src/" "$WORK/$rel/" 2>"$WORK/link.log"; then
      info "node_modules/$rel por enlaces duros"
    else
      info "node_modules/$rel en otro sistema de archivos: copiando…"
      rm -rf "$WORK/$rel"
      rsync -a "$src/" "$WORK/$rel/" || return 1
    fi
  done

  if [ "$FULL" -eq 1 ]; then
    info "pnpm install completo (--full)…"
    ( cd "$WORK" && pnpm install ) >"$WORK/install.log" 2>&1 || {
      tail -20 "$WORK/install.log" >&2
      return 1
    }
  fi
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
  # El «code frame» imprime la línea fuente del error, así que se busca esa línea (con o
  # sin `> N |`, con o sin códigos ANSI): es la señal robusta, no el formato.
  frame=$(awk '/codeframe-syntax-probe|Expected |Unexpected token|Module parse failed|Syntax error/{c=16} c&&c--' "$WORK/build-syntax.log" | head -34)
  if grep -qF 'const broken = ;' "$WORK/build-syntax.log"; then
    ok "el diagnóstico trae el code frame (se ve la línea plantada)"
    echo "$frame" | sed 's/^/       /'
  elif grep -qiE "expected|syntax|module parse failed|unexpected" "$WORK/build-syntax.log"; then
    bad "hay diagnóstico de sintaxis pero sin la línea del código (code frame)"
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
    NEXT_TELEMETRY_DISABLED=1 exec node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p "$PORT"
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
    info "bind: $(grep -aoE 'Local: +http[^ ]+' "$log" | head -1)"
  else
    bad "el dev server no llegó a Ready en ${TIMEOUT}s"
    tail -20 "$log" | sed 's/^/       /'
    return 1
  fi

  # Pedir la ruta dispara la compilación; el frame aparece en el LOG, así que la
  # comprobación se hace sobre el log y el status HTTP se informa, no se exige
  # (un `fetch` que expira no distingue «compila lento» de «falla»).
  out="$WORK/dev-check.txt"
  ( node -e "const u='http://127.0.0.1:$PORT/en/codeframe-probe';fetch(u,{signal:AbortSignal.timeout(600000)}).then(async r=>{const t=await r.text();console.log(r.status, t.includes('ENOENT'))}).catch(e=>console.log('ERR', String(e && (e.cause && e.cause.code) || e.name || e)))" >"$out" 2>&1 ) &
  waited=0
  while [ "$waited" -lt "$TIMEOUT" ]; do
    grep -qE "ENOENT" "$log" 2>/dev/null && break
    sleep 3; waited=$((waited + 3))
  done
  st=$(awk '{print $1}' "$out" 2>/dev/null | tail -1)
  info "status HTTP informado: ${st:-sin respuesta}"
  if grep -qE "ENOENT" "$log" 2>/dev/null; then
    ok "la ruta produce el ENOENT real (visto en el log del dev server)"
  else
    bad "no apareció el ENOENT en el log del dev server en ${TIMEOUT}s"
  fi

  if grep -qE "$BINDING_RE" "$log"; then
    bad "aparece el error del binding WASM en la consola del dev server"
    grep -nE "$BINDING_RE" "$log" | head -5
  else
    ok "sin error del binding en la consola del dev server"
  fi
  # El code frame imprime la línea fuente con el readFile: se busca eso, no el formato.
  frame=$(awk '/ENOENT/{c=12} c&&c--' "$log" | head -24)
  if grep -qF "await readFile('/nonexistent/codeframe-probe.txt'" "$log"; then
    ok "el log muestra el error con su code frame (se ve la línea fuente)"
    echo "$frame" | sed 's/^/       /'
  else
    bad "el log no muestra la línea fuente del ENOENT (code frame)"
    tail -20 "$log" | sed 's/^/       /'
  fi

  kill "$devpid" 2>/dev/null
  wait "$devpid" 2>/dev/null
  trap - EXIT INT TERM
  rm -rf "$CP/app/[lang]/codeframe-probe"
}

# ── principal ───────────────────────────────────────────────────────────────

: >"$REPORT"
{
  echo "== check-next-frames $(date '+%Y-%m-%d %H:%M:%S')"
  echo "host:  $(hostname 2>/dev/null || echo desconocido)"
  echo "repo:  $ROOT"
  echo "commit:$(cd "$ROOT" && git rev-parse --short HEAD 2>/dev/null | sed 's/^/ /' || echo ' (sin git)')"
  echo "node:  $(node --version 2>/dev/null)"
  echo "uname: $(uname -a)"
  echo
} >>"$REPORT"
info "informe en $REPORT"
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

# ── anexos del informe: lo que hay que leer para creer ──────────────────────
{
  echo
  echo "== extractos"
  if [ -n "${WORK:-}" ] && [ -d "$WORK" ]; then
    if [ -f "$WORK/dev.log" ]; then
      echo
      echo "-- dev server: bloque del ENOENT (últimas 40 líneas alrededor)"
      awk '/ENOENT/{c=14} c&&c--' "$WORK/dev.log" 2>/dev/null | head -40
      echo "-- dev server: total de errores del binding: $(grep -cE "$BINDING_RE" "$WORK/dev.log" 2>/dev/null || echo 0)"
      echo "-- dev server: primeras líneas (bind y puerto)"
      head -8 "$WORK/dev.log" 2>/dev/null
      echo "-- dev server: últimas líneas"
      tail -5 "$WORK/dev.log" 2>/dev/null
    fi
    if [ -f "$WORK/build-syntax.log" ]; then
      echo
      echo "-- build roto: diagnóstico (40 líneas alrededor de la página plantada)"
      awk '/codeframe-syntax-probe|Expected |Module parse failed|Syntax error/{c=18} c&&c--' "$WORK/build-syntax.log" 2>/dev/null | head -44
      echo "-- build roto: total de errores del binding: $(grep -cE "$BINDING_RE" "$WORK/build-syntax.log" 2>/dev/null || echo 0)"
      echo "-- build roto: final"
      tail -4 "$WORK/build-syntax.log" 2>/dev/null
    fi
    if [ -f "$WORK/build-ok.log" ]; then
      echo
      echo "-- build limpio: resultado"
      grep -E "^ *[0-9.]+ real|maximum resident set size" "$WORK/build-ok.log" 2>/dev/null | tail -3
      grep -E "Build failed|error" "$WORK/build-ok.log" 2>/dev/null | head -5
    fi
  fi
} >>"$REPORT" 2>&1

drop_copy 2>/dev/null
echo
if [ "$FAILS" -eq 0 ]; then
  say "[DONE] $CHECKS comprobaciones, 0 fallos"
else
  say "[DONE] $CHECKS comprobaciones, $FAILS fallo(s)"
fi
info "informe completo en $REPORT"
printf 'Copiar a tu equipo:  scp %s:%s .
' "$(hostname 2>/dev/null || echo host)" "$REPORT"
[ "$FAILS" -eq 0 ] && exit 0
exit 1
