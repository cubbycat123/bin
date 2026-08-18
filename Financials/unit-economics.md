# Unit economics — sensor BOM

Researched overnight, 2026-08-18, as Task 4 of `BinSight_Overnight_Task_Brief.md`.
This file didn't exist before tonight — the brief described it as having
`$[ ]` placeholders to fill in, but no such file was present anywhere in the
repo, so this is written fresh rather than edited from an existing draft.

**Scope, stated plainly:** this prices the four component categories the
brief asked for — ultrasonic sensor, LoRa radio/MCU, battery, enclosure —
each against one real, currently-listed distributor part with a link and
today's date. It is **not** a complete production BOM: PCB fabrication,
assembly/labor, antenna, connectors, passives, and packaging aren't priced
here because the brief didn't ask for them and pricing them accurately needs
a finished schematic, which doesn't exist yet. Don't quote the totals below
as "the sensor costs $X to build" without that caveat attached.

All prices are 1-unit distributor pricing in USD, pulled directly from live
DigiKey product pages on 2026-08-18. Volume pricing (relevant once past the
pilot stage) is included wherever the distributor listed it.

---

## Ultrasonic distance sensor

**DFRobot A02YYUW (DigiKey SKU: SEN0311)** — $17.88 (qty 1), in stock.
IP67-rated waterproof probe, UART interface, 3–450cm range. Marketed
specifically for tank/bin fill-level sensing, which is the actual use case
here (not adapted from a general-purpose rangefinder).
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/dfrobot/SEN0311/11202577), checked 2026-08-18.

Alternative worth knowing about: TDK InvenSense CH101/CH201 — a much
lower-power ultrasonic time-of-flight sensor (reflow-solderable SoC, not a
wired probe module), which would matter more at production volume for
battery life, but has a shorter usable range (CH101: ~1.2m) than a
deep dumpster/roll-off container might need. Not priced here — no
single-unit distributor listing found with a direct price in this search;
worth getting a real quote from TDK/a distributor before committing to it
over the DFRobot module.
Source: [Mouser — CH101](https://www.mouser.com/en/new/tdk/tdk-ch101-distance-sensors), checked 2026-08-18.

## LoRa radio/MCU module

**RAK3172-8-SM-NI (DigiKey)** — STM32WLE5-based, integrates the MCU and the
LoRa radio in one SiP (no separate SX1276 + microcontroller to source and
lay out) — the realistic choice for a 2-person team building an actual
product rather than a discrete-component design needing its own RF
certification work.

| Qty | Unit price |
| --- | --- |
| 1 | $10.27 |
| 10 | $8.92 |
| 25 | $8.45 |
| 100 | $7.80 |
| 300 (tape & reel) | $7.34 |
| 900 (tape & reel) | $6.92 |

Source: [DigiKey product page](https://www.digikey.com/en/products/detail/rakwireless-technology-limited/RAK3172-8-SM-NI/17138049), checked 2026-08-18.

This is the line item where volume matters most for the pitch's economics —
at pilot scale (tens of units) it's ~$9; at hundreds of units it drops
below $7.

## Battery — Li-SOCl₂, 5+ year rated life

Two real options at different capacity/size/cost points; the brief specified
"5+ year rated life" without a target reporting load, so both are listed
rather than picking one arbitrarily:

**Tadiran TL-5903/T** (AA size, 3.6V, 2.4Ah) — $9.30 (qty 1), down to $5.19
at 1,035 units.
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/tadiran-batteries/TL-5903-T/512518), checked 2026-08-18.

**Tadiran TL-5930/S** (D size, 3.6V, 19Ah) — $25.11 (qty 1), down to $16.02
at 260 units.
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/tadiran-batteries/TL-5930-S/512523), checked 2026-08-18.

The AA cell is cheaper and smaller (fits the enclosure below more easily)
but has roughly 8x less capacity than the D cell. Whether AA clears "5+
years" depends on the actual power draw of a 30-minute LoRaWAN report cycle
plus the ultrasonic sensor's active-measurement current — that's a real
power-budget calculation against the specific sensor/radio pairing above,
not something to estimate without real current-draw numbers from a
prototype. Flagging as a decision that needs an actual measured power
budget, not a placeholder guess.

## Enclosure

**Hammond 1591XXCSFLBK** — $7.32 (qty 1). 121mm × 67mm × 42mm (4.78" ×
2.64" × 1.64"), polycarbonate, flanged with a gasketed cover.
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/hammond-manufacturing/1591XXCSFLBK/2357879), checked 2026-08-18.

**Correction to what a first search summary reported**: this is rated
**IP54** (dust-protected, splash-resistant), not IP65 — verified directly
against the DigiKey listing rather than trusting the first search result,
which got the rating wrong. IP54 is very likely adequate for the stated
target sites (indoor bins at malls, universities, venues, hospitals) but
would **not** be enough for an outdoor-mounted bin exposed to driving rain —
worth revisiting if any pilot site wants outdoor placement.

---

## Rough per-unit total (components only — not a full BOM)

| Component | Qty-1 price | ~Qty-100+ price |
| --- | --- | --- |
| Ultrasonic sensor (DFRobot A02YYUW) | $17.88 | not found at volume in this search |
| LoRa module (RAK3172-8-SM-NI) | $10.27 | $7.80 (qty 100) |
| Battery — AA option (Tadiran TL-5903/T) | $9.30 | $6.14 (qty 135) |
| Enclosure (Hammond 1591XXCSFLBK) | $7.32 | not found at volume in this search |
| **Total (AA battery)** | **$44.77** | — |
| Battery — D option (Tadiran TL-5930/S) | $25.11 | $17.07 (qty 100) |
| **Total (D battery)** | **$60.58** | — |

Against the $100/sensor one-time price point in the pitch materials, that's
roughly **$39–55 of gross margin per unit at single-piece component
pricing**, before PCB, assembly, antenna, connectors, and labor — all real
costs that will eat into that number and aren't priced here. The margin
should improve at pilot-to-production volume (the RAK3172 and battery
figures above show 15–33% price drops by a few hundred units), but this
table is not a substitute for a real quote once a schematic and assembly
plan exist. Treat "$39–55 gross margin" as the ceiling from parts cost
alone, not the actual unit margin.

## What this doesn't cover (be aware before quoting these numbers externally)

- PCB fabrication and assembly (JLCPCB/PCBWay-style small-batch pricing
  would be the next thing to source, once a schematic exists to price against)
- Antenna (LoRa + possibly BLE/WiFi for provisioning)
- Passives, connectors, mounting hardware
- Labor/assembly time
- Certification (FCC/IC for a Canadian company selling into Canadian
  facilities — likely needed before any commercial sale, not researched
  tonight, out of scope for a BOM pricing pass)
