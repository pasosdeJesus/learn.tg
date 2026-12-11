# Premium course pricing — income bands

> R-#312 (https://github.com/pasosdeJesus/learn.tg/issues/312). This note replaces
> the two-point linear curve on the HDI documented for
> https://github.com/pasosdeJesus/learn.tg/issues/128.

A premium course costs **one of five prices**, chosen by the income band of the
country in the student's profile. The price reveals the **band**, never the
country: two students from different countries of the same band see the same
price, and that band is what another site may receive as
`gniBand`/`bandCutsVersion` (R-#313).

## 1. Indicator

| Indicator | World Bank code | Use |
|---|---|---|
| GNI per capita, PPP (current international $) | `NY.GNP.PCAP.PP.CD` | **the price** |
| GNI per capita, Atlas method (current US$) | `NY.GNP.PCAP.CD` | cross-check only |

Both are stored per country and year in `m_gni` (`indicator` = `ppp` | `atlas`).
The HDI table (`m_hdi`) stays: it is no longer used for the price.

## 2. Bands, prices and the factor

The cuts are **fixed** (quintiles would move every time the World Bank adds a
country). The price comes from one factor anchored at Sierra Leone
(`factor = 0.50 / 3690`), applied to the **median GNI of each band** and rounded
to multiples of 0.05, with a floor:

| Band | GNI pc PPP (US$) | Countries | Median (2026-11 file) | Factor × median | Price |
|---|---|---|---|---|---|
| 1 | < 2 000 | 10 | 1 680 | 0.23 → floor | **0.30** |
| 2 | 2 000 – 4 999 | 25 | 3 660 | 0.50 | **0.50** |
| 3 | 5 000 – 14 999 | 46 | 9 235 | 1.25 | **1.25** |
| 4 | 15 000 – 39 999 | 60 | 23 750 | 3.22 | **3.25** |
| 5 | ≥ 40 000 | 61 | 64 900 | 8.80 | **8.80** |

**Average GNI of the band** — published next to the band (`gniBandAverage`) so another
site can set its own price proportionally without learning the country. Computed over
the countries with a current datum (the stale ones have no band), 2026-11 file:

| Band | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| Countries | 8 | 23 | 46 | 58 | 60 |
| Average GNI PPP | 1 662.50 | 3 617.39 | 9 513.48 | 25 541.21 | 70 514.33 |

It is a **read-time aggregate**, not a stored column: `gniBandStats` in the pricing
lib groups the newest datum of each country and averages it, so it moves when the
file is refreshed and never disagrees with the bands.

- **Band 1 is the floor**: below 0.30 USDT the gas of the transaction can cost
  more than the course.
- **Band 5 is the ceiling**: there is no per-country tail, so Iceland (83 250) and
  Singapore (135 750) pay the same.
- The band-4 price was fixed at **3.25** by the operator while the 2026-11 file
  gives 3.22 over its median (23 750; the REQ's table notes 24 020, which gives
  3.25). `BAND_PRICES_USDT` is the authority; recalculating from a newer file is
  a **product decision**, not something the code does on its own.
- The table is a **constant** (`BAND_PRICES_USDT`), not a formula at runtime, so a
  price cannot drift with a data refresh. Changing it (or the cuts) is a release.

## 3. Formula at read time

```
banda  = 1 si GNI < 2000; 2 si < 5000; 3 si < 15000; 4 si < 40000; 5 en otro caso
precio = PRICE[banda]                       // [0.30, 0.50, 1.25, 3.25, 8.80]
```

`packages/rewards/src/lib/premium-pricing.ts` is the single source:

| Function | Meaning |
|---|---|
| `gniBand(gni)` | 1–5; `null` without a usable value (never a default band) |
| `gniBandStats(rows)` | per band: country count and mean GNI PPP (only current data) |
| `gniBandAverage(rows, band)` | mean GNI PPP of one band; `null` when the band is empty |
| `calculatePremiumPriceUsdt(band)` | price of the band; `null` for an unknown band |
| `isGniTooOld(year)` | `year < currentYear − 3`: no band, no price, **no sale** |
| `BAND_CUTS_VERSION` | 1; travels with every published band |
| `calculatePremiumPriceSlearn(priceUsdt, rate)` | `price × rate × 0.9` (10 % SLEARN discount), unchanged |

No country, no row in `m_gni`, a value ≥ 3 years old or an unusable value →
**no band and no price**. The routes answer `400` (`Country not set in profile` /
`No GNI data for country`); there is no silent fallback price. The payment is
validated with a tolerance of 0.01 USDT (`totalValueUSDT >= price − 0.01`).

## 4. Data

`m_gni` (migration `20261211120000_gni.ts`):

```sql
CREATE TABLE m_gni (
    id SERIAL PRIMARY KEY,
    pais_id INTEGER NOT NULL REFERENCES msip_pais(id),
    year INTEGER NOT NULL,
    indicator VARCHAR(8) NOT NULL CHECK (indicator IN ('ppp', 'atlas')),
    gni DECIMAL(10,2) NOT NULL,
    source VARCHAR(50) DEFAULT 'World Bank',
    ...,
    UNIQUE(pais_id, year, indicator)
);
```

The band is **not stored**: it is derived on read, so a change of cuts needs no
migration and is recorded with `BAND_CUTS_VERSION`.

`apps/web/scripts/sync-gni.ts` refreshes it:

```sh
cd apps/web
cp /path/to/NY.GNP.PCAP.PP.CD.csv.zip ref/     # World Bank zip (gitignored)
cp /path/to/NY.GNP.PCAP.CD.csv.zip    ref/
node scripts/sync-gni.ts                        # load + summary
node scripts/sync-gni.ts --csv                  # also dump ref/precios-gni-ppp.csv
node scripts/sync-gni.ts --fallback-region SSD:SSF   # optional: stale country → aggregate
```

- Reads the zip with `unzip`, drops the **aggregates** (no region in the country
  metadata: «Africa Eastern and Southern», «Latin America & Caribbean», …), takes
  the **last year with data** per country and upserts `ppp` and `atlas`
  (`ON CONFLICT (pais_id, year, indicator) DO UPDATE`, idempotent).
- Prints countries loaded, the file date, the years present, the bands with their
  **average GNI and price** (counting only sellable countries), and the stale ones.
- **Staleness**: data older than `currentYear − 3` stays in the table but yields
  no band. Today: Greenland 2007, Eritrea 2011, Venezuela 2011, Yemen 2013, South
  Sudan 2015, Syria 2022. `--fallback-region SSD:SSF` is the operator's option to
  price them from a regional aggregate; by default, without data there is no sale.
- One country of the World Bank file has no row in `msip_pais` (Kosovo `XKX`) and
  is skipped, so the seeded table has 201 `ppp` countries, not 202. The join in
  the migration and the script both skip it instead of failing.

## 5. Consumers

| Route | Response |
|---|---|
| `GET /api/courses/premium/price` | `{ priceUSDT, priceSLEARN, gniBand, gniBandAverage, bandCutsVersion }` — the band and its average, never the country |
| `POST /api/courses/premium/purchase` (engine `rewards`) | validates the paid value against `PRICE[band]` |

Another site should **not** receive the price table; it defines its own
band → price and only receives the band (R-#313 `/api/verify`, `/api/claims`).

## 6. Risks

| Risk | Mitigation |
|---|---|
| Losing granularity (Iceland and Singapore pay the same) | it is the price of privacy and of five explainable prices; a sixth/seventh band is `BAND_CUTS_VERSION = 2` |
| A cut or price change moves prices | it is a constant in the code plus the version that travels with the band; the site decides when to update |
| A payment in flight changes price when the year is refreshed | run the sync outside a charging window and announce it in `prod.log` |
| Stale or volatile data (South Sudan 2015, Sudan) | the 3-year rule: no data, no sale |
| The band is a country average: it ignores internal inequality | the profile and the verifier already exist; the floor and the scholarship cover those who cannot pay |
| The World Bank zip changes its name or format | the script fails on the expected name and loads nothing halfway; the format is documented here |
