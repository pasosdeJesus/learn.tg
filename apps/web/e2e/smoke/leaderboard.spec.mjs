import 'dotenv/config';
import axios from 'axios';
import https from 'https';

// Sitio bajo prueba: SITE_URL (dev :9001, producción https://learn.tg)
const BASE_URL = process.env.SITE_URL || 'https://learn.tg:9001';

// Configurar cliente HTTP que ignore certificados autofirmados (para desarrollo)
const apiClient = axios.create({
  baseURL: BASE_URL,
  httpsAgent: new https.Agent({
    rejectUnauthorized: false
  }),
  headers: {
    'User-Agent': 'Leaderboard-E2E-Test/1.0'
  }
});

// Textos esperados en español
const EXPECTED_SPANISH = {
  title: 'Tabla de Clasificación',
  subtitle: 'Sigue las contribuciones y logros de los usuarios',
  countryLabel: 'País:',
  allCountries: 'Todos los países',
  tableHeaders: {
    rank: 'Posición',
    user: 'Usuario',
    country: 'País',
    profileScore: 'Puntaje de Perfil',
    scholarship: 'Beca (USDT)',
    ubi: 'UBI (CELO)',
    donations: 'Donaciones (USDT)',
    // R-#278
    guideScore: 'Puntaje en Guías',
    guidesApproved: 'Aprobadas',
    guidesUsdt: 'Pagadas USDT',
    guidesSlearn: 'Pagadas SLEARN',
    platformScore: 'Puntaje de Plataforma',
    // R-#163: columna de referidos por fila (R-#278 §4)
    referrals: 'Referidos'
  },
  explanations: {
    // profileScore: Client-rendered, not in server HTML — skipped
    scholarship: 'Beca (USDT) se recibe como becas educativas.',
    ubi: 'UBI (CELO) se recibe a través de reclamos de ingreso básico universal.',
    donations: 'Donaciones (USDT) son contribuciones hechas para apoyar la plataforma.'
  }
};

// Textos esperados en inglés
const EXPECTED_ENGLISH = {
  title: 'Leaderboard',
  subtitle: 'Track user contributions and achievements',
  countryLabel: 'Country:',
  allCountries: 'All countries',
  tableHeaders: {
    rank: 'Rank',
    user: 'User',
    country: 'Country',
    profileScore: 'Profile Score',
    scholarship: 'Scholarship (USDT)',
    ubi: 'UBI (CELO)',
    donations: 'Donations (USDT)',
    // R-#278
    guideScore: 'Guide Score',
    guidesApproved: 'Approved',
    guidesUsdt: 'Paid USDT',
    guidesSlearn: 'Paid SLEARN',
    platformScore: 'Platform Score',
    // R-#163: referrals column per row (R-#278 §4)
    referrals: 'Referrals'
  },
  explanations: {
    // profileScore: Not in server HTML (rendered client-side) — skipped
    scholarship: 'Scholarship (USDT) is received as educational grants.',
    ubi: 'UBI (CELO) is received through universal basic income claims.',
    donations: 'Donations (USDT) are contributions made to support the platform.'
  }
};

// Función para normalizar HTML eliminando comentarios, etiquetas y espacios extra
function normalizeHtml(html) {
  // Eliminar comentarios HTML
  let cleaned = html.replace(/<!--.*?-->/gs, ' ');
  // Eliminar etiquetas HTML (conserva el contenido entre ellas)
  cleaned = cleaned.replace(/<[^>]*>/g, ' ');
  // Reemplazar múltiples espacios, saltos de línea, etc. con un solo espacio
  cleaned = cleaned.replace(/\s+/g, ' ');
  return cleaned.trim();
}

// Función para verificar si un texto existe en el HTML
function verifyText(html, expectedText, description) {
  // Normalizar HTML eliminando comentarios y espacios extra
  const normalizedHtml = normalizeHtml(html);
  const normalizedExpected = normalizeHtml(expectedText);
  const found = normalizedHtml.includes(normalizedExpected);
  if (found) {
    console.log(`✅ ${description}: "${expectedText}"`);
    return true;
  } else {
    console.log(`❌ ${description}: NO SE ENCONTRÓ "${expectedText}"`);
    // Mostrar fragmento del HTML normalizado para debugging
    const snippet = normalizedHtml.substring(0, 1000);
    console.log(`   Fragmento HTML normalizado (primeros 1000 chars): ${snippet.substring(0, 300)}...`);
    // También mostrar el texto esperado normalizado
    console.log(`   Texto esperado normalizado: "${normalizedExpected}"`);
    return false;
  }
}

