import { chromium } from 'playwright';
import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';

export const BASE_URL = 'https://gestionpro.kastor.cl';
const DOWNLOAD_DIR_DEFAULT = process.env.DOWNLOAD_DIR || './downloads';

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

function normalizarRut(valor) {
  return (valor || '').toString().toLowerCase().replace(/[.\-\s]/g, '');
}

export function normalizarTexto(valor) {
  return (valor || '')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, '')
    .trim();
}

// Palabras que no ayudan a distinguir un condominio de otro.
const PALABRAS_GENERICAS = new Set(['condominio', 'edificio', 'comunidad', 'de', 'del', 'la', 'el', 'los', 'las']);

// Distancia de edición (Levenshtein) entre dos palabras, para tolerar errores
// de tipeo como "capikla" → "capilla" o "huchuraba" → "huechuraba".
function distancia(a, b) {
  const fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = fila[0];
    fila[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const arriba = fila[j];
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = arriba;
    }
  }
  return fila[b.length];
}

function palabrasClave(texto) {
  return normalizarTexto(texto).split(/\s+/).filter((p) => p && !PALABRAS_GENERICAS.has(p));
}

// Busca el condominio que mejor matchea la pista que dio el usuario (ej. "Santa Rosa").
// Primero por inclusión de texto en cualquier dirección; si no, por palabras
// parecidas (tolera 1 error de tipeo en palabras de hasta 6 letras y 2 en las
// más largas). Devuelve null si no hay match claro.
export function encontrarComunidad(comunidades, pista) {
  const pistaNorm = normalizarTexto(pista);
  // "condominio" o "el edificio" solos no dicen cuál es.
  if (!pistaNorm || !palabrasClave(pista).length) return null;
  const exacta = comunidades.find((c) => {
    const nombreNorm = normalizarTexto(c.nombre);
    return nombreNorm.includes(pistaNorm) || pistaNorm.includes(nombreNorm);
  });
  if (exacta) return exacta;

  const palabrasPista = palabrasClave(pista);
  if (!palabrasPista.length) return null;
  let mejor = null;
  let mejorPuntaje = 0;
  for (const c of comunidades) {
    const palabrasNombre = palabrasClave(c.nombre);
    const puntaje = palabrasPista.filter((p) =>
      palabrasNombre.some((n) => distancia(p, n) <= (Math.max(p.length, n.length) > 6 ? 2 : 1)),
    ).length;
    if (puntaje > mejorPuntaje) {
      mejor = c;
      mejorPuntaje = puntaje;
    }
  }
  // Al menos la mitad de las palabras de la pista tienen que calzar.
  return mejor && mejorPuntaje * 2 >= palabrasPista.length ? mejor : null;
}

function indiceMes(mes) {
  const idx = typeof mes === 'number' ? mes - 1 : MESES.findIndex((m) => m === mes.toLowerCase());
  if (idx < 0 || idx > 11) throw new Error(`Mes inválido: ${mes}`);
  return idx;
}

export function etiquetaMes(mes, anio) {
  const idx = indiceMes(mes);
  const nombre = MESES[idx][0].toUpperCase() + MESES[idx].slice(1);
  return `${nombre} ${anio}`;
}

// Los <select> de período en Kastor usan como value "YYYY-MM-01" (confirmado
// inspeccionando #select_desde). selectOption por label de texto falla de forma
// consistente en este sitio (motivo desconocido); por value funciona siempre.
export function valorMes(mes, anio) {
  const idx = indiceMes(mes);
  const mm = String(idx + 1).padStart(2, '0');
  return `${anio}-${mm}-01`;
}

