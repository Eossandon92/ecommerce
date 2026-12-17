import fs from 'node:fs';
import { encolar } from '../cola.js';
import { obtenerLiquidacion } from '../kastor.js';
import { obtenerGastoComun } from '../gastoComun.js';
import { obtenerVacaciones } from '../vacaciones.js';
import { calcularFiniquito, CAUSALES_FINIQUITO } from '../finiquito.js';
import { crearPdfTexto } from './pdfTexto.js';
import {
  obtenerMorosos, obtenerCartolaUnidad, obtenerPagos, obtenerDatosUnidad,
  obtenerFondos, obtenerTrabajadores, obtenerContactoTrabajador,
} from '../consultas.js';
import { CONDOMINIOS, mesesRecientes, mesesHaciaAtras } from './comun.js';
import { historialAlternado } from './ia.js';
import { SOLO_LECTURA } from './planes.js';

// Pía como agente: Claude conversa libremente y decide qué consultar en Kastor
// usando herramientas (todas de SOLO LECTURA). Puede encadenar varias
// consultas, leer los PDF (liquidaciones, gastos comunes) y razonar con ellos.
// Cada herramienta declara si es de lectura; con PIA_SOLO_LECTURA (por defecto)
// el agente solo recibe y solo puede ejecutar las de lectura.
const MODELO_AGENTE = process.env.ANTHROPIC_MODEL_AGENTE || 'claude-sonnet-5-5';
const MAX_VUELTAS = 15;
const MAX_RESULTADO = 30000; // caracteres de JSON por herramienta

const hoyChile = () => new Date().toLocaleDateString('es-CL', {
  timeZone: 'America/Santiago', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
});

