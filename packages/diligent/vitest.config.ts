import { defineConfig } from 'vitest/config'

// R-#258 P6: las pruebas del dominio viven con el motor. Node puro: sin jsdom, sin
// IndexedDB; el almacén del dispositivo se prueba en la app que lo implementa.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
