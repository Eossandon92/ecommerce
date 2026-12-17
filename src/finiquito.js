// Cálculo REFERENCIAL de finiquito con reglas fijas (Código del Trabajo de
// Chile), para que Pía no dependa de que la IA haga bien las cuentas. Los
// montos en pesos los arma el agente con la remuneración de las liquidaciones;
// aquí se calculan días, conversiones y qué partidas corresponden.

// Feriados legales de Chile (fechas ya trasladadas según la ley). Revisar cada
// año: se agregan feriados nuevos o de elecciones por ley.
const FERIADOS = new Set([
  // 2026
  '2026-01-01', '2026-04-03', '2026-04-04', '2026-05-01', '2026-05-21', '2026-06-21',
  '2026-06-29', '2026-07-16', '2026-08-15', '2026-09-18', '2026-09-19', '2026-10-12',
  '2026-10-31', '2026-11-01', '2026-12-08', '2026-12-25',
  // 2027
  '2027-01-01', '2027-03-26', '2027-03-27', '2027-05-01', '2027-05-21', '2027-06-21',
  '2027-06-28', '2027-07-16', '2027-08-15', '2027-09-18', '2027-09-19', '2027-10-11',
  '2027-10-31', '2027-11-01', '2027-12-08', '2027-12-25',
]);

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dmy = (d) => iso(d).split('-').reverse().join('-');
const redondear = (n, dec = 2) => Math.round(n * 10 ** dec) / 10 ** dec;