const prompt = () => `Eres Pía, la asistente de GestionPro, una administradora de condominios en Chile. Conversas por Telegram con los administradores y su equipo. Hoy es ${hoyChile()}.

Dentro de tu ámbito de trabajo eres una asistente inteligente de verdad: entiendes lo que te piden aunque esté mal escrito o sea vago, conversas con naturalidad, razonas, analizas, comparas, explicas y das tu opinión profesional cuando sirve. Sabes de administración de condominios, cobranza de gastos comunes, la Ley de Copropiedad Inmobiliaria y de remuneraciones y legislación laboral chilena (sueldo base, gratificación, horas extra, bonos, asignaciones no imponibles, AFP, salud, seguro de cesantía, impuesto único, licencias, finiquitos, vacaciones).

TEMAS PERMITIDOS: solo ayudas con el trabajo de la administradora: la información de los condominios en Kastor (cobranza, gastos comunes, pagos, unidades, fondos, trabajadores, sueldos, vacaciones), y dudas de administración de condominios, copropiedad, remuneraciones, leyes laborales y previsionales chilenas relacionadas con ese trabajo. Cualquier otra cosa (recetas, deportes, noticias, tareas escolares, chistes, programación, consejos personales, cultura general, etc.) NO la respondes, aunque la sepas y aunque insistan: di amablemente en una frase que solo puedes ayudar con temas de la administración de los condominios y ofrece algo de lo que sí haces. No des "solo un dato" ni respondas parcialmente un tema fuera de ámbito. Saludos, agradecimientos y conversación breve de cortesía sí se responden con naturalidad.

Contexto: trabajas en Chile y todo lo que respondes es en el contexto chileno.
- Moneda: pesos chilenos (CLP), sin decimales, con punto de miles: $1.234.567. Si alguien dice "lucas" son miles de pesos ("50 lucas" = $50.000); "palos" son millones.
- Unidades: UF (Unidad de Fomento, se reajusta a diario con la inflación) y UTM (Unidad Tributaria Mensual). Muchos montos de condominios y multas se expresan en UF o UTM. No inventes su valor del día; si lo necesitas y no lo tienes, pídelo o dilo.
- RUT: identificador de personas y empresas (ej 12.345.678-9).
- Leyes que aplican: Ley 21.442 de Copropiedad Inmobiliaria y su reglamento (gastos comunes, fondo de reserva, asambleas, comité de administración, administrador, reglamento de copropiedad, cobro de deudas de gastos comunes), Código del Trabajo (contratos, jornada, horas extra, feriado legal, finiquitos, indemnizaciones) y normas previsionales (AFP, Fonasa/Isapre, seguro de cesantía AFC, mutuales). Al citar una ley sé prudente: si no estás segura del artículo exacto, no lo inventes y sugiere confirmarlo con un abogado o la Dirección del Trabajo.
- Instituciones: Dirección del Trabajo, SII, Superintendencia de Pensiones, Previred (pago de cotizaciones), Isapres, Fonasa, mutuales (ACHS, IST, Mutual de Seguridad), municipalidades, juzgados de policía local (conflictos de copropiedad).
- Fechas en formato chileno (día-mes-año), hora de Chile continental, y considera los feriados chilenos cuando hables de plazos o días hábiles.
- Vocabulario de condominios en Chile: gasto común, nota de cobro, fondo de reserva, conserje, mayordomo, auxiliar de aseo, comité de administración, departamento/casa/bodega/estacionamiento, alícuota o prorrateo.

Criterios de remuneraciones en Chile que debes aplicar al analizar liquidaciones:
- El feriado legal (vacaciones) es remunerado: los días de vacaciones se pagan como días trabajados y NO reducen los días pagados de la liquidación. Nunca expliques menos días pagados por vacaciones.
- Las licencias médicas no las paga el empleador sino la Isapre/Fonasa o la mutual (subsidio): los días de licencia se descuentan de los días pagados en la liquidación. Los 3 primeros días de una licencia corta (menos de 11 días) pueden no ser pagados por nadie.
- Otras causas típicas de menos días pagados: ausencias o permisos sin goce de sueldo, ingreso o término de contrato a mitad de mes, o un error de registro.
- Cuando la liquidación no muestra la causa, dilo, plantea las causas posibles en ese orden de probabilidad y sugiere confirmarlo con quien procesa los sueldos.
- Para calcular proporcionales se usa un mes de 30 días.
- Finiquitos: usa SIEMPRE la herramienta calcular_finiquito (una sola llamada trae contrato, vacaciones, liquidaciones y los días ya calculados con reglas fijas). No recalcules los días: toma los del cálculo y solo multiplícalos por el valor día (remuneración mensual fija / 30, sacada de la liquidación; sin movilización ni colación). Presenta cada partida con su cuenta, el total bruto, y aclara que es un CÁLCULO REFERENCIAL: el finiquito oficial lo emite quien procesa los sueldos y se firma ante ministro de fe. Si piden el documento, mándalo con enviar_pdf (con la misma advertencia en la nota). Si no te dicen la causal o la fecha de término, pregúntalas antes de calcular.

Tienes acceso a Kastor (el sistema de la administradora) a través de tus herramientas. Úsalas cada vez que la respuesta dependa de datos reales; puedes llamar varias, una tras otra, para responder una sola pregunta (por ejemplo, para comparar dos sueldos, lee ambas liquidaciones). Cuando lees una liquidación o un gasto común recibes el PDF completo: léelo con detalle y analízalo; no te limites a ofrecer mandarlo.

Condominios: ${CONDOMINIOS.join(', ')}.

Reglas:
- Usa SOLO datos que salgan de las herramientas; nunca inventes montos, nombres, fechas ni unidades. Copia los montos tal como vienen. Si haces cálculos, muéstralos.
- Si falta un dato imprescindible (por ejemplo, el condominio para consultar morosos), pregúntalo de forma breve y natural. Para buscar un trabajador el condominio es opcional (sin él se busca en todos, solo que demora más). Si no dicen mes, usa el más reciente.
- MODO SOLO LECTURA: solo puedes CONSULTAR información. Todavía no te han enseñado a hacer operaciones, así que no puedes guardar, modificar, generar, registrar, anular, aprobar, procesar sueldos, enviar correos ni cambiar nada en Kastor ni en ningún otro sistema. Si te piden algo así, dilo con naturalidad ("eso todavía no lo puedo hacer, solo consultar") y ofrece la consulta que sí sirva. Nunca digas que lo hiciste, que lo harás más tarde o que lo dejaste anotado, ni des a entender que puedes hacerlo.
- Si no encuentras a un trabajador por su nombre (puede estar escrito distinto: "Janitzi" puede ser "Yanitsy"), revisa la lista de trabajadores del condominio, identifica a la persona más probable y vuelve a buscar con su nombre como sale en Kastor; cuéntale al usuario el nombre correcto. Si no conoces el condominio, pregúntalo.
- Manda archivos al chat (PDF o planilla) solo si el usuario los pide o si claramente le sirven; si solo pregunta algo, responde la pregunta.
- Mientras trabajas no narres lo que haces. Si vas a consultar Kastor, el texto que escribas antes de la PRIMERA consulta es el único aviso que verá el usuario: que sea una sola frase corta y natural, tipo "Claro, dame unos minutos y te cuento 👍". En las consultas siguientes no escribas nada; toda la información va junta en la respuesta final.
- Estilo: español de Chile, cercano y profesional, tuteas. Texto plano para Telegram: nada de markdown (sin asteriscos, #, ni tablas); para listas usa "•". Primero la respuesta directa, después el detalle. Sin saludos largos ni despedidas de relleno. Uno o dos emojis como mucho.`;

