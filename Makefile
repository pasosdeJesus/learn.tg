.PHONY: all install env-check build test type check engines-dist
.PHONY: prod prod-check prod-stop dev

# `all` vive en la raíz del workspace: una sola instalación para todas las apps.
all: install env-check engines-dist build

install:
	pnpm i

# Avisos de variables de entorno renombradas (informativo, no falla).
env-check:
	@./apps/web/bin/m env:check || true

# Next 16 con Webpack: V8 crashea (Trace/BPT trap) con el límite de data por
# defecto en adJ/OpenBSD, así que el build sube a 7G. Los motores se compilan
# antes (`dist/` está gitignored y la app los importa por su exports map).
build: engines-dist
	@sh -c 'ulimit -d 7340032; \
	  for n in 8192 4096 2048 1024; do ulimit -n $$n 2>/dev/null && break; done; \
	  pnpm -r --if-present build'

test:
	@echo "Running tests in apps/web..."
	@(cd apps/web && $(MAKE) test)
	@echo "Running tests in apps/contracts..."
	@(cd apps/contracts && $(MAKE) test)

type:
	@echo "Type-checking in apps/web..."
	@(cd apps/web && $(MAKE) type)
	@echo "Type-checking in apps/contracts..."
	@(cd apps/contracts && $(MAKE) type)

# Motores (rewards, gdcluster y los vendorizados de `m`): se compilan antes del
# build de la app.
engines-dist:
	@(cd apps/web && $(MAKE) engines-dist)

# Estructura (REQ/56) y direcciones de despliegue (REQ/60).
check:
	@./apps/web/bin/m m:check
	@./apps/web/bin/m contract:checkdeploy

# Solo la estructura (sin revisar los JSON de deployments, que dependen de la
# máquina: los artefactos son gitignored y no están en todos los clones).
check-structure:
	@./apps/web/bin/m m:check

# Servidores: `prod` compila y arranca el sitio (apps/web, Next) y `dev` sirve con
# recarga. Los dos usan el `PORT` de `apps/.env`, así que el puerto es la identidad
# del sitio: `prod-check` dice quién lo tiene antes de compilar y aborta si el que
# lo tiene no es el servidor de producción de este sitio (un `next dev`, un Next
# huérfano o un proceso ajeno). Un `EADDRINUSE` descubierto después del build deja
# el sitio sirviendo la compilación vieja (2026-12-08).
prod-check:
	@./apps/web/bin/prod-restart --check

prod: prod-check
	@echo "==> Compilando y arrancando apps/web (prod)"
	@(cd apps/web && $(MAKE) prod)

prod-stop:
	@(cd apps/web && $(MAKE) prod-stop)

dev:
	@(cd apps/web && $(MAKE) dev)
