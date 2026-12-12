# Frame sets

A sequence is an asset decision before it is a code decision. The engine can only
be as smooth as the bytes allow.

## Measured in this repo

```powershell
foreach ($d in 'public/360','public/day_night','public/scapers_status/scrapers-day-night') {
  $f = @(Get-ChildItem -File -Path $d)
  $img = @($f | Where-Object { $_.Extension -in '.png','.jpg','.webp','.avif' })
  "$d : files=$($f.Count) images=$($img.Count) totalMB=$([math]::Round((($img | Measure-Object Length -Sum).Sum)/1MB,1))"
}
```

| Directory | Files | Extension | Total | Per frame | Used by |
|---|---|---|---|---|---|
| `public/scapers_status/scrapers-day-night` | 59 | `.png` | 97.8 MB | 1.66 MB | `DayNightStage` |
| `public/day_night` | 165 | `.jpg` | 61.9 MB | 0.38 MB | `DayNightViewer` |
| `public/360` | 36 | `.webp` | 20.5 MB | 0.57 MB | `RotationViewer` |

The PNG capture is the outlier and it is felt: 97.8 MB of transport for a
scrub that a visitor may cross in two seconds. If that set is ever re-exported,
it should not be PNG.

## Naming contract

```
public/<area>/<sequence>/0001.png
                          ^^^^  four digits, zero padded, no gaps
```

- **Start at 1.** Frame 1 is the first file; `TOTAL_FRAMES` is the last index.
- **Pad to the longest index.** 59 frames ⇒ 4 digits. If a set ever crosses 9999,
  the pad width and `padStart` change together.
- **One extension per directory.** `frameUrl` hardcodes it; a mixed directory is a
  404 waiting for a slow frame.
- **No gaps.** If the exporter skipped numbers, rename the files. A mapper that
  offsets indices is a second source of truth (`DayNightViewer`'s
  `frame > 159 ? frame + 10` exists because 160–169 were missing — it works, and
  nobody should copy it).
- **One directory per sequence.** Never share a directory between two routes:
  changing one route's count would silently mis-map the other.

## Export recipe

Whatever the tool, the target is the same:

| Property | Value | Reason |
|---|---|---|
| Colour | sRGB, no ICC profile | one decode path, no browser colour shift |
| Alpha | none (opaque) | straight vs premultiplied mismatch = white fringes and flashes |
| Width | the largest painted width, not the capture's | a 4K frame painted at 1080p wastes 4× bytes |
| Format | WebP (or AVIF) for shipping; PNG only for an un-reencodable master | 3–10× smaller at photographic quality |
| Quality | WebP ~78–85 | below that, banding in skies reads as flicker between frames |
| Metadata | stripped | EXIF is dead weight per frame |
| Sequence | one frame per step, no duplicates | culled duplicates are dead bytes and a stutter |

If frames come from video, extract at a constant step and re-time the whole set —
`ffmpeg -i in.mp4 -vf fps=... ,scale=... -q:v ... 0001.png`. Then verify the count
matches `TOTAL_FRAMES` before wiring anything.

## Mobile and reduced-data sets

Serve a second directory at half resolution, same indices, same count:

```
public/<area>/<sequence>/0001.webp          1920 wide
public/<area>/<sequence>/mobile/0001.webp    960 wide
```

Choose the directory **once**, before the first render of the stage:

```ts
const isSmall = window.matchMedia("(max-width: 767px)").matches;
const FRAME_DIR = isSmall ? `${BASE}/mobile` : BASE;
```

Do not switch directories mid-scroll: a resize would point the mounted window at
frames from another set, and the painted frame's URL would change under it.

If a mobile set is not an option, keep the desktop set but drop `WARM_RADIUS` to 1
and `PREFETCH_RADIUS` to 2 on small screens. Fewer layers is the only lever that
matters when the network is the bottleneck.

## Caching

Frames are immutable content: a new capture gets a new directory, never new bytes
at the same path. That makes the headers simple:

```
Cache-Control: public, max-age=31536000, immutable
```

- On Vercel this is the default for `/public` assets already served with a
  content hash; for a hand-named directory, confirm the header before assuming it.
- Do not add a cache-busting query to `frameUrl` — it defeats the HTTP cache the
  whole engine relies on.
- Do not version frames in place (`0001-v2.png`). Add a directory.

## Why `<img>` and not `next/image`

`next/image` is built for a handful of hero images: it negotiates formats, sizes
and lazy loading through `/_next/image`. A sequence needs something different:

| Need | `<img>` | `next/image` |
|---|---|---|
| Exact element lifetime | yes | yes |
| `decode()` on the node | yes | possible, awkward |
| `fetchPriority` per frame | yes | partial (priority is boolean-ish) |
| One URL, one cache entry | yes | optimizer URL per width/format |
| 59 unique frames at once | 59 requests | 59 transforms, then 59 requests |

Use `next/image` for the poster/still behind `photoReady` if there is one. Keep
the frames as raw `<img>` with explicit `width`/`height` omitted only because they
are absolutely positioned with `inset: 0`.

## First paint budget

The visitor sees one frame, and it must be the resting pose. Everything else is
warm-up.

| Phase | What loads | Budget |
|---|---|---|
| T0 | HTML + CSS + JS for the stage | normal route budget |
| T0+ | painted frame (`fetchPriority="high"`) | one image; ~1.7 MB here at 4G ⇒ ~0.4 s |
| first decode | chrome (`photoReady`) | nothing else competes |
| +0 ms | phase frames (5) | low priority |
| +400 ms | lattice every 5th | low priority |
| every move | radius 4 around the cursor | low priority, deduped |

If the first frame is too heavy, resize it before touching the engine. A 600 KB
first frame is a 300 ms difference on a phone; a `WARM_RADIUS` of 4 will not fix
that.

## Verify the set

```powershell
node skills/img-sequence/scripts/verify-sequence.mjs
node skills/img-sequence/scripts/verify-sequence.mjs --route src/app/scrapers/day-night
```

The script prints the count, padding, extension, total MB and the first/last
index, then fails if the directory and the constants disagree. Run it after every
re-export, before touching the component.

Manual spot-check when a capture is new:

1. Open `0001` and `NNNN` side by side — the sequence must start and end where the
   control claims.
2. Open the three frames around each named phase — that is where the readout will
   sit for the longest.
3. Scrub the directory in the file explorer at thumbnail size: tonal jumps and
   duplicate frames are obvious at 120 px and invisible at full size.

