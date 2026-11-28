# Unit economics — sensor bill of materials

Component pricing for the BL-100 sensor node, researched 2026-08-18.

**Scope:** this prices the four main component categories — ultrasonic
sensor, LoRa radio/MCU, battery, enclosure — each against one real,
currently listed distributor part, with a link and the date it was checked.
It is **not** a complete production BOM: PCB fabrication, assembly and
labour, antenna, connectors, passives and packaging aren't priced yet,
because pricing them accurately needs a finished schematic. Don't quote the
totals below as "the sensor costs $X to build" without that caveat.

**Prototype vs production:** these are the production parts. The working
prototype runs on a Heltec WiFi LoRa 32 V3 development board (ESP32-S3 with
an SX1262 LoRa radio) and a VL53L0X laser time-of-flight sensor; production
units move to the ultrasonic probe and RAK3172 module priced below. The
prototype's own parts aren't priced here.

All prices are single-unit distributor pricing in USD, taken from live
DigiKey product pages on 2026-08-18. Volume pricing is included wherever the
distributor listed it.

---

## Ultrasonic distance sensor

**DFRobot A02YYUW (DigiKey SKU: SEN0311)** — $17.88 (qty 1), in stock when
checked. IP67-rated waterproof probe, UART interface, 3–450 cm range.
Marketed specifically for tank and bin fill-level sensing, which is the
actual use case here (not adapted from a general-purpose rangefinder).
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/dfrobot/SEN0311/11202577), checked 2026-08-18.

Alternative worth knowing about: TDK InvenSense CH101/CH201 — a much
lower-power ultrasonic time-of-flight sensor (a reflow-solderable SoC, not a
wired probe module), which would matter more at production volume for
battery life, but has a shorter usable range (CH101: ~1.2 m) than a deep
dumpster or roll-off container might need. Not priced here: no single-unit
distributor listing with a direct price was found. Worth getting a real
quote from TDK or a distributor before choosing it over the DFRobot module.
Source: [Mouser — CH101](https://www.mouser.com/en/new/tdk/tdk-ch101-distance-sensors), checked 2026-08-18.

## LoRa radio/MCU module

**RAK3172-8-SM-NI (DigiKey)** — STM32WLE5-based, integrates the MCU and the
LoRa radio in one SiP (no separate SX1276 and microcontroller to source and
lay out). The realistic choice for a small team building an actual product,
rather than a discrete-component design that needs its own RF certification
work.

| Qty | Unit price |
| --- | --- |
| 1 | $10.27 |
| 10 | $8.92 |
| 25 | $8.45 |
| 100 | $7.80 |
| 300 (tape & reel) | $7.34 |
| 900 (tape & reel) | $6.92 |

Source: [DigiKey product page](https://www.digikey.com/en/products/detail/rakwireless-technology-limited/RAK3172-8-SM-NI/17138049), checked 2026-08-18.

This is the line item where volume matters most: at pilot scale (tens of
units) it's about $9; at hundreds of units it drops below $7.

## Battery — Li-SOCl₂, 5+ year rated life

Two real options at different capacity, size and cost points. The target is
a 5+ year rated life, and which cell meets it depends on the reporting load,
so both are listed rather than picking one arbitrarily:

**Tadiran TL-5903/T** (AA size, 3.6 V, 2.4 Ah) — $9.30 (qty 1), down to
$5.19 at 1,035 units.
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/tadiran-batteries/TL-5903-T/512518), checked 2026-08-18.

**Tadiran TL-5930/S** (D size, 3.6 V, 19 Ah) — $25.11 (qty 1), down to
$16.02 at 260 units.
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/tadiran-batteries/TL-5930-S/512523), checked 2026-08-18.

The AA cell is cheaper and smaller (it fits the enclosure below more easily)
but has roughly 8× less capacity than the D cell. Whether AA clears 5 years
depends on the actual power draw of a 30-minute LoRaWAN report cycle plus
the ultrasonic sensor's active-measurement current: a power-budget
calculation for this specific sensor and radio pairing, which needs measured
current-draw numbers from the prototype rather than an estimate. This is an
open decision until that measurement is done.

## Enclosure

**Hammond 1591XXCSFLBK** — $7.32 (qty 1). 121 mm × 67 mm × 42 mm (4.78" ×
2.64" × 1.64"), polycarbonate, flanged, with a gasketed cover.
Source: [DigiKey product page](https://www.digikey.com/en/products/detail/hammond-manufacturing/1591XXCSFLBK/2357879), checked 2026-08-18.

**Rating: IP54** (dust-protected, splash-resistant), verified against the
DigiKey listing (some search summaries give it as IP65; the listing says
IP54). IP54 is very likely adequate for the target sites (indoor bins at
malls, universities, venues and hospitals) but would **not** be enough for
an outdoor bin exposed to driving rain — to revisit if a pilot site wants
outdoor placement.

---

## Rough per-unit total (components only — not a full BOM)

| Component | Qty-1 price | ~Qty-100+ price |
| --- | --- | --- |
| Ultrasonic sensor (DFRobot A02YYUW) | $17.88 | not found at volume |
| LoRa module (RAK3172-8-SM-NI) | $10.27 | $7.80 (qty 100) |
| Battery — AA option (Tadiran TL-5903/T) | $9.30 | $6.14 (qty 135) |
| Enclosure (Hammond 1591XXCSFLBK) | $7.32 | not found at volume |
| **Total (AA battery)** | **$44.77** | — |
| Battery — D option (Tadiran TL-5930/S) | $25.11 | $17.07 (qty 100) |
| **Total (D battery)** | **$60.58** | — |

Against the $100 one-time price per sensor, that's roughly **$39–55 of
gross margin per unit at single-piece component pricing**, before PCB,
assembly, antenna, connectors and labour — all real costs that will eat into
that number and aren't priced here. (Both figures are taken as USD; if the
$100 price is quoted in Canadian dollars, convert it before comparing.) The
margin should improve with volume (the RAK3172 and battery figures above
drop 15–33% by a few hundred units), but this table is not a substitute for
a real quote once a schematic and assembly plan exist. Treat "$39–55 gross
margin" as the ceiling from parts cost alone, not the actual unit margin.

On the recurring side there is no cellular data plan per sensor, since
readings travel over LoRaWAN. Network costs aren't zero, though: see the
LoRaWAN line in the list below.

## What this doesn't cover (read before quoting these numbers externally)

- PCB fabrication and assembly (JLCPCB/PCBWay-style small-batch pricing is
  the next thing to source, once a schematic exists to price against)
- Antenna (LoRa, plus possibly BLE/Wi-Fi for provisioning)
- Passives, connectors, mounting hardware
- Labour and assembly time
- LoRaWAN network costs: a gateway for any site without coverage, and a
  paid network-server plan if a deployment outgrows The Things Network's
  free community tier
- Certification (ISED Canada / FCC for selling into Canadian facilities —
  likely needed before any commercial sale; not yet researched)
