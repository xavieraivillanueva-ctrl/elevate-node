# SPEC — Elevate Node Launch Film (Opción A: *"De la transferencia al 'Listo'"*)

```text
GOAL:    Que cualquier dueño de estudio o socio entienda en 46 segundos cómo una reserva
         fluye desde la app de su clienta hasta confirmarse con un toque "Listo" en su panel,
         con 0% comisión en SPEI y $0 en mensajes extra — y quiera pedir su demo.
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps (H.264 + AAC 48 kHz)
TIME:    46.4 s x 30 fps = 1392 frames (clock driven by Spanish MX voiceover es-MX-DaliaNeural)
         S1:  0.00 -  4.50 s (vo-s1:  4.20 s)
         S2:  4.50 - 11.90 s (vo-s2:  7.13 s)
         S3: 11.90 - 22.90 s (vo-s3: 10.66 s)
         S4: 22.90 - 32.20 s (vo-s4:  8.95 s)
         S5: 32.20 - 38.40 s (vo-s5:  5.83 s)
         S6: 38.40 - 46.40 s (vo-s6:  6.72 s, hold final >= 1.3 s)
LOOK:    Two real brand worlds (never a generic dark void):
         - Mundo Clienta (B2C): Frosted Pearl #F4F6FA, ink #0A1628, muted #4F6078,
           hairline rgba(10,22,40,0.10), grid 56px at 2.8% opacity, accent #C89624 (rationed).
         - Mundo Estudio (B2B): Obsidian Gold #0B0C10, surface #141720, ink #F4F6FA,
           muted #9AA3B8, hairline rgba(255,255,255,0.09), accent #D8B25A (rationed).
         Display face: Outfit (700/800, 68-108px, tracking -0.03em).
         Body/UI face: Inter (500/600/700, 28-38px, tracking -0.01em).
         Real product plates occupy 60-82% of viewport height, flat 2D (no 3D tilt).
         Shadows: contact shadow 0 28px 64px -20px rgba(10,22,40,0.22) (light) /
                  0 32px 72px -18px rgba(0,0,0,0.55) (dark).
OBJECTS: Real phone frames (clean bezel #0E1117, radius 48px, shadow) housing real captured
         B2C/B2B screenshots (Dary Lashes hero & team, Atelier Norte Agenda Mes/Semana &
         Finanzas con banner demo removido). Sanitized demo SPEI card replica (0 real CLABEs
         exposed: CLABE ilustrativa 0121 8001 5000 4829 13, concepto "Sofía Morales").
         Large vector cursor (64px) whose click triggers the next state on the same frame.
         Official Elevate Node logos (assets/elevate-node-logo.png, -logo-white.png, -emblem.png).
MOTION:  Enter: expo.out / power4.out (0.35-0.55 s).
         Move/Camera: power2.inOut (0.45-0.65 s).
         Exit: power3.in (0.20-0.30 s, ~45% shorter than enter).
         Landed titles are dead still until they exit.
SHOTS:
  S1 (0.00-4.50s)   Hook — Frosted Pearl. Frame 0 already full (real B2C hero phone right +
                    bold headline left "Cero mensajes para apartar cita"). Cursor glides in,
                    taps "AGENDAR" -> subtle press rebound. Hands off by whip left.
  S2 (4.50-11.90s)  Tension — Warm dark dusk #14161D. Clock "11:18 PM", 3 stacked incoming
                    bubbles ("¿Precio?", "Mandé captura sin nombre", "Cancelo perdón") pile up
                    fast on left while headline "Antes: caos y no-shows" lands sharp right.
                    Exits with crisp horizontal wipe into bright Frosted Pearl.
  S3 (11.90-22.90s) Reveal + B2C SPEI — Frosted Pearl. Real Elevate Node wordmark appears,
                    slides into the B2C booking flow: phone shows Dary Lashes hero -> slides
                    to sanitized SPEI card ($200 MXN, CLABE ilustrativa, concepto "Sofía Morales",
                    "$0 comisión"). Cursor clicks "Copiar" & "Enviar comprobante" -> button
                    expands/floods into Obsidian Gold world for S4.
  S4 (22.90-32.20s) Bridge to B2B + "Listo" — Obsidian Gold. Push notification banner drops
                    ("Nuevo anticipo SPEI · Sofía Morales · $200 MXN"), cursor clicks "Listo"
                    -> morphs into real B2B Agenda Semana plate (Atelier Norte, clean crop)
                    showing 11:00 and 13:30 fully legible.
  S5 (32.20-38.40s) Payoff — Obsidian Gold. Dual real B2B showcase: Agenda Mes (left) +
                    Finanzas 3 tabs (right). Headline + 3 real metrics ("0% en SPEI",
                    "$0 renta fija", "Alertas en vivo") land sequentially on the voice beat.
  S6 (38.40-46.40s) Claim + End Card — Clean flood back to Frosted Pearl. Large claim
                    "Tu marca. Tu agenda. Sin comisiones." holds -> transitions to official
                    Elevate Node emblem + wordmark centered (~28% frame width) + CTA pill
                    "elevate-b2c.vercel.app" held 3+ seconds.
BANNED:  - Generic dark void with small floating cards
         - Neon glows, floating particles, lens flares, purple/blue mesh gradients
         - 3D tilted mockups or fake invented dashboards
         - Titles drifting/breathing after landing
         - Real private CLABE/bank credentials on screen (only illustrative demo CLABE)
         - Corner docked logo during story scenes
QA:      Check frames at 0.0, 2.0, 6.5, 10.0, 14.5, 19.5, 25.0, 29.5, 35.0, 41.0, 44.5s
         via `hyperframes snapshot --review` + 360px phone readability sheet + ffprobe/audio.
```
