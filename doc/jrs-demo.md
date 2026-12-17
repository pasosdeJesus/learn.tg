# Diligent Records — segundo demo: los proyectos de JRS-Colombia

Guía para enseñar el mismo motor de [R-#258](https://github.com/pasosdeJesus/learn.tg/issues/258) con la forma de trabajo
de JRS-Colombia: **proyectos financieros** con financiador, periodo, moneda y marco
lógico ([R-#308](https://github.com/pasosdeJesus/learn.tg/issues/308)). El demo de «La tienda de mamá Grace» sigue
intacto: son libros distintos del mismo motor.

## 1. Qué se siembra

Dos proyectos, con datos **reales de estructura** y montos marcados como reales o de
ejemplo:

| Proyecto | Moneda | Presupuesto | Marco lógico | Montos |
|---|---|---:|---|---|
| 329 «Paz-cificos AECID (JRS)» | EUR | 244.078,34 | 2 objetivos, 3 resultados, 12 actividades | reales del volcado; el financiador queda «por confirmar» |
| 338 «Caminos de esperanza (JRS)» | COP | 180.000.000,00 | 1 objetivo, 3 resultados, 8 actividades | **de ejemplo** (se marcan en la ficha) |

Cada libro trae: catálogo de **rubros** (servicios, materiales, alimentación,
transporte, alojamiento, comunicaciones, administración, ayudas), presupuesto por
rubro del periodo, presupuesto por actividad en `metadata.jrs`, desembolsos del
financiador y gastos repartidos en las actividades, con el rubro y el producto en
`metadata.jrs` de cada asiento.

## 2. Preparar (una sola vez)

1. La billetera tiene que estar en la lista del piloto (`NEXT_PUBLIC_DILIGENT_WALLETS`):
   la compuerta falla cerrada, así que una billetera ausente ve
   «Diligent Records está en piloto» y la API contesta 403 `not-allowlisted` aunque
   los datos estén sembrados.
2. La billetera tiene que existir en la cuenta: entra una vez en learn.tg y firma.
3. Comprueba dónde escribe el script (no imprime credenciales):

   ```sh
   cd apps/web
   node bin/jrs-demo.mjs --wallet 0x… --where
   ```

4. Ensaya sin escribir y revisa que los presupuestos cuadren (el script **falla** si
   la suma por actividad no coincide con el total del proyecto):

   ```sh
   node bin/jrs-demo.mjs --wallet 0x… --dry-run
   ```

5. Siembra:

   ```sh
   node bin/jrs-demo.mjs --wallet 0x…
   ```

   Es idempotente: si ya existen los libros JRS de esa cuenta no duplica nada y lo
   dice. `--reset` los borra (con sus recibos y archivos) y los recrea; no toca otros
   proyectos, como el de Mama Grace.

6. La lista del piloto se incrusta al compilar: la billetera debe estar en
   `NEXT_PUBLIC_DILIGENT_WALLETS` **antes del build** del sitio.

## 3. El recorrido (5 minutos)

1. Abre `/{lang}/diligent-records` con la billetera del piloto.
2. El selector muestra los dos proyectos JRS (y el demo anterior si existe).
3. **Ficha**: financiador, periodo, moneda, presupuesto total y ejecutado. Si el
   proyecto es de ejemplo, lo dice.
4. **Marco lógico**: resultados y actividades con presupuestado, ejecutado,
   diferencia y %, calculado con los asientos que ya sirve la ruta.
5. **Registrar un gasto**: monto, rubro, **actividad del marco lógico** (selector que
   sólo aparece en estos proyectos), fecha, descripción y recibo. Al guardar, la
   actividad sube su ejecutado.
6. **Resumen** por moneda: desembolsos contra gastos, sin conversión. EUR y COP nunca
   se mezclan.
7. **Respaldo**: CSV de asientos o ZIP con el JSON del negocio (incluye el marco
   lógico), los recibos y el manifiesto de hashes.

## 4. Qué decir mientras se muestra

- El mismo motor sirve para la tienda de una familia y para un convenio con
  financiador: cambian los datos, no el modelo.
- El marco lógico vive en `metadata` del proyecto: nada de tablas nuevas; el modelo
  durable (presupuesto del marco lógico y gasto ejecutado en `cor1440`) se decide en
  `si-jrscol2/REQ/10`.
- La contabilidad es de partida doble verificada en el servidor: cada gasto son dos
  líneas que suman cero.
- Los montos de ejemplo están marcados; ninguno es una cifra institucional que no
  hayamos decidido enseñar.

## 5. Si algo falla

| Síntoma | Causa probable |
|---|---|
| `--dry-run` falla con «los marcos lógicos no cuadran» | se editó un presupuesto en el script sin ajustar el total; la suma por actividad debe dar el total del proyecto |
| El plan existe pero no aparece la vista de proyecto | `metadata.jrs` no llegó al plan: vuelve a sembrar con `--reset` |
| El selector de actividad no aparece | el plan seleccionado no es JRS (no trae `metadata.jrs`); es el comportamiento esperado |
| «La pista de billetera…» o 401 al guardar | cierra sesión y vuelve a entrar; la cola offline lleva la pista en el cuerpo (R-#307 F8) |
| Los montos de 338 se ven como reales | es el proyecto de ejemplo: la ficha debe mostrar «montos de ejemplo»; si no, falta `ilustrativo: true` en `metadata.jrs` |
| 403 `not-allowlisted` | la lista del piloto se incrusta al compilar: despliega con la billetera incluida |
