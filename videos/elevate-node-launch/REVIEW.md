# REVIEW — Elevate Node Launch Film (`elevate-node-launch-v1.mp4`)

## 1. Decisiones creativas tomadas
- **Storyline elegida:** **Opción A — *"De la transferencia al 'Listo'"*** (recomendada por mostrar el flujo real de punta a punta entre cliente B2C y estudio B2B).
  - *Descartadas / diferidas para después:* **Opción B** (*"11:14 PM"* split-screen, registrada como `PEND-004` en versión vertical `9:16`) y **Opción C** (*"0%"* tipografía cinética editorial).
- **Dos mundos reales de la marca:** Contraste entre **Frosted Pearl** (`#F4F6FA`, `#0A1628`) para B2C y **Obsidian Gold** (`#0B0C10`, `#D8B25A`) para B2B, con transiciones causadas por el clic del cursor (whip horizontal, expansión circular desde el botón *"Enviar comprobante →"* y retorno limpio en cortina perla para el End Card).
- **Seguridad y privacidad de datos reales:** Se usaron capturas reales de `elevate-b2c` (hero y equipo **Dary Lashes**) y `elevate-b2b` (Agenda Mes/Semana y Finanzas **Atelier Norte** con el banner de demo recortado). La tarjeta de transferencia SPEI es una réplica limpia con **CLABE ilustrativa** (`0121 8001 5000 4829 13`, concepto `"Sofía Morales"`) para **no exponer datos bancarios reales** en un video público.
- **Voz en off dinámica (español MX):** Generada localmente con `edge-tts` (`es-MX-DaliaNeural`, velocidad `+7%`) y normalizada con `ffmpeg loudnorm` (`-14 LUFS`, pico `-1.5 dBTP`, `48 kHz` estéreo).

## 2. Qué se midió y qué se verificó visualmente
- **Medido con `hyperframes check --json` (reporte `d1813b70-01c4-4479-92ae-9b7422f07bdd`):** `lint` 0/0, `runtime` 0/0, `layout` 0/0, `motion` 0/0, `contrast` 0/0, `audio` 0/0, `craft` 0 errores / 1 aviso (`dead_stretch` 28.31–31.81 s en S4, marcado como pausa deliberada de lectura con `data-hold="true"`).
- **Revisado visualmente (`snapshot --review` + re-snapshot de cambios):** Corregido el emblema duplicado en `s6-endcard`, corregido el salto de línea en la CLABE de `s3-b2c-spei` y elevadas todas las etiquetas menores a `>= 28 px` para lectura en pantalla de teléfono.
- **Lo que NO se escuchó con oído humano:** El audio (voz en off) fue **medido técnicamente** (presencia de stream, duración y sonoridad LUFS), pero no escuchado; conviene hacer una reproducción rápida en tu dispositivo antes de publicarlo.

## 3. Advertencia de entorno y mejora futura sugerida
- **Música de fondo:** No había sesión activa en HeyGen (`auth status` sin login) ni MusicGen local instalado, por lo que esta versión `v1` lleva **voz en off limpia normalizada sin cama musical**. Si deseas sumar música minimalista (`116 bpm`) y efectos sutiles de clic/pop, basta iniciar sesión gratis en HeyGen (`hyperframes auth login`) o enviarme tu pista MP3 favorita para mezclarla en segundos.
- **Toma más débil (oportunidad para v2):** Cuando Dary Lashes tenga fotos reales cargadas en sus 13 servicios, vale la pena reemplazar la portada de `s1-hook` para mostrar la cuadrícula fotográfica llena a todo color.