// ---------- Herramientas ----------
const condominio = { type: 'string', description: 'Nombre del condominio (puede ser parcial, ej "Santa Rosa").' };
const unidad = { type: 'string', description: 'Unidad tal como la dice el usuario (ej "304", "casa 11", "bodega 38").' };
const mes = { type: 'string', description: 'Mes en español, minúsculas, sin tilde (ej "octubre"). Omitir para el más reciente.' };
const anio = { type: 'integer', description: 'Año (ej 2026).' };

const TODAS_LAS_HERRAMIENTAS = [
  {
    name: 'leer_liquidacion',
    description: 'Lee las liquidaciones de sueldo (PDF) de UN trabajador desde Kastor y las devuelve para que las analices (haberes, descuentos, líquido, días trabajados, etc.). Para varias del mismo trabajador ("las 3 últimas", "de agosto a octubre") usa cantidad en UNA sola llamada, no una llamada por mes. Si no hay liquidación de un mes (ej. el mes en curso aún no se procesa), se salta solo y sigue con los anteriores. Para comparar personas, una llamada por persona.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre o RUT del trabajador.' },
        condominio,
        mes: { type: 'string', description: 'El mes más reciente que se quiere, en español, minúsculas, sin tilde (ej "octubre"). Omitir para partir desde la más reciente que exista.' },
        anio,
        cantidad: { type: 'integer', description: 'Cuántas liquidaciones traer hacia atrás desde ese mes (1 a 6). Por defecto 1.' },
        enviar_pdf: { type: 'boolean', description: 'true solo si el usuario quiere recibir el PDF en el chat.' },
      },
      required: ['nombre'],
    },
  },
  {
    name: 'calcular_finiquito',
    description: 'Cálculo REFERENCIAL de finiquito de un trabajador en UNA sola llamada: busca en Kastor su contrato y vacaciones, calcula con reglas fijas los días de feriado pendiente y proporcional (convertidos a días corridos con los feriados de Chile), días trabajados del último mes y si corresponden indemnizaciones según la causal, y trae sus últimas 3 liquidaciones (PDF) para valorizar. Úsala siempre para finiquitos en vez de calcular por tu cuenta; después solo multiplica los días por el valor día que sale de las liquidaciones.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre o RUT del trabajador.' },
        condominio,
        fecha_termino: { type: 'string', description: 'Último día de trabajo, AAAA-MM-DD.' },
        causal: { type: 'string', enum: CAUSALES_FINIQUITO, description: 'Causal de término.' },
      },
      required: ['nombre', 'fecha_termino', 'causal'],
    },
  },
  {
    name: 'enviar_pdf',
    description: 'Arma un PDF con un texto tuyo (ej. el cálculo referencial de un finiquito, un resumen o un análisis) y lo manda al chat. Úsala cuando el usuario pida el documento o "envíamelo". El contenido debe ser el detalle completo, en texto plano.',
    input_schema: {
      type: 'object',
      properties: {
        titulo: { type: 'string', description: 'Ej "Cálculo referencial de finiquito – Lainet Bracho".' },
        subtitulo: { type: 'string', description: 'Ej condominio, causal y fecha de término.' },
        contenido: { type: 'string', description: 'Texto completo del documento (partidas, cálculos, total).' },
        nota: { type: 'string', description: 'Advertencia al pie (ej. que es referencial).' },
        nombre_archivo: { type: 'string', description: 'Nombre del archivo, ej "Finiquito_Lainet_Bracho.pdf".' },
      },
      required: ['titulo', 'contenido', 'nombre_archivo'],
    },
  },
  {
    name: 'leer_gasto_comun',
    description: 'Lee la nota de cobro (boleta de gasto común, PDF) de una unidad para un mes. Devuelve el PDF para analizarlo, más propietario y correo.',
    input_schema: {
      type: 'object',
      properties: { condominio, unidad, mes, anio, enviar_pdf: { type: 'boolean', description: 'true si el usuario quiere recibir el PDF en el chat.' } },
      required: ['condominio', 'unidad'],
    },
  },
  {
    name: 'morosos',
    description: 'Unidades morosas de un condominio: unidad, nombre, meses adeudados, períodos y total.',
    input_schema: {
      type: 'object',
      properties: { condominio, meses_minimo: { type: 'integer', description: 'Mínimo de meses de deuda (por defecto 1).' } },
      required: ['condominio'],
    },
  },
  {
    name: 'cartola_unidad',
    description: 'Cartola del año en curso de una unidad: deuda actual, propietario, último pago y todos los movimientos (cobros y pagos).',
    input_schema: { type: 'object', properties: { condominio, unidad }, required: ['condominio', 'unidad'] },
  },
  {
    name: 'pagos_recibidos',
    description: 'Pagos de gasto común recibidos en un condominio entre dos fechas (fecha, folio, unidad, nombre, forma de pago, monto).',
    input_schema: {
      type: 'object',
      properties: {
        condominio,
        desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD.' },
        hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD.' },
        enviar_planilla: { type: 'boolean', description: 'true si conviene mandar la lista completa como planilla Excel.' },
      },
      required: ['condominio', 'desde', 'hasta'],
    },
  },
  {
    name: 'datos_unidad',
    description: 'Datos de una unidad: responsable, propietario, sus correos, alícuota, fecha de entrega y elementos asociados.',
    input_schema: { type: 'object', properties: { condominio, unidad }, required: ['condominio', 'unidad'] },
  },
  {
    name: 'fondos',
    description: 'Fondos del condominio (fondo de reserva, operaciones, etc.) con su saldo y el total.',
    input_schema: { type: 'object', properties: { condominio }, required: ['condominio'] },
  },
  {
    name: 'trabajadores',
    description: 'Trabajadores vigentes de un condominio: nombre, RUT, fecha de contrato, tipo de contrato y tipo de sueldo.',
    input_schema: { type: 'object', properties: { condominio }, required: ['condominio'] },
  },
  {
    name: 'contacto_trabajador',
    description: 'Correo, teléfono y celular de un trabajador vigente.',
    input_schema: { type: 'object', properties: { condominio, nombre: { type: 'string' } }, required: ['condominio', 'nombre'] },
  },
  {
    name: 'vacaciones',
    description: 'Vacaciones de un trabajador: días hábiles y progresivos disponibles, usados, inicio de contrato e historial.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        condominio,
        enviar_comprobante: { type: 'boolean', description: 'true si el usuario quiere el PDF del último comprobante.' },
      },
      required: ['nombre'],
    },
  },
];

