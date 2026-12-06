# Diligent Records — guía para la demostración

R-#258 dejó el tool funcionando de punta a punta (modelo, rutas, store offline,
UI, exportación y recibos). Esto es lo que hay que hacer para enseñarlo y lo que
conviene mostrar en cinco minutos.

> Segundo demo, con los proyectos de JRS-Colombia y su marco lógico: [jrs-demo.md](jrs-demo.md).
> Son libros distintos del mismo motor; este recorrido no cambia.

## 1. Antes (una sola vez)

1. **Lista del piloto en el build.** `NEXT_PUBLIC_DILIGENT_WALLETS` se incrusta al
   compilar: hay que definirla **antes** de construir, con las billeteras que van a
   ver la entrada del menú y usar la API.
   ```sh
   # apps/.env (no se versiona)
   NEXT_PUBLIC_DILIGENT_WALLETS="0x84272a6dd0D5fE9ea2Ab28Cf96e72f4F7da00C5C"
   ```
   La compuerta **falla cerrada** (decisión 2026-12-04): con la lista vacía nadie
   entra — ni el menú, ni la página (muestra «está en piloto»), ni la API (403
   `not-allowlisted`).
2. **Datos de ejemplo.** El script es idempotente y crea un negocio con 22 asientos
   cuadrados, su catálogo de cuentas y el presupuesto del mes:
   ```sh
   cd apps/web
   node bin/diligent-demo.mjs --wallet 0x84272a6dd0D5fE9ea2Ab28Cf96e72f4F7da00C5C
   # --reset lo recrea, --dry-run dice qué haría
   ```
   Siembra en la base que use el sitio (`PG*` de `apps/.env`), no en un archivo.
3. **Desplegar.** La ruta es nueva, así que sin despliegue no existe en el sitio.

## 2. El recorrido (5 minutos)

1. Entrar con la billetera de la lista, abrir **☰ → Cursos → Diligent Records**
   (o ir directo a `/en/diligent-records`). Se ve “Tienda de Mama Grace” con el
   selector de proyecto.
2. **Resumen**: ingresos, gastos y resultado por moneda, calculados de los
   asientos (nada guardado).
3. **Registrar un ingreso**: monto, categoría “Ventas”, fecha de hoy, Guardar. El
   asiento se guarda primero en el dispositivo y se envía; aparece arriba en
   “Asientos recientes”.
4. **Adjuntar recibo**: en el mismo formulario, “Adjuntar recibo” con una foto.
   Se sube a `/api/anexos` (validación por magic bytes, cuota de 500 MB) y el
   asiento queda con su recibo.
5. **Presupuesto vs real**: en “Presupuestos”, “Comparar” muestra
   presupuestado / real / diferencia por cuenta.
6. **Respaldo**: “Respaldo (ZIP)” descarga el JSON del negocio, los recibos y un
   manifiesto con los hashes. “Exportar CSV” sirve para una hoja de cálculo.
7. **Sin conexión** (si el navegador lo permite): DevTools → Network → Offline,
   registrar un gasto; vuelve a “Online” y el asiento se envía solo (el contador
   “Pendientes de enviar” lo muestra mientras tanto).

## 3. Qué decir mientras se muestra

- Una cuenta, **varios negocios**: cada proyecto es un libro aparte
  (`plan_id`), con sus propias cuentas y su propio catálogo.
- **Partida doble sin contador**: el modo simple arma el asiento contrario; el
  servidor valida que las líneas sumen cero por moneda.
- **Los datos son del estudiante**: no se mezclan con los movimientos de la
  plataforma (`transaction`), que son otra cosa.
- **Offline de verdad**: se escribe en el dispositivo y se reenvía con la misma
  clave de idempotencia, así que reintentar no duplica.
- **Respaldo por negocio**: ZIP con JSON + recibos + hashes; migrar a la edición
  completa será importar ese mismo JSON.

## 4. El selector de proyectos: qué esperar

| Estado | Qué se ve | Qué significa |
|---|---|---|
| Cargando | «Cargando tus proyectos…» | la primera consulta está en vuelo (sin conexión tarda más: `GET /plans` falla y manda la caché del dispositivo) |
| Error 403 | «Diligent Records no está habilitado para esta billetera (lista del piloto)» | la billetera no está en `NEXT_PUBLIC_DILIGENT_WALLETS`; la lista se incrusta **al compilar** |
| Error 401 | «Tu sesión venció. Vuelve a firmar con tu billetera» | la cookie de sesión no llegó al servidor (cierra sesión y entra de nuevo) |
| Otro error | «No se pudieron cargar tus proyectos» + reintentar | red caída o servidor sin responder; el botón reintenta sin recargar |
| Vacío | «Crea tu primer proyecto para empezar a llevar las cuentas del negocio» | la cuenta no tiene proyectos: es el único caso en que se ofrece crearlo |

## 5. Si algo falla

| Síntoma | Causa probable |
|---|---|
| No aparece la entrada del menú | `NEXT_PUBLIC_DILIGENT_WALLETS` no estaba definida **al compilar**, o la billetera de la sesión no está en la lista |
| La ruta responde 403 `not-allowlisted` | misma causa: la API limita a la lista cuando está definida |
| El resumen está en blanco | el proyecto no tiene asientos (corre el script o registra uno) |
| “Recibo no se pudo subir” | archivo que no es foto/PDF (magic bytes), más de 5 MB o cuota de 500 MB agotada |
| Sin conexión no abre la página | primera visita con conexión: la ruta es dinámica y entra en la caché del service worker al visitarla |
| Un asiento sigue «en este dispositivo» al reconectar | la cola devuelve 401: la pista `walletAddress` del ítem encolado no coincide con la sesión (cierra sesión y entra de nuevo); desde el arreglo de R-#307 F8 el ítem lleva la pista en el cuerpo |
