/**
 * Lectura de variables de entorno **en tiempo de ejecución**.
 *
 * Next reemplaza las referencias literales `process.env.NOMBRE` en el bundle del servidor
 * con el valor que había al compilar, así que un cambio en `.env` exigiría un rebuild. La
 * forma indexada (`process.env[nombre]`) no se reemplaza: se lee del entorno del proceso en
 * cada llamada, de modo que basta reiniciar el sitio para aplicar el cambio.
 *
 * Es lo que usan las variables que el operador ajusta por despliegue (reclamos, socios).
 */
export function runtimeEnv(name: string): string {
  return String(process.env[name] ?? '')
}
