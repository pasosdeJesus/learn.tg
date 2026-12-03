# Reconciliar las becas de crucigrama con la cadena

Script: `apps/web/scripts/reconcile-scholarships.ts` (R-#303). Escribe en
`transaction` la fila que falta cuando la cadena dice que una beca de guía se pagó y
la base no la tiene (pagos anteriores al registro por token de R-#279 o migrados de
vaults V3/V4). **No escanea bloques**: recorre las direcciones que ya están en
`billetera_usuario` y lee `getStudentGuideStatus` del vault V5; el hash de la
transacción sale del índice del explorador por dirección.

## 1. Uso

Desde `apps/web` (usa el `.env` de `apps/` y `~/.pgpass` como el resto de `bin/m`):

```sh
node scripts/reconcile-scholarships.ts                  # informe: dice qué falta, no escribe
node scripts/reconcile-scholarships.ts --fix             # escribe lo que falte
node scripts/reconcile-scholarships.ts --fix --wallet 0x… --course 2 --limit 200
node scripts/reconcile-scholarships.ts --fix --dry-run   # mismo informe, sin escritura
```

- **Idempotente:** correrlo dos veces seguidas no duplica nada; la segunda pasada no
  encuentra filas que escribir.
- Si un pago on-chain no aparece en el índice del explorador, lo **reporta** y no
  inventa el hash.
- Nunca imprime claves ni credenciales.

## 2. Programación

El operador lo programa en la máquina que tenga la base de producción (`crontab -e`
del usuario que corre el script; en adJ el `cron` es `cron`/`doas crontab -u …`).
Una corrida diaria de madrugada es suficiente: sólo escribe lo que falte.

```cron
# Reconcilia becas de guía con la cadena (R-#303). Sale a 0 aunque no haya nada que
# escribir; el log permite revisar qué encontró.
15 3 * * * cd /ruta/a/learn.tg/apps/web && node scripts/reconcile-scholarships.ts --fix >> /var/log/learntg-reconcile-scholarships.log 2>&1
```

- **Ruta:** la del checkout de producción (donde vive `apps/.env`).
- **Periodicidad:** diaria; si se paga una beca y la fila no aparece, al día
  siguiente queda registrada.
- **Log:** archivo del `crontab` (arriba, `/var/log/learntg-reconcile-scholarships.log`);
  conviene rotarlo con `newsyslog` como el resto de logs del sitio.
- Antes de programarlo, una corrida manual sin `--fix` para ver el estado.

## 3. Dónde corre la regla

- La **regla** («una guía se paga una vez por cuenta») se hace cumplir en
  `packages/rewards/src/routes/check-crossword.ts` con la tabla `transaction` de la
  base; no hay lectura extra a la cadena por esta regla (R-#303 §2.0).
- El **contrato no cambia** por R-#303: el enfriamiento y la unicidad por cuenta se
  resuelven en el backend.
- El registro de cada pago por token vive en
  `packages/rewards/src/lib/scholarship-records.ts`; el script usa el mismo módulo.
