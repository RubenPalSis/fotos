# Fotos Transfer v5

**[Abrir la aplicación](https://rubenpalsis.github.io/fotos/)**

Herramienta web para intercambiar fotos y vídeos entre dispositivos mediante un código de sala, sin modificar los archivos originales. Incluye compresión configurable, cifrado en cliente, transferencia concurrente, recuperación de subidas y descarga conjunta en ZIP.

**Tecnologías:** JavaScript, Canvas, Web Crypto, IndexedDB y Cloudflare R2 mediante un relay independiente.

Relay: https://fotos-transfer-relay.lonebarn7.chatgpt.site/

## Uso
Abre la web en dos dispositivos y conecta mediante el código de 16 caracteres. Elige la calidad antes de seleccionar archivos:
- **Rápida** (por defecto): Canvas JPEG, lado máximo 1600 px, calidad inicial 75 %, objetivo ≤450 KiB. Reduce calidad/resolución si es necesario.
- **Alta calidad**: hasta 2560 px, JPEG inicial 88 %, objetivo 1800 KiB. No amplía imágenes.
- **Original**: no decodifica ni recodifica. Se conserva el contenido byte a byte.

Los modos comprimidos pueden eliminar EXIF, transparencia y metadatos de cámara; utiliza Original para conservarlos, o para RAW/HEIC que el navegador no pueda decodificar. Canvas y algoritmo de calidad adaptados de AppBoda (solo referencia, no se usa su infraestructura). Si un navegador no soporta la compresión, se envía el original.

Los vídeos se intentan recodificar únicamente cuando el dispositivo admite Canvas captureStream/MediaRecorder y el ahorro estimado con la velocidad medida supera el tiempo de codificación. Mantiene audio cuando se puede capturar; si no, conserva el original. MP4 si el navegador puede grabarlo, si no WebM cuando es compatible. No se intenta una conversión grande que saturaría la memoria, ni si la pestaña queda en segundo plano. Los originales nunca se modifican.

Antes de pulsar «Descargar todos», espera a que el envío termine y comprueba que coincida el número de archivos en ambos dispositivos. El ZIP incluye los archivos recibidos que estaban visibles al iniciar la descarga; los que lleguen después requieren otra descarga. Verifica el archivo descargado antes de borrar copias originales.

## Protocolo y estabilidad
AES-GCM en cliente con IV independiente por fragmento y clave derivada del código, HTTPS. Relay R2 guarda sólo bytes cifrados y los metadatos mínimos de enrutamiento. El código de sala es la credencial: compártelo únicamente con la persona adecuada. No se imprimen códigos ni nombres personales en tests.
- Hasta ocho fotos pequeñas por petición y lotes de transporte de hasta 8 MiB; esto **no** limita el tamaño de una transferencia.
- Archivos grandes en fragmentos de 4 MiB, hasta tres por archivo y cuatro operaciones simultáneas globales; dos trabajos y un decodificador de imagen.
- Reintentos con espera exponencial; estado de fragmentos consultable, finalización idempotente y validación de todos los fragmentos. IndexedDB conserva copias temporales de archivos pequeños y medianos. En archivos grandes (>64 MiB) guarda un manifiesto de recuperación y las huellas SHA-256 por fragmento en vez de copiar el vídeo entero. Tras recargar, selecciona el mismo original: los fragmentos confirmados se verifican y no se reenvían si coinciden. Pausar detiene nuevas peticiones; Detener cancela la subida en curso y libera la creación de otra sala sin eliminar archivos del servidor. Se reintentan fallos transitorios y se solicita mantener la pantalla activa si el navegador lo permite. Si no hay almacenamiento local disponible, mantén la página abierta y conserva los originales. Las salas caducan tras aprox. dos horas sin actividad. La URL se actualiza al cambiar de sala, el código compartido se conserva al recargar y los enlaces completos se admiten en el campo Conectar.
- Descarga por fragmentos, ZIP64 con CRC32 y escritura directa a archivo/OPFS cuando se dispone de ella. Si el navegador no permite escritura en disco, usa Blob y puede requerir memoria proporcional al tamaño. No se eliminan archivos del relay automáticamente al iniciar una descarga: siguen disponibles durante la vigencia de la sala; conserva los originales hasta verificarlos. No hay límites artificiales de tamaño de archivo, cantidad ni total; existen límites y cuotas del navegador y alojamiento. Mantén el navegador abierto y despierto durante transferencias grandes.

## Desarrollo y pruebas
Frontend estático (GitHub Pages, rama main); `relay/worker.js` es el código fuente del Worker desplegado mediante Sites, manteniendo el binding R2 BUCKET y el proyecto existentes. No depende de AppBoda ni modifica su base de datos. Desplegar el relay antes del frontend al cambiar el protocolo; v5 conserva las rutas PUT de v3/v4. Las nuevas subidas de fragmentos, creación y presencia usan POST sin cabeceras personalizadas para evitar preflight CORS por fragmento. Los cambios de backend deben replicarse en el repositorio de origen del Site, construir y validar el artefacto con su manifest original.

```sh
npm ci
npm test                       # Worker HTTP, reintentos, ZIP64
python tests/make-fixtures.py  # genera exclusivamente contenido sintético en /tmp/fotos-fixtures
npx playwright install chromium
npm run test:browser           # 32 fotografías, móvil y escritorio, ZIP, vídeo y recuperación
npm run test:recovery          # salas, pérdida de respuesta, pausa, detener y vídeo de 89 MB
node tests/video.mjs           # prueba de compresión y audio reales; requiere ffmpeg/ffprobe
node tests/miniflare.mjs       # R2/Worker en emulador Cloudflare
```
Las pruebas del navegador aceptan CHROMIUM (ruta del binario) y FOTOS_FIXTURES. Se requiere Python 3 con Pillow y ffmpeg para generar fixtures y verificar los archivos. Tests de laboratorio con retraso HTTP de 80 ms, no una garantía de velocidad en redes reales. El ensayo comparativo `OLD_WORKER=file:///ruta/v3.mjs node tests/benchmark.mjs` mide las mismas 32 cargas pequeñas con ambos protocolos.
