# How matching works

The whole product rests on one question: *is this the same thing the shopper
asked about?* Get it wrong in one direction and you hide a real saving. Get it
wrong in the other and you send someone to buy a phone case instead of a phone.

## Two stages, opposite biases

**Recall** decides which candidates the matcher even sees. It is deliberately
generous, because anything rejected here is invisible — no score, no veto, no
appearance anywhere in the UI, no way for a user to notice the omission.

**Precision** decides what counts as the same product. It is deliberately
strict, and it is where every veto lives.

Getting these backwards is the classic failure. An early version of the recall
gate used plain token overlap, and it silently dropped Croma's
`Sony Wh1000XM5 Over-Ear Bluetooth Headphone` before the matcher ever ran: the
titles share only the word "Sony". The matcher would have caught it instantly
from the model number. Recall now normalises model numbers and lets near-misses
through.

## Normalization

Marketplace titles for one product diverge wildly:

```
Amazon    Apple iPhone 15 (128 GB) - Blue
Flipkart  APPLE iPhone 15 (Blue, 128 GB)
Croma     Apple iPhone 15 128GB Blue | Buy Online at Best Price in India
```

The tokenizer collapses these onto the same token set while keeping what
distinguishes SKUs:

- Marketplace chrome is stripped (`| Buy Online at Best Price in India`).
- Number+unit pairs are glued: `128 GB`, `128GB` and `128 gb` all become
  `128gb`. A bare `128` can then never accidentally match a `128` from
  elsewhere in the title.
- Noise words that appear on every listing regardless of product are dropped.

One subtlety worth knowing about: gluing a number to a following unit needs the
next token to be a *bare* unit. Without that guard, `iPhone 15 128GB` glued the
`15` to the next token's unit, produced `15gb`, and swallowed the `128gb`
entirely.

## Attributes, and what disagreement means

Attributes are extracted with span tracking, so text already claimed by one
reading cannot be reused by another. `Galaxy S24 5G` must not yield
`net_weight = 5g` — `5g` and "5 grams" are lexically identical, and net weight
is a *hard* attribute, so that phantom would veto every genuine match.

Each attribute carries a policy:

| Policy | Attributes | Disagreement means |
|---|---|---|
| `hard` | storage, ram, screen size, pack count, net weight, volume, model | **Different product.** Vetoes the match outright. |
| `variant` | colour, apparel size | **Same product, another flavour.** Shown, labelled, excluded from savings. |
| `soft` | battery, camera, network | Nudges confidence, never decides. |

RAM and storage both use GB, so they are disambiguated by explicit labels first
(`8GB RAM`, `256GB Storage`), then by magnitude: on a phone or laptop listing,
one bare capacity is storage, and a second smaller one is RAM.

**Absence can be evidence.** For most attributes a missing value means "we don't
know". For `pack_count` it means one unit — a title with no "pack of" is selling
a single item. Without that rule, `Dove Shampoo 650 ml` and
`Dove Shampoo 650 ml Pack of 2` compare as identical and the price comparison is
nonsense.

## Signals

| Signal | Weight | Notes |
|---|---|---|
| GTIN / barcode | 6 | An exact match short-circuits to `exact` at confidence 1. Same barcode is the same physical item; nothing outvotes it. |
| MPN | 6 | Manufacturer part number, separators stripped. |
| Model number | 4 | Model-like tokens (`WH-1000XM5`, `SM-A546E`) compared normalized. A shared model plus an agreeing brand floors confidence at 0.86. |
| Brand | 3 | A **gate**, not a score: two known, different brands veto. |
| Title similarity | 3 | Containment-led (shops pad titles at very different rates) with a character-trigram fallback for spelling drift. |
| Attributes | 3 | Weighted agreement, per the policies above. |
| Category | 1 | Weak consistency check. |
| Price plausibility | 1 | A candidate outside 25%–400% of the source is vetoed. This is the single most damaging false positive to prevent: it is what stops a ₹799 case matching a ₹71,999 phone. |

## Verdicts

Confidence thresholds: `exact` at ≥ 0.82, `likely` at ≥ 0.62, below that
`different`. Any hard veto forces `different` regardless of the blend — a high
title similarity must never be able to talk the engine past "this is a 128 GB,
not a 256 GB".

A `variant` conflict caps the verdict at `variant` rather than vetoing, because
the shopper may well want the other colour — they just must not be told it is
the same thing.

## Where it can still be wrong

- **No image comparison.** Perceptual hashing would catch cases where titles and
  attributes agree but the product genuinely differs. There is a pluggable seam
  for it; it is not implemented.
- **Marketing colour names.** "Titanium Blue" and "Blue" reduce to `blue`, which
  is right when two shops describe one SKU differently and wrong when they are
  genuinely different finishes.
- **Bundles.** "Phone + case + screen guard" is not detected as a bundle. The
  price band catches the extreme cases; a modest bundle can slip through.
- **Refurbished and grey-market listings** are not distinguished from new stock.
  This is the gap most likely to cost a real user real money, and it should be
  the next thing built.
- **Unbranded goods.** With no brand and no model number, matching leans almost
  entirely on title similarity and gets noticeably weaker.
