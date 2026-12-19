
# ── Build ──────────────────────────────────────────────────────────────

# La máquina real es compartida (prod learn.tg + dev learn.tg:9001, 16G RAM +
# 16G swap). NO compilar mientras el sitio de desarrollo sirve requests o se
# está ejecutando la suite E2E: 8 workers × 2048 MB todavía compiten con el
# dev server y el resto de apps → OOM (https://gitlab.com/pasosdeJesus/m/-/work_items/35 §12.8). Detener `next dev` y los
# specs E2E antes de `make all`/`make prod`.
build-guard: db-connections-check
	@if pgrep -f '[n]ext d''ev' >/dev/null 2>&1; then \
	  echo "ERROR: el sitio de desarrollo está activo (dev server corriendo)." ; \
	  echo "Detén el dev server antes de compilar (misma máquina, 16G RAM)." ; \
	  exit 1 ; \
	fi

# Aviso (no bloquea) cuando PostgreSQL no tiene margen para los pools de la app:
# cada proceso abre `PG_POOL_MAX` conexiones y el sitio de desarrollo mas la suite
# E2E suman varios procesos. Sin base o sin psql no dice nada.
db-connections-check:
	@sh bin/db-connections-check

# Espera a que el sitio de desarrollo vuelva a responder (el operador despliega en otra
# máquina). Usa `m test:e2e:wait` (R-#305, gitlab.com/pasosdeJesus/m/-/work_items/73): el
# marcador de build no se mueve cuando el despliegue sólo agrega estáticos, por eso
# EXPECT_ASSET espera a que esos archivos de public/ se sirvan de verdad (:9001 usa
# certificado autofirmado → --insecure).
#   make wait-site
#   EXPECT_CHANGE=1 TIMEOUT=1200 make wait-site
#   EXPECT_ASSET=/img/diagrams/abc.svg TIMEOUT=600 make wait-site
#   EXPECT_BUILD=1a2b3c4d5e6f make wait-site     # huella exacta (CI)
wait-site:
	./bin/m test:e2e:wait --url $${SITE_URL:-https://learn.tg:9001} \
	  --path $${WAIT_PATH:-/en/cluster} --insecure \
	  $${EXPECT_CHANGE:+--expect-build-change} \
	  $${EXPECT_BUILD:+--expect-build $$EXPECT_BUILD} \
	  $${EXPECT_ASSET:+--expect-asset $$EXPECT_ASSET} \
	  $${TIMEOUT:+--timeout $$TIMEOUT} $${QUIET:+--quiet}

# Diagramas de las guías (doc/guide-writing.md § Diagrams, lib/remarkMermaid.mjs):
# los bloques ```mermaid de `resources/` se renderizan a SVG en public/img/diagrams.
# Idempotente y barato (0.3 s sin cambios): sólo renderiza lo que falta y borra los
# huérfanos, así que puede correr en el build. El renderizador sólo se carga si hay
# algo que generar (necesita las dependencias de desarrollo).
diagrams:
	node bin/mmd2svg.mjs --scan ../../resources --out public/img/diagrams --theme neutral

# PNG de las credenciales (R-#161 §7): `credential_metadata.image_url` promete
# public/img/credential/<token>.png y esos PNG están en .gitignore, así que se generan en
# el despliegue desde las insignias/SVG. Los tokens sin arte de origen (1–8, insignias de
# donante/rol) se informan y no rompen el build.
credential-icons:
	@# Nunca sobrescribe un PNG existente (sólo crea los que faltan) y, sin base o sin
	@# `rsvg-convert`, avisa y sigue: este paso no puede tumbar el despliegue.
	node bin/credential-icons.mjs --allow-offline

# Motores (https://gitlab.com/pasosdeJesus/m/-/work_items/35 Fase 4): consumidos vía dist/ (exports map); dist/ no está en
# git. Compilar antes del build — un checkout fresco no resuelve
# @learn-tg/{rewards,gdcluster} sin esto. Orden: rewards antes que gdcluster.
engines-dist:
	@for e in diligent rewards gdcluster; do \
	  if [ -d "../../packages/$$e" ]; then \
	    echo "[engines-dist] compilando packages/$$e"; \
	    (cd "../../packages/$$e" && ../../node_modules/.bin/tsc -b) || exit 1; \
	  fi; \
	done
	@# Motores vendorizados de `m` (R-#285/R-#265): `packages/generated/<motor>` (raíz del
	@# workspace) también se consumen vía dist/ (dist/ no está en git). Orden: msip antes
	@# que wallet (el motor `wallet` importa `generated-msip`).
	@for e in msip wallet; do \
	  if [ -d "../../packages/generated/$$e" ]; then \
	    echo "[engines-dist] compilando packages/generated/$$e"; \
	    (cd "../../packages/generated/$$e" && ../../../node_modules/.bin/tsc -b) || exit 1; \
	  fi; \
	done

# Sync de ABIs (https://gitlab.com/pasosdeJesus/m/-/work_items/35 Fase 4): los motores guardan COPIA en src/abis/. Al
# regenerar abis en hardhat, copiar y recompilar.
engines-sync-abis:
	@for e in rewards gdcluster; do \
	  if [ -d "../../packages/$$e/src/abis" ]; then \
	    echo "[engines-sync-abis] abis -> packages/$$e/src/abis"; \
	    cp -f abis/*.json "../../packages/$$e/src/abis/" 2>/dev/null || true; \
	    (cd "../../packages/$$e" && ../../node_modules/.bin/tsc -b) || exit 1; \
	  fi; \
	done

# Assets del motor gdcluster (https://gitlab.com/pasosdeJesus/m/-/work_items/35): gdcluster.svg vive en el motor
# (assets/) y se copia a public/ (convención create-course.sh:
# public/img/credential/$ICON_PATH servido por URL).
engines-assets:
	@if [ -d "../../packages/gdcluster/assets" ]; then \
	  mkdir -p public/img/credential/source; \
	  cp -f ../../packages/gdcluster/assets/*.svg public/img/credential/source/ 2>/dev/null || true; \
	fi

# next-pwa: limpiar artefactos generados (public/sw.js, workbox-*, fallback-*).
# Con el PWA encendido next-pwa los limpia y regenera en cada compilacion; con el
# PWA apagado (disable: true) nadie lo hace y un sw.js viejo se sigue sirviendo.
pwa-clean:
	@echo "[pwa-clean] public/sw.js, workbox-*, fallback-*, worker-*"
	@rm -f public/sw.js public/sw.js.map public/workbox-*.js public/workbox-*.js.map public/fallback-*.js public/fallback-*.js.map public/worker-*.js public/worker-*.js.map

# Retirar un service worker desplegado (R-#243): deja el kill switch en public/sw.js
# para que los navegadores que lo registraron lo reciban en su proxima comprobacion
# de actualizacion, borren caches y se desregistren. Luego: 1-2 semanas con 0
# peticiones a /sw.js, `make pwa-clean` y dejar un public/sw.js vacio (un /sw.js
# inexistente responde 500 con next start).
pwa-kill-switch:
	@echo "[pwa-kill-switch] public/sw.js <- scripts/pwa-kill-switch.js"
	@cp scripts/pwa-kill-switch.js public/sw.js

all: build-guard engines-assets pwa-clean
	./bin/m env:check
	rm -rf .next
	# `pnpm i` desde la RAÍZ del workspace (no desde la app): una instalación y un
	# lockfile. Además va ANTES de compilar motores: los vendorizados
	# (`packages/generated/wallet`) importan `generated-msip`, que sólo existe como
	# enlace en `node_modules` tras instalar (miembro del workspace
	# `packages/generated/msip`). Compilar antes falla con TS2307.
	(cd ../.. && pnpm i)
	$(MAKE) engines-dist diagrams credential-icons
	$(MAKE) next-patch-check swc-wasm
	# Máquina real: 16G RAM + swap, otras apps. 15 workers × heap grande = OOM.
	# R-#258 P7 midió el 2026-12-04 que NO conviene bajar a un worker por CPU en
	# esta VM (1 CPU): 106 min con 1 worker contra 95 min con 8. Los 8 workers
	# siguen siendo lo más rápido; next.config.ts recorta a 1..8 y la variable
	# permite ajustar en otras máquinas:
	#   WEBPACK_PARALLELISM=4 make all
	NODE_OPTIONS="--max-old-space-size=2048" WEBPACK_PARALLELISM="$${WEBPACK_PARALLELISM:-8}" sh bin/build

type-source:
	pnpm tsc --noEmit

type-check-tests:
	pnpm tsc --noEmit -p tsconfig.test.json

type: css-check
	pnpm typecheck

css-check:
	@find app components lib -name '*.css' -o -name '*.scss' 2>/dev/null | \
	xargs node -e "const fs=require('fs'),pc=require('postcss');let ok=0,err=0;for(const f of process.argv.slice(1)){try{pc.parse(fs.readFileSync(f,'utf8'));ok++}catch(e){console.error(f+': '+e.message.split('\n')[0]);err++}};console.log('CSS: '+(ok+err)+' files, '+err+' errors');process.exit(err?1:0)"

format:
	pnpm format

# ── Tests rápidos sin coverage ──────────────────────────────────────────

# La suite COMPLETA en una sola corrida necesita más memoria (esbuild WASM en
# OpenBSD/adJ: los 6 sub-objetivos juntos superan el ulimit -d por defecto y
# crashean el worker de V8). Sube el límite de datos y ejecuta los
# sub-objetivos recursivamente bajo él. Los sub-objetivos individuales no lo
# necesitan.
test:
	@ulimit -d 8000000 2>/dev/null || true; \
	$(MAKE) test-lib test-hooks test-api test-components test-pages test-db test-engines eng-verify

test-lib:
	pnpm vitest run lib/__tests__
	@# R-#258 P6: el dominio del motor se prueba en su paquete.
	(cd ../../packages/diligent && ../../apps/web/node_modules/.bin/vitest run)

test-hooks:
	pnpm vitest run lib/hooks/__tests__

test-api:
	pnpm vitest run app/api

test-components:
	pnpm vitest run components/__tests__ components/admin/__tests__ components/ui/__tests__ providers/__tests__

test-pages:
	pnpm vitest run app/__tests__ \
		'app/[lang]/__tests__' \
		'app/[lang]/church/**/__tests__' \
		'app/[lang]/metrics/tests' \
		'app/[lang]/profile/__tests__' \
		'app/[lang]/user/**/__tests__' \
		'app/[lang]/settings/tests' \
		'app/[lang]/[pathPrefix]/__tests__' \
		'app/[lang]/[pathPrefix]/[pathSuffix]/__tests__' \
		'app/[lang]/[pathPrefix]/[pathSuffix]/test/__tests__'

test-db:
	pnpm vitest run db/__tests__

# R-#260 Part B / R-#285: conformidad de la base viva y de los motores contra el
# motor `msip` y el modelo base (https://gitlab.com/pasosdeJesus/m/-/work_items/46).
# Necesita base de datos (PGHOST/PGDATABASE/PGUSER/PGPASSWORD) y sale con código
# distinto de cero si hay drift. La mitad unitaria corre en `test-db`.
# Desde la raíz se revisa además el drift de las copias vendorizadas (viven en
# `packages/generated/*`, no en la app) y la carga (`--runtime`), sin base.
eng-check:
	./bin/m eng:check --runtime
	cd ../.. && apps/web/bin/m eng:check --runtime --no-db

# Invariante contable de la bóveda de becas (LearnTGVaultsV5): la suma de los saldos
# registrados por curso no debe superar los tokens que el contrato tiene. `payScholarship`
# sólo compara el saldo del curso contra el total, así que un hueco deja sin pagar a las
# últimas becas de la cola (R-#221). Sólo lecturas; sale con 1 si falla.
#   make vault-check                                  # red de NEXT_PUBLIC_NETWORK
#   make vault-check ARGS="--network celo --json"     # producción
vault-check:
	node bin/check-vault-balances.mjs $(ARGS)

# R-#285: los manifiestos de motor (m-engine.generated.ts) cuadran con sus fuentes y
# su intención, y ningún motor importa lo que no declara. Sin base de datos.
# Correr desde la raíz del repo: `m` descubre los motores subiendo hasta `packages/`
# y desde la app sólo ve el `msip` vendorizado (`packages/generated`),
# no los motores propios (en `packages/` de la raíz). Además, desde `apps/web`
# `isMotorDir` confunde la app con un motor (tiene `m-engine.json` y
# `db/structure.sql`).
eng-verify:
	cd ../.. && apps/web/bin/m eng:verify

# ── Paquetes (unit tests de los motores en packages/) ─────────────────────
# Los motores en packages/ (rewards, gdcluster, mr519) traen su propio
# vitest.config.ts (con los alias a apps/web/node_modules), así que se ejecutan
# desde aquí. La billetera in-app ya no vive aquí: su núcleo
# (`@pasosdejesus/m/wallet`) y su capa React (`@pasosdejesus/m/wallet/next`,
# `m/REQ/37`) se consumen por versión. Ver doc/pdj-wallet-testing.md.


# Motores de negocio (packages/rewards, packages/gdcluster): cada uno trae su
# vitest.config.ts con los alias a apps/web/node_modules (R-#252), así que
# corren desde aquí sin instalar nada. El script `test` de cada package.json hace
# lo mismo, pero conviene usar estos targets: enlazan los alias a
# apps/web/node_modules (ver doc/pnpm.md).
test-engines: test-rewards test-gdcluster

test-rewards:
	pnpm vitest run --root ../../packages/rewards --config ../../packages/rewards/vitest.config.ts

test-gdcluster: test-rewards
	pnpm vitest run --root ../../packages/gdcluster --config ../../packages/gdcluster/vitest.config.ts

# ── Coverage (lento, incluye todos los tests) ────────────────────────────

coverage:
	pnpm coverage

# ── Dev / Prod ──────────────────────────────────────────────────────────

dev:
	./bin/dev

# Compila y arranca. El arranque va por `bin/prod-restart`, que detiene el servidor
# anterior de **este** puerto y VERIFICA que el nuevo quede escuchando: antes el
# `&` hacía que `make prod` terminara bien aunque el servidor muriera al instante, y
# el 2026-12-08 eso escondió un `EADDRINUSE` (el sitio siguió sirviendo la
# compilación vieja). El servidor queda en su propia sesión (un Ctrl-C no lo tumba) y
# el log va a prod.log: `tail -f prod.log`, o `PROD_FOLLOW=1 make prod` para que el
# target termine siguiéndolo. `make prod-stop` detiene sólo ese puerto.
# Primero `prod-check`: si el puerto ya está ocupado avisa quién lo tiene y, cuando no
# es el servidor de producción de este sitio, aborta antes del build (que tarda
# minutos) en vez de morir con EADDRINUSE y dejar el sitio sirviendo lo viejo.
prod: prod-check build-guard engines-assets pwa-clean
	(cd ../.. && pnpm i)
	$(MAKE) engines-dist diagrams credential-icons next-patch-check swc-wasm
	NODE_OPTIONS="--max-old-space-size=2048" WEBPACK_PARALLELISM="$${WEBPACK_PARALLELISM:-8}" sh bin/build
	./bin/prod-restart

.PHONY: prod-check
prod-check:
	./bin/prod-restart --check

.PHONY: prod-stop
prod-stop:
	./bin/prod-restart --stop

# Next.js 16 SWC wasm fallback: OpenBSD has no native bindings and the
# on-demand download leaves node_modules/next/wasm empty (https://github.com/pasosdeJesus/learn.tg/issues/205).
.PHONY: swc-wasm
swc-wasm:
	mkdir -p node_modules/next/wasm/@next/swc-wasm-nodejs
	cp node_modules/@next/swc-wasm-nodejs/wasm.js node_modules/@next/swc-wasm-nodejs/wasm_bg.wasm node_modules/next/wasm/@next/swc-wasm-nodejs/

# Parche de Next 16 para OpenBSD (https://github.com/pasosdeJesus/learn.tg/issues/302):
# sin bindings nativos el code-frame va por el binding WASM, que espera `color` como
# enum (`None|Error|Warning|Info`) y `maxWidth` numérico, y Next le pasa `false` /
# `undefined`. Sin el parche, cualquier 500 en `next dev` se reporta como
# "invalid type: boolean `false`, expected enum CodeFrameColorMode" (o "unit value")
# y la causa real no se ve. El parche normaliza en `loadWasm` (equivalente a
# https://github.com/vercel/next.js/pull/100607): rellena los defaults de napi y
# quita los `undefined` antes de serde_wasm_bindgen.
#
# Se aplica SOLO: `pnpm install` lo toma de `patchedDependencies` en `pnpm-workspace.yaml`
# (`patches/next@<versión>-pr100607.patch` en la raíz del workspace, con su hash en
# pnpm-lock.yaml). Este target sirve para comprobar que quedó. Para REGENERARLO tras subir Next:
#   bin/m next:fix-codeframe-99348        # (m >= 0.44) crea el parche de la versión instalada
# Ver https://github.com/pasosdeJesus/learn.tg/issues/302 y, en `m`, `doc/next16-openbsd.md`
# (no editar node_modules a mano: pnpm usa enlaces duros y el store queda sucio).
.PHONY: next-patch next-patch-check
next-patch:
	pnpm install --frozen-lockfile
	@$(MAKE) next-patch-check

next-patch-check:
	@for f in node_modules/next/dist/build/swc/index.js \
	          node_modules/next/dist/esm/build/swc/index.js; do \
	  grep -q "function getCodeFrameOptions" "$$f" 2>/dev/null || { \
	    echo "ERROR: el parche de Next no está aplicado en $$f"; \
	    echo "  Aplícalo con: cd apps/web && pnpm install"; \
	    echo "  Si pnpm falla con ERR_PNPM_PATCH_FAILED: ver https://github.com/pasosdeJesus/learn.tg/issues/302."; \
	    exit 1; \
	  }; \
	done
	@# El grep de arriba sólo prueba que el parche entró. Esto prueba que los code frames
	@# renderizan con el binding WASM (R-#302, vercel/next.js#99348): si el binding
	@# rechaza las opciones, el error real de `next dev`/`next build` se pierde. La
	@# comprobación es la de `m` (R-#83 de `m`, `m next:check-codeframe-99348`): antes
	@# learn.tg tenía su copia (`bin/check-next-codeframe.mjs` + `lib/next-codeframe-check.mjs`).
	@./bin/m next:check-codeframe-99348 --require-wasm
	@echo "[next-patch] aplicado ($$(grep -o 'next@[0-9.]*-pr100607.patch' pnpm-workspace.yaml 2>/dev/null || grep -o 'next@[0-9.]*-pr100607.patch' ../../pnpm-workspace.yaml | head -1))"


# Prueba a fondo del parche (https://github.com/pasosdeJesus/learn.tg/issues/302 §4.3/§4.4):
# arranca un `next dev` con una página que lanza ENOENT y compila dos veces con un error de
# sintaxis plantado, todo en una COPIA del árbol (no toca el sitio que sirve). Tarda minutos:
# en la máquina del operador ~2,3 min por build; en esta VM, horas.
#   make frames-check                     # dev overlay + diagnóstico de build
#   ./bin/check-next-frames.sh --build --dry-run
frames-check:
	./bin/check-next-frames.sh --dev --build

# ── E2E Tests ───────────────────────────────────────────────────────────

# Smoke tests (HTTP, fast, no Chrome needed)
test-smoke:
	./bin/m test:e2e --smoke

# R-#265: reglas multibilletera (UBI por cuenta, beca por cuenta y guía,
# desvincular con revocación). Mueve UBI de testnet si la cuenta no reclamó ese
# día y usa la billetera de apps/.env. Se salta sin credenciales o sin una guía
# pagada resoluble.
#   make test-smoke-multiwallet
test-smoke-multiwallet:
	SITE_URL=$${SITE_URL:-https://learn.tg:9001} ./bin/m test:e2e multiwallet-rules --smoke

# Pruebas de SOLO LECTURA, pensadas para correr contra PRODUCCIÓN
# (https://learn.tg): únicamente GET públicos, sin sesión y sin billetera, así que
# no crean usuarios ni sesiones, no mueven fondos y no escriben en la base.
# NO se usa `--smoke` completo: varios smokes escriben (el login SIWE crea
# usuario/sesión, donaciones y compras mueven fondos, los admin hacen PATCH).
# Ver doc/e2e-testing.md §2 (Production: read-only checks).
#   make test-smoke-prod
#   SITE_URL=http://localhost:4000 make test-smoke-prod
PROD_READONLY_SMOKES= landing-page.spec.mjs leaderboard.spec.mjs \
	migration-guide.spec.mjs transparency.spec.mjs \
	verification-timezone.spec.mjs pastor-bonus.spec.mjs \
	gd-cluster-status.spec.mjs

test-smoke-prod:
	@failed=0; for s in $(PROD_READONLY_SMOKES); do \
	  echo "── [smoke-prod] $$s"; \
	  SITE_URL=$${SITE_URL:-https://learn.tg} ./bin/m test:e2e "$$s" --smoke || failed=1; \
	done; exit $$failed

# Full E2E tests (Puppeteer + Chrome, requires CHROME_PATH)
# 12s de aire entre specs: el dev site (16G compartido) limita por wallet/IP
# (429) y bajo carga los specs de timing flaquean (https://gitlab.com/pasosdeJesus/m/-/work_items/35 §12.8).
# Objetivo por defecto: el dev site (learn.tg:9001, chain 11142220), como
# documenta doc/e2e-testing.md. El helper `@pasosdejesus/m/e2e/env` sin
# IPDES/PUERTOPRU apunta a PRODUCCIÓN, por eso se exportan aquí (los specs
# `prod-*` fuerzan learn.tg:443/42220 por su cuenta). Override:
#   IPDES=… PUERTOPRU=… CHAIN_ID=… make test-e2e
test-e2e:
	E2E_SPEC_DELAY_MS=12000 \
	IPDES=$${IPDES:-learn.tg} PUERTOPRU=$${PUERTOPRU:-9001} CHAIN_ID=$${CHAIN_ID:-11142220} \
	./bin/m test:e2e

# Corre la suite y reintenta los specs que fallen. Los fallos contra el dev site
# son de carga/timing (la misma spec pasa sola), no de producto; ver
# doc/e2e-testing.md. El reintento lo hace `m` (`m/REQ/49` P3).
#   E2E_RETRIES=3 make test-e2e-retry
test-e2e-retry:
	E2E_SPEC_DELAY_MS=12000 \
	IPDES=$${IPDES:-learn.tg} PUERTOPRU=$${PUERTOPRU:-9001} CHAIN_ID=$${CHAIN_ID:-11142220} \
	./bin/m test:e2e --retry $${E2E_RETRIES:-2}

# Run a specific E2E spec (OpenBSD make no soporta pattern rules `%`)
#   make test-e2e-spec SPEC=cluster-formation
test-e2e-spec:
	IPDES=$${IPDES:-learn.tg} PUERTOPRU=$${PUERTOPRU:-9001} CHAIN_ID=$${CHAIN_ID:-11142220} \
	./bin/m test:e2e "$(SPEC)"

# Devuelve a la billetera de apps/.env lo que quede en las billeteras efímeras de
# los specs (registro local `apps/.e2e-wallets.local.json`). Sólo testnet.
#   make test-e2e-sweep                 # todas
#   make test-e2e-sweep SWEEP_ARGS="--since 2026-11-25 --dry-run"
test-e2e-sweep:
	node e2e/sweep-funds.mjs $(SWEEP_ARGS)

# Atajos por área. `SPEC` acepta cualquier patrón (el runner usa
# `*<patrón>*.spec.mjs`), p. ej. `make test-e2e-spec SPEC=offline` corre los dos
# specs offline. Estos son los del MVP (R-#244/R-#242):
test-e2e-wallet:
	$(MAKE) test-e2e-spec SPEC=in-app-wallet

# R-#246: desbloqueo por huella (usa un authenticator virtual de Chrome por CDP).
test-e2e-biometric:
	$(MAKE) test-e2e-spec SPEC=biometric-unlock

# R-#249: la billetera in-app muestra sus coleccionables (credenciales/SBT) en el panel.
test-e2e-collectibles:
	$(MAKE) test-e2e-spec SPEC=wallet-panel-collectibles

# R-#258/R-#307: Diligent Records — proyecto listado, ingreso, gasto offline y
# envío al reconectar. Usa la billetera de `apps/.env` (sesión SIWE desde Node).
test-e2e-diligent:
	$(MAKE) test-e2e-spec SPEC=diligent-records

# R-#275: una dirección NO verificada debe resolver a `verify` (abrir GoodID) y no
# enviar un `claim()` condenado. Corre contra producción (Celo mainnet) y por defecto
# usa la billetera de `apps/.env`. NO envía transacciones. Override con
# GOODDOLLAR_PRIVATE_KEY / GOODDOLLAR_MNEMONIC / SITE_URL.
test-e2e-gooddollar-not-whitelisted:
	PROD_SPECS=1 SITE_URL=$${SITE_URL:-https://learn.tg} \
	IPDES=$${IPDES:-learn.tg} PUERTOPRU=$${PUERTOPRU:-443} CHAIN_ID=$${CHAIN_ID:-42220} \
	./bin/m test:e2e gooddollar-not-whitelisted

test-e2e-offline:
	$(MAKE) test-e2e-spec SPEC=offline

# R-#242: dos cursos distintos con una billetera NUEVA (la registra y la hace elegible
# el propio spec) y los dos crucigramas enviados sin conexión. Se corre aparte de
# `test-e2e-offline` porque tarda más: crea la billetera, sube el perfil a 50 puntos y
# espera dos drenados de la cola.
test-e2e-two-courses:
	$(MAKE) test-e2e-spec SPEC=offline-two-courses

# Todo el PWA del MVP (R-#244): billetera in-app + guía offline + crucigrama offline
test-e2e-pwa: test-e2e-wallet test-e2e-offline