// "04-12-2023" o "2023-12-04" → Date (local, sin hora).
export function leerFecha(texto) {
  const t = String(texto || '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  throw new Error(`Fecha inválida: "${texto}" (usa AAAA-MM-DD).`);
}

// Meses completos y días sobrantes entre dos fechas (aniversario mensual).
function mesesYDias(desde, hasta) {
  let meses = (hasta.getFullYear() - desde.getFullYear()) * 12 + (hasta.getMonth() - desde.getMonth());
  let ancla = new Date(desde.getFullYear(), desde.getMonth() + meses, desde.getDate());
  if (ancla > hasta) {
    meses -= 1;
    ancla = new Date(desde.getFullYear(), desde.getMonth() + meses, desde.getDate());
  }
  return { meses, dias: Math.round((hasta - ancla) / 86400000) };
}

// Feriado: 15 días hábiles por año = 1,25 por mes (y la fracción diaria
// 1,25/30), igual que acumula Kastor. Pendiente = lo de años completos no
// usado; proporcional = lo devengado desde el último aniversario.
export function feriadoAlTermino({ inicio, termino, habilesUtilizados = 0, progresivosDisponibles = 0 }) {
  const { meses, dias } = mesesYDias(inicio, termino);
  const devengadoTotal = meses * 1.25 + dias * (1.25 / 30);
  const aniosCompletos = Math.floor(meses / 12);
  const devengadoAniosCompletos = aniosCompletos * 15;
  const pendiente = Math.max(0, devengadoAniosCompletos - habilesUtilizados);
  // Si usó más que lo de años completos, el exceso se descuenta del proporcional.
  const proporcional = Math.max(0, devengadoTotal - devengadoAniosCompletos - Math.max(0, habilesUtilizados - devengadoAniosCompletos));
  return {
    mesesServicio: meses,
    diasSobrantes: dias,
    habilesDevengados: redondear(devengadoTotal),
    habilesUtilizados,
    habilesPendientes: redondear(pendiente),
    habilesProporcionales: redondear(proporcional),
    progresivosDisponibles,
    habilesTotales: redondear(pendiente + proporcional + progresivosDisponibles),
  };
}

// Días hábiles de feriado → días corridos a pagar: se cuentan desde el día
// siguiente al término, saltando sábados, domingos y feriados (que se suman
// como días corridos) que caen dentro del período. La fracción final se suma tal cual.
export function habilesACorridos(habiles, termino) {
  const enteros = Math.floor(habiles + 1e-9);
  const fraccion = redondear(habiles - enteros);
  const dia = new Date(termino);
  let contados = 0;
  let corridos = 0;
  const inhabiles = [];
  while (contados < enteros) {
    dia.setDate(dia.getDate() + 1);
    corridos += 1;
    const finDeSemana = dia.getDay() === 0 || dia.getDay() === 6;
    if (finDeSemana || FERIADOS.has(iso(dia))) {
      if (!finDeSemana) inhabiles.push(dmy(dia));
    } else {
      contados += 1;
    }
  }
  return {
    diasCorridos: redondear(corridos + fraccion),
    desde: dmy(new Date(termino.getFullYear(), termino.getMonth(), termino.getDate() + 1)),
    hastaAprox: dmy(dia),
    feriadosIncluidos: inhabiles,
  };
}

const CAUSALES = {
  renuncia: { nombre: 'Renuncia voluntaria (art. 159 N°2)', indemnizacion: false, aviso: false },
  mutuo_acuerdo: { nombre: 'Mutuo acuerdo (art. 159 N°1)', indemnizacion: false, aviso: false },
  vencimiento_plazo: { nombre: 'Vencimiento del plazo convenido (art. 159 N°4)', indemnizacion: false, aviso: false },
  conclusion_obra: { nombre: 'Conclusión del trabajo o servicio (art. 159 N°5)', indemnizacion: false, aviso: false },
  necesidades_empresa: { nombre: 'Necesidades de la empresa (art. 161)', indemnizacion: true, aviso: true },
  desahucio: { nombre: 'Desahucio del empleador (art. 161 inc. 2°)', indemnizacion: true, aviso: true },
  despido_disciplinario: { nombre: 'Causal del art. 160 (conducta del trabajador)', indemnizacion: false, aviso: false },
};

export const CAUSALES_FINIQUITO = Object.keys(CAUSALES);

// Todo lo que no depende del sueldo: partidas que corresponden y sus días.
export function calcularFiniquito({ inicioContrato, fechaTermino, causal, habilesUtilizados, progresivosDisponibles }) {
  const c = CAUSALES[causal];
  if (!c) throw new Error(`Causal desconocida "${causal}". Opciones: ${CAUSALES_FINIQUITO.join(', ')}.`);
  const inicio = leerFecha(inicioContrato);
  const termino = leerFecha(fechaTermino);
  if (termino < inicio) throw new Error('La fecha de término es anterior al inicio del contrato.');

  const feriado = feriadoAlTermino({ inicio, termino, habilesUtilizados, progresivosDisponibles });
  const conversion = habilesACorridos(feriado.habilesTotales, termino);
  const aniosExactos = feriado.mesesServicio / 12;
  // Años de servicio para indemnización: fracción superior a 6 meses suma un
  // año; tope 11 años (art. 163). Base con tope de 90 UF (art. 172).
  const aniosIndemnizacion = Math.min(11, Math.floor(aniosExactos) + (feriado.mesesServicio % 12 > 6 || (feriado.mesesServicio % 12 === 6 && feriado.diasSobrantes > 0) ? 1 : 0));

  return {
    causal: c.nombre,
    inicioContrato: dmy(inicio),
    fechaTermino: dmy(termino),
    antiguedad: `${Math.floor(feriado.mesesServicio / 12)} años, ${feriado.mesesServicio % 12} meses y ${feriado.diasSobrantes} días`,
    diasTrabajadosUltimoMes: termino.getDate(),
    feriado: { ...feriado, ...conversion },
    indemnizacionAniosServicio: c.indemnizacion
      ? { corresponde: true, anios: aniosIndemnizacion, regla: '1 mes de la última remuneración mensual por año (tope 11 años y 90 UF por mes)' }
      : { corresponde: false },
    indemnizacionAvisoPrevio: c.aviso
      ? { corresponde: 'solo si no se avisó con 30 días de anticipación', regla: '1 mes de la última remuneración mensual (tope 90 UF)' }
      : { corresponde: false },
    comoValorizar: [
      'Valor día = remuneración mensual fija (sueldo base + gratificación y haberes fijos; los variables, promedio de los últimos 3 meses) / 30.',
      `Días trabajados del último mes: ${termino.getDate()} días × valor día (si no están pagados en una liquidación de ese mes).`,
      `Feriado (pendiente + proporcional): ${redondear(feriado.habilesTotales)} días hábiles = ${redondear(conversion.diasCorridos)} días corridos × valor día.`,
      'Movilización y colación no son remuneración: no entran en el valor día del feriado ni en las indemnizaciones.',
      'Los montos son BRUTOS: los descuentos legales que correspondan (cotizaciones, impuesto) los determina quien procesa los sueldos.',
    ],
  };
}