// Función para verificar múltiples textos
function verifyTexts(html, expectedTexts, description) {
  console.log(`\n🔍 Verificando ${description}:`);
  let allPassed = true;

  for (const [key, text] of Object.entries(expectedTexts)) {
    if (typeof text === 'object') {
      // Si es un objeto anidado, verificar recursivamente
      console.log(`  📋 ${key}:`);
      for (const [subKey, subText] of Object.entries(text)) {
        const passed = verifyText(html, subText, `    ${subKey}`);
        if (!passed) allPassed = false;
      }
    } else {
      const passed = verifyText(html, text, `  ${key}`);
      if (!passed) allPassed = false;
    }
  }

  return allPassed;
}

// Función para verificar elementos HTML importantes
function verifyStructure(html, lang) {
  console.log(`\n🏗️  Verificando estructura para ${lang}:`);
  const checks = [
    { selector: 'h1', description: 'Título principal (h1)' },
    { selector: 'table', description: 'Tabla de datos' },
    { selector: 'thead', description: 'Cabecera de tabla' },
    { selector: 'tbody', description: 'Cuerpo de tabla' },
    { selector: 'select', description: 'Selector de país' },
    { selector: 'button', description: 'Botones (paginación/ordenamiento)' }
  ];

  let allPresent = true;
  for (const check of checks) {
    const regex = new RegExp(`<${check.selector}[^>]*>`, 'i');
    const found = regex.test(html);
    if (found) {
      console.log(`✅ ${check.description}`);
    } else {
      console.log(`❌ ${check.description} NO ENCONTRADO`);
      allPresent = false;
    }
  }

  return allPresent;
}

// Función para probar API de leaderboard
async function testLeaderboardAPI(lang) {
  console.log(`\n📊 Probando API de leaderboard para ${lang}:`);

  try {
    // Probar endpoint básico
    // R-#278: se consulta con el `sortBy` que usa la página por omisión, para que un
    // despliegue con el submódulo `app/api` viejo (que no conoce `guide_score`) falle aquí.
    const response = await apiClient.get('/api/leaderboard', {
      params: {
        lang,
        page: 1,
        limit: 10,
        sortBy: 'platform_score',
        sortOrder: 'desc'
      }
    });

    if (response.status === 200) {
      console.log(`✅ API responde correctamente (status: ${response.status})`);

      const data = response.data;
      const hasData = data.data && Array.isArray(data.data);
      const hasCountries = data.countries && Array.isArray(data.countries);
      const hasPagination = data.pagination;

      console.log(`   • Datos de usuarios: ${hasData ? `✅ (${data.data.length} registros)` : '❌'}`);
      console.log(`   • Lista de países: ${hasCountries ? `✅ (${data.countries.length} países)` : '❌'}`);
      console.log(`   • Paginación: ${hasPagination ? '✅' : '❌'}`);

      if (hasPagination) {
        console.log(`     - Página: ${data.pagination.page}`);
        console.log(`     - Límite: ${data.pagination.limit}`);
        console.log(`     - Total: ${data.pagination.total}`);
        console.log(`     - Total páginas: ${data.pagination.totalPages}`);
      }

      // R-#278: conteos por guía y su suma, en cada fila.
      const GUIDE_FIELDS = ['guide_approved', 'guide_usdt', 'guide_slearn', 'guide_score'];
      const first = data.data?.[0];
      const hasGuideCounts =
        !!first && GUIDE_FIELDS.every((field) => typeof first[field] === 'number');
      const sumsOk = !!first && first.guide_score === first.guide_approved + first.guide_usdt + first.guide_slearn;
      // R-#278 §4: el puntaje de plataforma, el de perfil y los referidos se publican por fila
      // (la poblacion del tablero deja fuera la region tipo 2).
      const ROW_FIELDS = ['platform_score', 'profilescore', 'referral_count'];
      const hasRowFields = !!first && ROW_FIELDS.every((field) => first[field] !== undefined);
      console.log(`   • Puntaje de plataforma, de perfil y referidos (R-#278 §4): ${hasRowFields ? '✅' : '❌'}`);
      if (data.data?.length && !hasRowFields) {
        return { success: false, error: 'faltan platform_score, profilescore o referral_count' };
      }
      // La columna de religión se retiró del leaderboard (vive en /admin/users).
      const exposesReligion = (data.data || []).some((row) => 'religion' in row);
      if (exposesReligion || data.rules !== undefined) {
        return { success: false, error: 'el leaderboard expone religión o reglas de religión' };
      }
      console.log('   • Sin campo de religión ni reglas de religión: ✅');
      console.log(`   • Conteos por guía (R-#278): ${hasGuideCounts ? '✅' : '❌'}`);
      if (data.data?.length && hasGuideCounts) {
        console.log(
          `     - ${first.username}: aprobadas=${first.guide_approved} USDT=${first.guide_usdt} SLEARN=${first.guide_slearn} guide_score=${first.guide_score} ${sumsOk ? '✅' : '❌ (no suma)'}`,
        );
      }
      if (data.data?.length && (!hasGuideCounts || !sumsOk)) {
        return { success: false, error: 'faltan los campos de R-#278 o la suma no cuadra' };
      }

      return { success: true, data };
    } else {
      console.log(`❌ API respondió con status: ${response.status}`);
      return { success: false, error: `Status ${response.status}` };
    }
  } catch (error) {
    console.log(`❌ Error al probar API: ${error.message}`);
    if (error.response) {
      console.log(`   • Status: ${error.response.status}`);
      console.log(`   • Data: ${JSON.stringify(error.response.data)}`);
    }
    return { success: false, error: error.message };
  }
}

