import { telegram } from './telegram.js';
import { CONDOMINIOS } from './comun.js';

// Mensajes de voz: se bajan de Telegram y se transcriben a texto con un
// servicio compatible con la API de OpenAI (/audio/transcriptions):
//   TRANSCRIPCION_API_KEY=...                       (sin ella no se escuchan audios)
//   TRANSCRIPCION_URL=https://api.groq.com/openai/v1   (Groq, plan gratis; o https://api.openai.com/v1)
//   TRANSCRIPCION_MODELO=whisper-large-v3-turbo       (en OpenAI: gpt-4o-mini-transcribe)
const API_URL = process.env.TELEGRAM_API_URL || 'https://api.telegram.org';
const URL_TRANSCRIPCION = (process.env.TRANSCRIPCION_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, '');
const MODELO = process.env.TRANSCRIPCION_MODELO || 'whisper-large-v3-turbo';

export const audioDisponible = () => !!process.env.TRANSCRIPCION_API_KEY;

// Palabras que el transcriptor debería reconocer (nombres de condominios y jerga).
const VOCABULARIO = `Administración de condominios en Chile. Kastor, gasto común, nota de cobro, morosos, liquidación de sueldo, fondo de reserva, conserje, unidad, depto, casa, bodega. ${CONDOMINIOS.join(', ')}.`;

export async function transcribir(fileId) {
  const archivo = await telegram('getFile', { file_id: fileId });
  if (!archivo.ok) throw new Error(`Telegram no entregó el audio (${archivo.description || 'sin detalle'}).`);
  const descarga = await fetch(`${API_URL}/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${archivo.result.file_path}`);
  if (!descarga.ok) throw new Error(`No pude bajar el audio de Telegram (HTTP ${descarga.status}).`);
  // Las notas de voz vienen como .oga (Ogg/Opus); los transcriptores solo aceptan .ogg.
  const nombre = (archivo.result.file_path.split('/').pop() || 'audio.ogg').replace(/\.oga$/i, '.ogg');

  const form = new FormData();
  form.append('file', new Blob([await descarga.arrayBuffer()]), /\.(ogg|mp3|m4a|wav|webm|mp4|mpeg|mpga|flac)$/i.test(nombre) ? nombre : `${nombre}.ogg`);
  form.append('model', MODELO);
  form.append('language', 'es');
  form.append('prompt', VOCABULARIO);
  const r = await fetch(`${URL_TRANSCRIPCION}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.TRANSCRIPCION_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json?.error?.message || `el servicio de transcripción respondió ${r.status}`);
  return (json.text || '').trim();
}
