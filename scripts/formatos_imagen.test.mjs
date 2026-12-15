/**
 * Pruebas del reconocimiento de formatos de imagen del visor.
 *
 * Motivo: una foto tomada con el teléfono no se podía usar como plano. El
 * iPhone y buena parte de los Android guardan en HEIC, y el visor solo conocía
 * PNG, JPG y TIF: el selector de archivos no dejaba elegir la foto y, si se
 * colaba, la revisión de seguridad la marcaba en ROJO («el contenido no
 * corresponde a una imagen»), de modo que el usuario la cancelaba creyendo que
 * era peligrosa.
 *
 * Se extraen de index.html las funciones deterministas implicadas y se prueban
 * contra cabeceras de archivo reales. Sin red y sin navegador.
 *
 * Uso: node scripts/formatos_imagen.test.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(RAIZ, 'index.html'), 'utf8');

/* Extrae una declaración de función (o const) por nombre, contando llaves. */
function extrae(decl) {
  const i = html.indexOf(decl);
  if (i < 0) throw new Error('no se encontró en index.html: ' + decl);
  if (decl.startsWith('const')) {
    const fin = html.indexOf(';', i);
    return html.slice(i, fin + 1);
  }
  let j = html.indexOf('{', i), prof = 0;
  for (let k = j; k < html.length; k++) {
    if (html[k] === '{') prof++;
    else if (html[k] === '}') { prof--; if (prof === 0) return html.slice(i, k + 1); }
  }
  throw new Error('llaves sin cerrar en ' + decl);
}

const fuente = [
  extrae('function _formatoImagen(b)'),
  extrae('const _EXT_IMG='),
  extrae('function _peorNivel'),
  extrae('function _revisarImagen(buf,nombre)'),
  extrae("const PLAN_IMG_EXT="),
  extrae('function isPlanImage(name)'),
  extrae('function isPlanPdf(name)'),
  extrae('function esArchivoImagen(file)'),
  extrae('function esArchivoPdf(file)'),
  'export {_formatoImagen,_revisarImagen,isPlanImage,esArchivoImagen,esArchivoPdf};',
].join('\n');

const M = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(fuente));

let ok = 0, mal = 0;
function prueba(nombre, real, esperado) {
  const bien = JSON.stringify(real) === JSON.stringify(esperado);
  if (bien) { console.log(`  ✅ ${nombre}`); ok++; }
  else { console.log(`  ❌ ${nombre}: obtuvo ${JSON.stringify(real)}, se esperaba ${JSON.stringify(esperado)}`); mal++; }
}
const bytes = (...a) => new Uint8Array(a.concat(new Array(Math.max(0, 16 - a.length)).fill(0)));
const asc = (s) => Array.from(s, (c) => c.charCodeAt(0));
// Cabeceras reales. El contenedor ISO-BMFF lleva 4 bytes de tamaño, 'ftyp' y la marca.
const ftyp = (marca) => bytes(0, 0, 0, 0x20, ...asc('ftyp'), ...asc(marca));

console.log('Formato real por bytes de cabecera');
prueba('PNG', M._formatoImagen(bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)), 'png');
prueba('JPEG', M._formatoImagen(bytes(0xFF, 0xD8, 0xFF, 0xE0)), 'jpg');
prueba('TIFF little-endian', M._formatoImagen(bytes(0x49, 0x49, 0x2A, 0x00)), 'tif');
prueba('TIFF big-endian', M._formatoImagen(bytes(0x4D, 0x4D, 0x00, 0x2A)), 'tif');
prueba('WEBP', M._formatoImagen(bytes(...asc('RIFF'), 0x24, 0, 0, 0, ...asc('WEBP'))), 'webp');
prueba('BMP', M._formatoImagen(bytes(0x42, 0x4D)), 'bmp');
prueba('GIF', M._formatoImagen(bytes(...asc('GIF89a'))), 'gif');
prueba('HEIC de iPhone (marca heic)', M._formatoImagen(ftyp('heic')), 'heic');
prueba('HEIC variante heix', M._formatoImagen(ftyp('heix')), 'heic');
prueba('HEIF genérico (mif1)', M._formatoImagen(ftyp('mif1')), 'heic');
prueba('secuencia HEIF (msf1)', M._formatoImagen(ftyp('msf1')), 'heic');
prueba('AVIF no se confunde con HEIC', M._formatoImagen(ftyp('avif')), 'avif');
prueba('MP4 no es imagen', M._formatoImagen(ftyp('isom')), null);
prueba('PDF no es imagen', M._formatoImagen(bytes(...asc('%PDF-1.7'))), null);
prueba('ejecutable no es imagen', M._formatoImagen(bytes(0x4D, 0x5A, 0x90, 0x00)), null);
prueba('cabecera truncada', M._formatoImagen(new Uint8Array([0x89, 0x50])), null);

console.log('Revisión de seguridad: la foto del teléfono no debe salir en rojo');
const rev = (b, n) => M._revisarImagen(b.buffer ? b.buffer : b, n);
prueba('HEIC con su extensión → sin hallazgos', rev(ftyp('heic'), 'IMG_0421.HEIC').nivel, 'ok');
prueba('HEIC en minúscula → sin hallazgos', rev(ftyp('heic'), 'img_0421.heic').nivel, 'ok');
prueba('.heif también vale para HEIC', rev(ftyp('mif1'), 'foto.heif').nivel, 'ok');
prueba('JPG normal → sin hallazgos', rev(bytes(0xFF, 0xD8, 0xFF, 0xE0), 'plano.jpg').nivel, 'ok');
prueba('HEIC renombrado .jpg → aviso, NO peligro',
  rev(ftyp('heic'), 'plano.jpg').nivel, 'aviso');
prueba('un ejecutable sigue siendo peligro',
  rev(bytes(0x4D, 0x5A, 0x90, 0x00), 'plano.jpg').nivel, 'peligro');
prueba('un PDF disfrazado de imagen sigue siendo peligro',
  rev(bytes(...asc('%PDF-1.7')), 'plano.png').nivel, 'peligro');

console.log('Puerta de entrada: qué archivos se aceptan como plano');
const f = (name, type) => ({ name, type, size: 1024 });
prueba('foto .heic del iPhone', M.esArchivoImagen(f('IMG_0421.HEIC', 'image/heic')), true);
prueba('foto .jpg de Android', M.esArchivoImagen(f('20261009_101500.jpg', 'image/jpeg')), true);
prueba('.webp compartido', M.esArchivoImagen(f('foto.webp', 'image/webp')), true);
prueba('compartida SIN extensión, pero con tipo MIME',
  M.esArchivoImagen(f('image', 'image/jpeg')), true);
prueba('tipo desconocido pero extensión válida',
  M.esArchivoImagen(f('plano.png', '')), true);
prueba('un PDF no es imagen', M.esArchivoImagen(f('plano.pdf', 'application/pdf')), false);
prueba('un vídeo no es imagen', M.esArchivoImagen(f('clip.mp4', 'video/mp4')), false);
prueba('una hoja de cálculo no es imagen', M.esArchivoImagen(f('datos.xlsx', '')), false);
prueba('PDF por extensión', M.esArchivoPdf(f('plano.pdf', '')), true);
prueba('PDF por tipo MIME sin extensión', M.esArchivoPdf(f('documento', 'application/pdf')), true);
prueba('una imagen no es PDF', M.esArchivoPdf(f('plano.jpg', 'image/jpeg')), false);

console.log(`\nRESULTADO: ${ok} ok, ${mal} fallo(s)`);
process.exit(mal ? 1 : 0);