// Función principal para probar un idioma
async function testLanguage(lang) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`🌐 PROBANDO LEADERBOARD EN ${lang.toUpperCase()}`);
  console.log(`${'='.repeat(60)}`);

  const expectedTexts = lang === 'es' ? EXPECTED_SPANISH : EXPECTED_ENGLISH;
  const url = `/${lang}/leaderboard`;

  try {
    // 1. Descargar página HTML
    console.log(`\n📥 Descargando página: ${url}`);
    const response = await apiClient.get(url, {
      responseType: 'text',
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });

    if (response.status !== 200) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const html = response.data;
    console.log(`✅ Página descargada (${html.length} bytes)`);

    // 2. Verificar textos en el idioma correcto
    const textsPassed = verifyTexts(html, expectedTexts, `textos en ${lang}`);

    // 3. Verificar estructura HTML
    const structurePassed = verifyStructure(html, lang);

    // 4. Probar API de leaderboard
    const apiResult = await testLeaderboardAPI(lang);

    // Resumen
    console.log(`\n${'='.repeat(60)}`);
    console.log(`📋 RESUMEN PARA ${lang.toUpperCase()}:`);
    console.log(`${'='.repeat(60)}`);
    console.log(`• Textos en ${lang}: ${textsPassed ? '✅ PASÓ' : '❌ FALLÓ'}`);
    console.log(`• Estructura HTML: ${structurePassed ? '✅ PASÓ' : '❌ FALLÓ'}`);
    console.log(`• API de leaderboard: ${apiResult.success ? '✅ PASÓ' : '❌ FALLÓ'}`);

    return {
      success: textsPassed && structurePassed && apiResult.success,
      textsPassed,
      structurePassed,
      apiSuccess: apiResult.success,
      htmlLength: html.length
    };

  } catch (error) {
    console.log(`\n❌ ERROR al probar ${lang}: ${error.message}`);
    if (error.response) {
      console.log(`• Status: ${error.response.status}`);
      console.log(`• Data: ${error.response.data}`);
    }
    return {
      success: false,
      error: error.message
    };
  }
}

// Función principal
async function runTest() {
  console.log('🚀 INICIANDO PRUEBAS E2E DEL LEADERBOARD');
  console.log('🔗 URL base: ' + BASE_URL);
  console.log('📅 Fecha:', new Date().toISOString());
  console.log('');

  try {
    // Probar ambos idiomas
    const esResult = await testLanguage('es');
    const enResult = await testLanguage('en');

    // Resumen final
    console.log(`\n${'='.repeat(60)}`);
    console.log('🎯 RESUMEN FINAL DE PRUEBAS');
    console.log(`${'='.repeat(60)}`);
    console.log('ESPAÑOL:');
    console.log(`  • Textos: ${esResult.textsPassed ? '✅' : '❌'}`);
    console.log(`  • Estructura: ${esResult.structurePassed ? '✅' : '❌'}`);
    console.log(`  • API: ${esResult.apiSuccess ? '✅' : '❌'}`);
    console.log(`  • Resultado: ${esResult.success ? '✅ PASÓ' : '❌ FALLÓ'}`);

    console.log('\nINGLÉS:');
    console.log(`  • Textos: ${enResult.textsPassed ? '✅' : '❌'}`);
    console.log(`  • Estructura: ${enResult.structurePassed ? '✅' : '❌'}`);
    console.log(`  • API: ${enResult.apiSuccess ? '✅' : '❌'}`);
    console.log(`  • Resultado: ${enResult.success ? '✅ PASÓ' : '❌ FALLÓ'}`);

    console.log(`\n${'='.repeat(60)}`);

    const allPassed = esResult.success && enResult.success;
    if (allPassed) {
      console.log('🎉 ¡TODAS LAS PRUEBAS PASARON EXITOSAMENTE!');
      console.log('La internacionalización del leaderboard está funcionando correctamente.');
      process.exit(0);
    } else {
      console.log('⚠️  ALGUNAS PRUEBAS FALLARON. Revisar los errores arriba.');
      process.exit(1);
    }

  } catch (error) {
    console.error('\n❌ ERROR FATAL DURANTE LAS PRUEBAS:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

// Ejecutar pruebas
runTest();