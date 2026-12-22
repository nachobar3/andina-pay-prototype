# Prototipo — Andina Pay

**En vivo:** https://claude.ai/code/artifact/2e533ff8-fbf7-4d4f-89a0-838db7e65243

Entregable 1 del business case. Flujo del empleado de punta a punta (invitación → verificación de
identidad → saldo en dólares → emisión de tarjeta → primer pago → cotización FX → retiro a banco
local), vista de admin de la empresa, y el **ledger append-only** que todo lo demás lee.

## Archivos
| Archivo | Qué es |
|---|---|
| `config.js` | **Lo único que se edita en vivo**: pricing, política por país, switches de falla |
| `ledger.js` | Asientos append-only + los tres saldos derivados (available / hold / incoming) |
| `app.js` | Pantallas, flujo y los tres adapters mockeados (identidad, emisor, partner stablecoin). Company admin tiene tres páginas (Overview con el pool y las transferencias, Employees con reglas por persona, Cards & limits) — sin links muertos. El teléfono tiene Pay with card, Card con «Show details», Withdraw con validación en vivo y cotización que se renueva sola, y Profile con cuentas bancarias. Incluye además las pestañas **Architecture** (los 4 caminos de la plata + fronteras de datos) y **Go to market** (segmentos, flywheel, margen, 90 días; el dato de respaldo aparece en hover) |
| `index.html` | Shell + CSS propio del armazón |
| `tokens.css` | Generado desde el `tokens.json` del design system |
| `bundle.css`, `fonts/` | Copiados tal cual del design system (artifact `1PRmZtv2arBYCdVe9LC7Lm`) |

## Decisiones que el prototipo demuestra
- **El ledger es la verdad en el momento de autorizar.** Ningún camino consulta la cadena.
- **Holds separados de saldos.** El clearing puede diferir del hold: el botón "Settle +15% tip" lo muestra.
- **El pool de colateral sólo baja cuando la plata sale de verdad** (retiro o settlement), no al acreditarle
  al empleado — eso es un movimiento interno del partner. El invariante `lo que debemos ≤ pool` se chequea
  después de cada asiento.
- **La política por país vive en config**, incluida la regla laboral: Payroll queda deshabilitado donde el
  salario debe pagarse en moneda local.
- **Las fallas son las del pack de tickets**, en orden de volumen: foto ilegible 22%, cotización vencida 14%,
  datos bancarios mal 9%, tarjeta rechazada 7%.

## Correr local
`python3 -m http.server` en esta carpeta y abrir `index.html` (hace falta un server por las fuentes y los scripts).

Prototipo no productivo: partners mockeados, estado en memoria, sin backend ni login.