export async function iniciarSesion(page) {
  await page.goto(`${BASE_URL}/login/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: 'Correo electrónico' }).fill(process.env.KASTOR_EMAIL);
  await page.getByRole('textbox', { name: 'Contraseña' }).fill(process.env.KASTOR_PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.waitForSelector('text=Listado de Comunidades', { timeout: 15000 });
}

// La entidad administradora (no un condominio real, no tiene trabajadores con
// liquidaciones de sueldo propias) — se excluye siempre de la búsqueda.
const RUTS_EXCLUIDOS = new Set(['77788399-2']);

// Desde el rediseño de Kastor (dic 2026) el listado de comunidades sale de su
// API (GET /api/comunidades, con la cookie de la sesión) y ya no trae el slug
// (edificio_xxx) que arma las URLs internas: se conoce recién al entrar (ver
// entrarAComunidad). Las pantallas dentro de cada comunidad no cambiaron.
export async function obtenerComunidades(page) {
  const respuesta = await page.request.get(`${BASE_URL}/api/comunidades`);
  if (!respuesta.ok()) throw new Error(`Kastor no entregó el listado de comunidades (HTTP ${respuesta.status()}).`);
  const todas = (await respuesta.json()).map((c) => ({
    id: c.id,
    rut: (c.rut || '').trim(),
    nombre: (c.nombre || '').trim(),
    slug: null,
  }));
  return todas.filter((c) => !RUTS_EXCLUIDOS.has(c.rut));
}

const LISTADO_URL = `${BASE_URL}/login`;

// Entra a la comunidad con su botón "Acceder" del listado y deja comunidad.slug
// leído de la URL a la que llega (/{slug}/ingresos/index); lo devuelve también.
// Ir directo por URL a una comunidad no sirve: "Acceder" pide un código de
// entrada a la API (POST /api/comunidades/{id}/entrada) y lo canjea en
// /{slug}/ingresos/canje, que es lo que fija la comunidad en la sesión.
export async function entrarAComunidad(page, comunidad) {
  await page.goto(LISTADO_URL);
  const fila = page.locator('tr').filter({ has: page.getByRole('cell', { name: comunidad.nombre, exact: true }) });
  await fila.getByRole('button', { name: 'Acceder' }).click({ timeout: 15000 });
  await page.waitForURL(/\/ingresos\/index/, { timeout: 15000 });
  comunidad.slug = new URL(page.url()).pathname.split('/')[1];
  return comunidad.slug;
}

async function irAReporteLiquidaciones(page, comunidad) {
  const slug = await entrarAComunidad(page, comunidad);
  await page.goto(`${BASE_URL}/${slug}/remuneraciones/reporte_liquidaciones`);
  await page.waitForSelector('.tools-menu-btn', { timeout: 15000 });
}

async function seleccionarMesEnFiltro(page, valorMesStr) {
  // El filtro "Mes" de la tabla usa internamente el id select_desde (oculta select_hasta
  // cuando Tipo de consulta = "Mes", porque no hace falta un rango).
  const selectMes = page.locator('#select_desde');
  await page.waitForFunction(
    () => {
      const el = document.getElementById('select_desde');
      return !!el && el.options.length > 1;
    },
    { timeout: 10000 },
  );
  // Un mes que aún no existe en Kastor (ej. el mes en curso antes de procesar
  // los sueldos) no aparece en el filtro: se avisa en vez de esperar 30 s.
  const existe = await page.evaluate(
    (valor) => {
      const opciones = document.getElementById('select_desde').options;
      for (let i = 0; i < opciones.length; i++) if (opciones[i].value === valor) return true;
      return false;
    },
    valorMesStr,
  );
  if (!existe) return false;
  await selectMes.selectOption(valorMesStr);
  await page.getByRole('button', { name: 'Consultar' }).click();
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  return true;
}

// ¿Están dos palabras a lo más a una letra de distancia (una cambiada, sobrante
// o faltante)? Ej. "danila" ~ "daniela", "lopes" ~ "lopez".
function casiIgual(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let diferencias = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diferencias > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return diferencias + (a.length - i) + (b.length - j) <= 1;
}

// Un nombre calza con la consulta si cada palabra de la consulta aparece en él
// (sin importar orden ni nombres del medio), tolerando un error de tipeo en
// palabras de 4 letras o más ("Danila Lopez" → "Daniela Lopez Montaño").
export function coincideNombre(consulta, nombre) {
  const palabras = normalizarTexto(consulta).split(/\s+/).filter(Boolean);
  const nombreNorm = normalizarTexto(nombre);
  const palabrasNombre = nombreNorm.split(/\s+/);
  return palabras.length > 0 && palabras.every((p) =>
    nombreNorm.includes(p) || (p.length >= 4 && palabrasNombre.some((w) => casiIgual(p, w))));
}

export async function buscarTrabajadorEnCondominio(page, comunidad, consulta, valorMesStr) {
  await irAReporteLiquidaciones(page, comunidad);
  if (!(await seleccionarMesEnFiltro(page, valorMesStr))) return null;

  const consultaNorm = normalizarRut(consulta);
  const filas = await page.evaluate(() => {
    const resultado = [];
    for (const fila of document.querySelectorAll('table tbody tr')) {
      const celdas = fila.querySelectorAll('td');
      const btn = fila.querySelector('.tools-menu-btn');
      if (celdas.length < 3 || !btn) continue;
      resultado.push({
        dataId: btn.getAttribute('data-id'),
        nombre: celdas[1]?.querySelector('.kastor-worker-name')?.innerText?.trim() || '',
        rut: celdas[2]?.innerText?.trim() || '',
      });
    }
    return resultado;
  });
  // Coincide si vino el RUT exacto, o si el nombre calza con la consulta
  // (primero sin errores de tipeo, después tolerándolos).
  const palabras = normalizarTexto(consulta).split(/\s+/).filter(Boolean);
  const exacto = (f) => palabras.length > 0 && palabras.every((p) => normalizarTexto(f.nombre).includes(p));
  return filas.find((f) => normalizarRut(f.rut) === consultaNorm || exacto(f))
    || filas.find((f) => coincideNombre(consulta, f.nombre))
    || null;
}

export async function descargarLiquidacion(page, { dataId, nombre }, { valorDesde, valorHasta, etiquetaArchivo, downloadDir = DOWNLOAD_DIR_DEFAULT }) {
  await page.locator(`.tools-menu-btn[data-id="${dataId}"]`).click();
  await page.locator(`.tools-op-descargar[data-id="${dataId}"]`).click();
  await page.waitForSelector('text=Descarga de Liquidaciones');

  if (valorDesde) {
    await page.locator('#download-desde').selectOption(valorDesde);
  }
  if (valorHasta) {
    await page.locator('#download-hasta').selectOption(valorHasta);
  }

  // El click abre un popup en blanco (efecto del target="_blank"), pero el evento
  // de descarga real dispara en la página principal, no en ese popup.
  page.once('popup', (p) => p.close().catch(() => {}));
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.getByRole('button', { name: 'Descargar PDF(s)' }).click(),
  ]);
  fs.mkdirSync(downloadDir, { recursive: true });
  const sufijo = (etiquetaArchivo || valorHasta || valorDesde || 'liquidacion').replace(/\s+/g, '_');
  const nombreArchivo = `${nombre.replace(/\s+/g, '_')}_${sufijo}.pdf`;
  const destino = path.join(downloadDir, nombreArchivo);
  await download.saveAs(destino);
  return destino;
}

// `periodos` ([{mes, anio}, ...], en orden de preferencia) reemplaza a mes/anio
// cuando no se sabe el mes: en cada condominio se prueba el primero y, si el
// trabajador no tiene liquidación ese mes, el siguiente (ej. "la última").
// `cantidad` > 1 ("las 3 últimas"): después de encontrarlo, sigue con los
// períodos siguientes en el mismo condominio y la misma sesión hasta juntar
// esa cantidad; vienen en `liquidaciones` (la primera también en archivo/mes/anio).
export async function obtenerLiquidacion({ consulta, mes, anio, periodos, condominio, cantidad = 1, headless = true, downloadDir }) {
  const opciones = (periodos || [{ mes, anio }]).map((p) => ({ ...p, valor: valorMes(p.mes, p.anio) }));
  const etiqueta = opciones.map((p) => etiquetaMes(p.mes, p.anio)).join(' ni ');
  const browser = await chromium.launch({ headless });
  // Viewport alto a propósito: el menú de "Descargar" de una fila se despliega
  // relativo a su posición en la tabla, y con el viewport chico por defecto
  // (1280x720) una fila más abajo en una comunidad con muchos trabajadores deja
  // el menú fuera del viewport — Playwright scrollea la página pero el menú no
  // se mueve con ella, y el click termina en timeout (visto en prod).
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 2200 } });
  const page = await context.newPage();
  try {
    await iniciarSesion(page);
    const comunidades = await obtenerComunidades(page);

    // Si el usuario indicó el condominio, lo probamos primero (ahorra tiempo).
    // Importante: NO se excluye del resto de la lista — si ese primer intento
    // falla por algo transitorio (timeout de red, Kastor lento), el loop de
    // abajo lo vuelve a intentar en su posición normal en vez de perderlo para
    // siempre (bug real visto en prod: el hint matcheaba la comunidad correcta,
    // un timeout la tiraba, y como estaba excluida del resto nunca se
    // reintentaba, dando 404 pese a que la persona sí trabajaba ahí).
    let ordenBusqueda = comunidades;
    const pista = condominio ? encontrarComunidad(comunidades, condominio) : null;
    if (pista) {
      console.error(`Condominio indicado por el usuario matcheó: "${pista.nombre}" — probando ahí primero.`);
      ordenBusqueda = [pista, ...comunidades];
    }

    for (const comunidad of ordenBusqueda) {
      console.error(`Revisando "${comunidad.nombre}"...`);
      let encontrado;
      let periodo;
      try {
        for (periodo of opciones) {
          encontrado = await buscarTrabajadorEnCondominio(page, comunidad, consulta, periodo.valor);
          if (encontrado) break;
        }
      } catch (err) {
        console.warn(`Aviso: no se pudo revisar "${comunidad.nombre}" (${comunidad.slug}): ${err.message.split('\n')[0]}`);
        continue;
      }
      if (encontrado) {
        const descargar = (fila, p) => descargarLiquidacion(page, fila, {
          valorDesde: p.valor,
          valorHasta: p.valor,
          etiquetaArchivo: etiquetaMes(p.mes, p.anio),
          downloadDir,
        });
        const liquidaciones = [{ archivo: await descargar(encontrado, periodo), mes: periodo.mes, anio: periodo.anio }];
        // Meses anteriores en el mismo condominio (un mes sin liquidación se salta).
        for (const p of opciones.slice(opciones.indexOf(periodo) + 1)) {
          if (liquidaciones.length >= cantidad) break;
          try {
            const fila = await buscarTrabajadorEnCondominio(page, comunidad, encontrado.rut || consulta, p.valor);
            if (fila) liquidaciones.push({ archivo: await descargar(fila, p), mes: p.mes, anio: p.anio });
          } catch (err) {
            console.warn(`Aviso: no se pudo bajar ${etiquetaMes(p.mes, p.anio)} de ${encontrado.nombre}: ${err.message.split('\n')[0]}`);
          }
        }
        return { ...encontrado, comunidad: comunidad.nombre, slug: comunidad.slug, ...liquidaciones[0], liquidaciones };
      }
    }
    throw new Error(
      `No se encontró a "${consulta}" con liquidación de ${etiqueta} en ninguno de los ${comunidades.length} condominios.`,
    );
  } finally {
    await browser.close();
  }
}