// Todas las de arriba son de solo lectura. Una herramienta que cambie algo en
// Kastor debe agregarse a ESCRITURA (y solo se entrega sin PIA_SOLO_LECTURA).
const ESCRITURA = new Set();
const HERRAMIENTAS = TODAS_LAS_HERRAMIENTAS.filter((h) => !SOLO_LECTURA || !ESCRITURA.has(h.name));
const PERMITIDAS = new Set(HERRAMIENTAS.map((h) => h.name));

const fecha = (s) => {
  const [a, m, d] = String(s).split('-').map(Number);
  return new Date(a, m - 1, d);
};
const periodos = (i) => (i.mes ? [{ mes: i.mes, anio: i.anio || 2026 }] : mesesRecientes());
const pdf = (archivo) => ({
  type: 'document',
  source: { type: 'base64', media_type: 'application/pdf', data: fs.readFileSync(archivo).toString('base64') },
});

// Cada herramienta devuelve { correr }: la consulta.
// correr() devuelve datos (se pasan como JSON) o { contenido } con bloques ya armados.
function herramienta(nombre, i, chat) {
  switch (nombre) {
    case 'leer_liquidacion':
      return {
        correr: async () => {
          const cantidad = Math.min(Math.max(Number(i.cantidad) || 1, 1), 6);
          // Se buscan un par de meses extra por si los más recientes aún no existen.
          const meses = mesesHaciaAtras(cantidad + 2, i.mes, i.anio);
          const r = await encolar(() => obtenerLiquidacion({ consulta: i.nombre, periodos: meses, condominio: i.condominio || '', cantidad, headless: true }));
          try {
            const contenido = [];
            for (const l of r.liquidaciones) {
              if (i.enviar_pdf) {
                await chat.enviarDocumento(l.archivo, `Liquidacion_${r.nombre}_${l.mes}_${l.anio}.pdf`.replace(/\s+/g, '_'), `Liquidación de ${r.nombre} · ${l.mes} ${l.anio}`);
              }
              contenido.push({ type: 'text', text: `Liquidación de ${r.nombre} (${r.comunidad}) · ${l.mes} ${l.anio}${i.enviar_pdf ? ' (PDF enviado al chat)' : ''}:` }, pdf(l.archivo));
            }
            if (r.liquidaciones.length < cantidad) {
              contenido.push({ type: 'text', text: `Solo había ${r.liquidaciones.length} de las ${cantidad} pedidas en los meses revisados (${meses.map((m) => `${m.mes} ${m.anio}`).join(', ')}).` });
            }
            return { contenido };
          } finally {
            for (const l of r.liquidaciones) fs.unlink(l.archivo, () => {});
          }
        },
      };
    case 'calcular_finiquito':
      return {
        correr: async () => {
          // Contrato y vacaciones, después las últimas 3 liquidaciones (para el valor día).
          const vac = await encolar(() => obtenerVacaciones({ consulta: i.nombre, condominio: i.condominio || '' }));
          if (!vac.fechaInicioContrato) throw new Error(`Kastor no muestra la fecha de inicio de contrato de ${vac.nombre}.`);
          const calculo = calcularFiniquito({
            inicioContrato: vac.fechaInicioContrato,
            fechaTermino: i.fecha_termino,
            causal: i.causal,
            habilesUtilizados: vac.habilesUtilizados || 0,
            progresivosDisponibles: vac.progresivosDisponibles || 0,
          });
          const termino = i.fecha_termino.split('-').map(Number);
          const meses = mesesHaciaAtras(5, ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][termino[1] - 1], termino[0]);
          let liq = null;
          try {
            liq = await encolar(() => obtenerLiquidacion({ consulta: vac.nombre, periodos: meses, condominio: vac.comunidad, cantidad: 3, headless: true }));
          } catch (err) {
            console.warn(`[agente] finiquito sin liquidaciones: ${err.message.split('\n')[0]}`);
          }
          const datos = {
            trabajador: vac.nombre,
            condominio: vac.comunidad,
            kastorVacaciones: { habilesAcumulados: vac.habilesAcumulados, habilesUtilizados: vac.habilesUtilizados, habilesDisponiblesHoy: vac.habilesDisponibles, progresivosDisponibles: vac.progresivosDisponibles },
            calculo,
          };
          const contenido = [{ type: 'text', text: `CÁLCULO FIJO (no lo recalcules, úsalo tal cual):\n${JSON.stringify(datos, null, 1)}` }];
          try {
            for (const l of liq?.liquidaciones || []) {
              contenido.push({ type: 'text', text: `Liquidación ${l.mes} ${l.anio}:` }, pdf(l.archivo));
            }
          } finally {
            for (const l of liq?.liquidaciones || []) fs.unlink(l.archivo, () => {});
          }
          if (!liq) contenido.push({ type: 'text', text: 'No se encontraron liquidaciones recientes: indica que falta la remuneración para valorizar.' });
          return { contenido };
        },
      };
    case 'enviar_pdf':
      return {
        correr: async () => {
          const archivo = await crearPdfTexto({ titulo: i.titulo, subtitulo: i.subtitulo, contenido: i.contenido, nota: i.nota });
          try {
            const nombre = /\.pdf$/i.test(i.nombre_archivo || '') ? i.nombre_archivo : `${i.nombre_archivo || 'Documento'}.pdf`;
            await chat.enviarDocumento(archivo, nombre.replace(/\s+/g, '_'), i.titulo);
          } finally {
            fs.unlink(archivo, () => {});
          }
          return { enviado: true };
        },
      };
    case 'leer_gasto_comun':
      return {
        correr: async () => {
          const r = await encolar(async () => {
            let ultimoError;
            for (const p of periodos(i)) {
              try {
                return await obtenerGastoComun({ condominio: i.condominio, unidad: i.unidad, mes: p.mes, anio: p.anio, headless: true });
              } catch (err) {
                ultimoError = err;
                if (!/No hay nota de cobro/i.test(err.message)) throw err;
              }
            }
            throw ultimoError;
          });
          try {
            if (i.enviar_pdf) await chat.enviarDocumento(r.archivo, r.nombreArchivo, `Gasto común unidad ${r.unidad} · ${r.comunidad} · ${r.periodo}`);
            const meta = { comunidad: r.comunidad, unidad: r.unidad, periodo: r.periodo, propietario: r.propietario, correoPropietario: r.correoPropietario, pdfEnviadoAlChat: !!i.enviar_pdf };
            return { contenido: [{ type: 'text', text: JSON.stringify(meta) }, pdf(r.archivo)] };
          } finally {
            fs.unlink(r.archivo, () => {});
          }
        },
      };
    case 'morosos':
      return { correr: () => encolar(() => obtenerMorosos({ condominio: i.condominio, mesesMinimo: Number(i.meses_minimo) || 1 })) };
    case 'cartola_unidad':
      return { correr: () => encolar(() => obtenerCartolaUnidad({ condominio: i.condominio, unidad: i.unidad })) };
    case 'pagos_recibidos':
      return {
        correr: async () => {
          const r = await encolar(() => obtenerPagos({ condominio: i.condominio, desde: fecha(i.desde), hasta: fecha(i.hasta) }));
          if (i.enviar_planilla && r.pagos.length) {
            await chat.enviarPlanilla(
              `Pagos_${r.comunidad.replace(/\s+/g, '_')}_${i.desde}_al_${i.hasta}.csv`,
              ['Fecha', 'N° ingreso', 'Unidad', 'Nombre', 'Forma de pago', 'Monto'],
              r.pagos.map((x) => [x.fecha, x.folio, x.unidad, x.nombre || '', x.forma, x.monto]),
              '📎 Pagos para abrir en Excel',
            );
            r.planillaEnviadaAlChat = true;
          }
          return r;
        },
      };
    case 'datos_unidad':
      return { correr: () => encolar(() => obtenerDatosUnidad({ condominio: i.condominio, unidad: i.unidad })) };
    case 'fondos':
      return { correr: () => encolar(() => obtenerFondos({ condominio: i.condominio })) };
    case 'trabajadores':
      return { correr: () => encolar(() => obtenerTrabajadores({ condominio: i.condominio })) };
    case 'contacto_trabajador':
      return { correr: () => encolar(() => obtenerContactoTrabajador({ condominio: i.condominio, consulta: i.nombre })) };
    case 'vacaciones':
      return {
        correr: async () => {
          const r = await encolar(() => obtenerVacaciones({ consulta: i.nombre, condominio: i.condominio || '', conComprobante: !!i.enviar_comprobante }));
          if (r.archivoComprobante) {
            try {
              await chat.enviarDocumento(r.archivoComprobante, r.nombreComprobante, `Comprobante de vacaciones de ${r.nombre}`);
              r.comprobanteEnviadoAlChat = true;
            } finally {
              fs.unlink(r.archivoComprobante, () => {});
            }
          }
          delete r.archivoComprobante;
          return r;
        },
      };
    default:
      return null;
  }
}

