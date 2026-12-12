// Plan contratado por el cliente de este servidor (un despliegue por
// administradora). Se configura con variables de entorno en Render:
//   CLIENTE_PLAN=basico | premium        (por defecto: basico)
//   CLIENTE_MODULOS=gasto_comun,cobranza (módulos sueltos sobre el básico)
//   PIA_SOLO_LECTURA=true | false        (por defecto: true)
// La lectura viene en todos los planes; la escritura, por módulo.
// Mientras PIA_SOLO_LECTURA no sea "false", Pía solo puede consultar: no se le
// entrega ninguna herramienta ni proceso que cambie algo, aunque esté contratado.
export const MODULOS = {
  gasto_comun: 'Gasto común',
  remuneraciones: 'Remuneraciones',
  cobranza: 'Cobranza y pagos',
};

const PLAN = (process.env.CLIENTE_PLAN || 'basico').trim().toLowerCase();
const MODULOS_SUELTOS = (process.env.CLIENTE_MODULOS || '')
  .split(',')
  .map((m) => m.trim().toLowerCase())
  .filter((m) => m in MODULOS);

export const SOLO_LECTURA = (process.env.PIA_SOLO_LECTURA || 'true').trim().toLowerCase() !== 'false';

export function moduloContratado(modulo) {
  if (SOLO_LECTURA) return false;
  return PLAN === 'premium' || MODULOS_SUELTOS.includes(modulo);
}
