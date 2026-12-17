import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

// PDF simple a partir de texto (ej. el cálculo referencial de un finiquito),
// usando el mismo Chromium de Playwright. No toca Kastor.
const escapar = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function crearPdfTexto({ titulo, subtitulo, contenido, nota }) {
  const fecha = new Date().toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' });
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
    body { font-family: Helvetica, Arial, sans-serif; color: #1f2937; font-size: 11pt; line-height: 1.45; margin: 0; }
    h1 { font-size: 17pt; margin: 0 0 4px; }
    .sub { color: #6b7280; margin-bottom: 18px; }
    .cuerpo { white-space: pre-wrap; }
    .nota { margin-top: 22px; padding: 10px 12px; border: 1px solid #f59e0b; background: #fffbeb; font-size: 9.5pt; }
    .pie { margin-top: 18px; color: #9ca3af; font-size: 8.5pt; }
  </style></head><body>
    <h1>${escapar(titulo)}</h1>
    <div class="sub">${escapar(subtitulo || '')}</div>
    <div class="cuerpo">${escapar(contenido)}</div>
    ${nota ? `<div class="nota">${escapar(nota)}</div>` : ''}
    <div class="pie">Generado por Pía (GestionPro) el ${fecha}.</div>
  </body></html>`;

  const dir = process.env.DOWNLOAD_DIR || './downloads';
  fs.mkdirSync(dir, { recursive: true });
  const archivo = path.join(dir, `${Date.now()}_documento.pdf`);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: archivo, format: 'A4', margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' } });
  } finally {
    await browser.close();
  }
  return archivo;
}