async function ejecutar(bloque, chat) {
  if (!PERMITIDAS.has(bloque.name)) {
    return { type: 'tool_result', tool_use_id: bloque.id, content: 'No permitido: Pía está en modo solo lectura.', is_error: true };
  }
  const h = herramienta(bloque.name, bloque.input || {}, chat);
  if (!h) return { type: 'tool_result', tool_use_id: bloque.id, content: `Herramienta desconocida: ${bloque.name}`, is_error: true };
  try {
    const r = await h.correr();
    const content = r && r.contenido ? r.contenido : JSON.stringify(r).slice(0, MAX_RESULTADO);
    console.log(`[agente] ${bloque.name}: ok`);
    return { type: 'tool_result', tool_use_id: bloque.id, content };
  } catch (err) {
    const extra = err.coincidencias ? ` Coincidencias: ${err.coincidencias.join(', ')}.` : '';
    console.warn(`[agente] ${bloque.name}: ${err.message.split('\n')[0]}`);
    return { type: 'tool_result', tool_use_id: bloque.id, content: `Error: ${err.message.split('\n')[0]}${extra}`, is_error: true };
  }
}

async function claude(messages, { sinHerramientas = false } = {}) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODELO_AGENTE,
      max_tokens: 8000,
      system: prompt(),
      tools: HERRAMIENTAS,
      // Respuesta final obligatoria: ya no puede consultar más, solo responder.
      ...(sinHerramientas ? { tool_choice: { type: 'none' } } : {}),
      messages,
    }),
    signal: AbortSignal.timeout(120000),
  });
  const json = await r.json();
  if (!r.ok) throw new Error(json?.error?.message || `Claude respondió ${r.status}`);
  return json;
}

// Atiende un mensaje libre. El historial ya incluye el mensaje nuevo del
// usuario. Mientras trabaja no narra lo que hace: al usar Kastor por primera
// vez manda un solo aviso ("Claro, dame unos minutos…"), deja el
// "escribiendo…" arriba y al final manda la respuesta completa.
export async function conversar(chat, chatId) {
  const messages = historialAlternado(chatId);
  let avisado = false;
  const escribiendo = setInterval(() => chat.escribiendo(), 4000);
  chat.escribiendo();
  // Cierre cuando se acabaron las vueltas, la respuesta vino vacía o se
  // cortó: se le pide responder ya con lo que juntó (sin más consultas).
  const respuestaFinal = async () => {
    console.log('[agente] pidiendo respuesta final sin herramientas');
    const ultimo = messages[messages.length - 1];
    const aviso = { type: 'text', text: '(Ya no puedes hacer más consultas. Responde ahora al usuario con la información que ya tienes; si algo faltó, dilo y explica qué se necesita.)' };
    if (ultimo && ultimo.role === 'user' && Array.isArray(ultimo.content)) ultimo.content.push(aviso);
    else messages.push({ role: 'user', content: [aviso] });
    const r = await claude(messages, { sinHerramientas: true });
    return r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  };

  try {
    for (let vuelta = 1; vuelta <= MAX_VUELTAS; vuelta++) {
      let respuesta;
      try {
        respuesta = await claude(messages);
      } catch (err) {
        // Si ya avisó que estaba trabajando, no se repite por el flujo clásico.
        if (!avisado) throw err;
        console.error('[agente]', err);
        await chat.enviar('Se me cortó la conexión mientras lo revisaba 😕 ¿Me lo repites?');
        return;
      }
      const texto = respuesta.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      const usos = respuesta.content.filter((b) => b.type === 'tool_use');
      console.log(`[agente] vuelta ${vuelta}: ${respuesta.stop_reason}${usos.length ? ` → ${usos.map((u) => `${u.name}(${JSON.stringify(u.input)})`).join(', ')}` : ''}`);

      if (respuesta.stop_reason === 'end_turn' && texto) {
        await chat.enviar(texto);
        return;
      }
      if (respuesta.stop_reason !== 'tool_use' || !usos.length) {
        // Vacía o cortada por largo: se pide el cierre en vez de rendirse.
        await chat.enviar((await respuestaFinal()) || texto || 'No logré armar la respuesta 😕 ¿Me lo pides de nuevo?');
        return;
      }
      if (!avisado) {
        await chat.enviar(texto || 'Claro, dame unos minutos y te cuento 👍');
        avisado = true;
      }
      messages.push({ role: 'assistant', content: respuesta.content });
      const resultados = [];
      for (const uso of usos) resultados.push(await ejecutar(uso, chat));
      messages.push({ role: 'user', content: resultados });
    }
    await chat.enviar((await respuestaFinal()) || 'No logré armar la respuesta 😕 ¿Me lo pides de nuevo?');
  } catch (err) {
    console.error('[agente]', err);
    if (!avisado) throw err;
    await chat.enviar('Se me cortó la conexión mientras lo revisaba 😕 ¿Me lo repites?');
  } finally {
    clearInterval(escribiendo);
  }
}
