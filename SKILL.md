---
name: img-sequence
description: Builds and fixes scroll- or drag-driven image sequences (scrollytelling, 360 turntables, day-to-night captures) where the viewport must never be empty between frames. Covers the two-cursor paint engine, decode-gated frame promotion, bounded warm windows, prefetch order, hard cuts, and the black-flash / white-flash failures. Use when adding a frame sequence, retiming a scrub, fixing flashes or flicker between frames, stopping a double exposure, or wiring a slider, drag or keyboard control to frames.
license: MIT
metadata:
  source: src/app/scrapers/day-night
  stack: Next.js App Router, React 19, CSS Modules
---

# imgSequence

A frame sequence is one photograph repeated. The building does not move, the
camera does not move — only the light does. Everything on the screen is a loop
over 59 bitmaps, and every bug this skill exists for is a moment where the loop
showed something that was not a photograph: a black canvas waiting for a decode,
a white page behind an unloaded layer, two facades dissolved into each other.

The rule that keeps all of it honest:

> **The viewport is never empty.** A step of the day is one opacity flip between
> two bitmaps that are already decoded and already in the DOM — never an element
> waiting for its first decode.

Reference implementation: `src/app/scrapers/day-night/` (Scrapers Tower, Business
Bay) — one fixed view, 59 captured frames, a single hairline with the sun on it.
Two siblings share the contract with different control surfaces:
`src/components/DayNightViewer.tsx` (165 frames, hold-to-play, preload-all) and
`src/components/RotationViewer.tsx` (36 frames, drag momentum, wrap/bounce).

## When to use

- Adding a new sequence: a day-to-night capture, a turntable, a construction
  timelapse, an expanding mechanism.
- Wiring a scrub surface: a rail with a thumb, drag-to-rotate, scroll velocity,
  hold-to-play, arrow keys.
- Fixing: a black frame between steps, a white flash, a visible dissolve or
  "double exposure" on the facade, the sequence stalling at speed, memory
  climbing until the tab dies, a jump cut at the loop seam, frames that never
  appear because the files are numbered differently than the code assumes.
- Changing the weight of a set: 20 MB of WebP versus 98 MB of PNG.

**Not** for film/clip transitions between screens — that is `floor-mapper` and
`references/motion.md` there. Not for a single still image, and not for
`<video>` scrubbing, which has its own decode problem and no per-frame control.

## The one rule, as a diagram

```
 pointer | keys | drag | wheel | hold
                |
                v
          goTo(frame)                    <- one funnel for every input
                |                          clampFrame once
                v
        frameRef.current = frame           <- synchronous truth (keys stride)
                |
                v
   queue + ONE requestAnimationFrame      <- coalesce pointer bursts
                |
                v
        commitQueuedFrame(frame)
                |
        +-------+------------------------+
        |                                |
        v                                v
  setFrame(frame)               promoteDecodedLayer(frame)
  picks the mounted window      paintedFrame = nearest DECODED frame
  (painted + sun + radius)      that is closer to the target than now
                                         |
                                         v
                            one .frameOn class moves between
                            two <img> nodes that are already decoded
```

Nothing in that diagram is optional. Drop the second cursor and a slow frame
becomes a black gap. Drop the decode gate and the browser paints the page
background. Drop the rAF and a 1000 Hz pointer swaps layers mid-decode. Drop the
mounted window and every step is a cold `<img>` that has to load before it can
paint.

## Non-negotiables

1. **Two cursors, never one.** `frame` is the day the reader asked for;
   `paintedFrame` is the only layer with `opacity: 1`. The distance between them
   is the sequence catching up, and it is always filled by the photo already on
   screen.

   ```ts
   const [frame, setFrame] = useState(START_FRAME);               // asked for
   const [paintedFrame, setPaintedFrame] = useState(START_FRAME);  // visible
   ```

2. **Never promote an undecoded frame.** Readiness is asked of the element, not
   remembered in a `Set`: `image.decode()` in `onLoad`, then
   `image.dataset.decoded = "1"`. A claim written on a node dies with the node,
   so a fresh mount starts from "not yet decoded" instead of inheriting a lie
   about the element it replaced.

3. **The painted layer is never unmounted.** The mount window is the union of
   the painted frame and a ring around the sun — never "just the current frame",
   because that unmounts the bitmap that is currently on screen.

4. **Frames cut, they do not dissolve.** No `transition` on `.frame`, no
   cross-fade, no `animation`. A dissolve between two photographs of one facade
   reads as a double exposure, and two visible layers fading let the page colour
   through the middle of the move.

5. **The surface under the stack is dark, and is declared twice.** `.page` and
   `.frames` both carry `#0e1311`. If a bitmap ever misses a beat, the gap reads
   as night — never as the white of a fresh page (the white-flash cause).

6. **One commit per animation frame.** A pointer can report far faster than the
   screen refreshes. `goTo()` writes `frameRef` synchronously (so keys stride and
   drag maths never read stale state) but only ever schedules one rAF.

7. **Bound what is mounted, not what is fetched.** `WARM_RADIUS = 2` keeps at
   most five layers alive. 59 PNGs at ~1.66 MB each is 97.8 MB of transport, but
   five decoded 1080p layers is a few tens of MB of GPU memory. Prefetch is
   transport only, `fetchPriority = "low"`, deduped, and it can never make the
   viewport lie — a warmed frame still has to be decoded by its own element.

8. **One `TOTAL_FRAMES`, contiguous assets, fixed padding.** Files run
   `0001.png` … `0059.png` with no gaps and one extension. `frameUrl()` pads with
   `padStart(4, "0")`; the padding width must match the longest frame number in
   the set. A gap in the files is a wrong frame at runtime, not a missing one.

9. **Chrome waits for the photograph.** `photoReady` flips only after the
   painted frame has decoded (or failed), and it gates the sidebar and any
   overlay. The interface never sits over an empty viewport.

## Asset contract

Measured in this repo, not guessed:

| Sequence | Files | Format | Size | Notes |
|---|---|---|---|---|
| `scrapers-day-night` | 59 | PNG | 97.8 MB (1.66 MB/frame) | reference set; heaviest per frame |
| `public/day_night` | 165 | JPG | 61.9 MB | hold-to-play; 160–169 are absent by design |
| `public/360` | 36 | WebP | 20.5 MB | turntable; best bytes-per-frame |

Rules:

- **Name and padding.** `frameUrl(frame)` is the only place a filename exists:
  `${FRAME_DIR}/${String(frame).padStart(4, "0")}.png`. Change the set, change the
  pad width and `TOTAL_FRAMES` in the same edit.
- **Count once.** `TOTAL_FRAMES` is a single constant; the rail percentage, keyboard
  `End`, `aria-valuemax`, drag maths and the lattice all derive from it. A second
  literal `59` is a bug waiting for the next capture.
- **Contiguous.** 1 → N, no gaps. If the exporter skipped numbers, either rename
  the files or add one explicit mapper — never scatter `if (frame > 159)` offsets
  through the engine (see `failure-modes.md`).
- **Opaque, sRGB, no alpha.** A straight-alpha PNG in a pipeline that expects
  premultiplied (or the reverse) produces white fringes and full-frame white
  flashes on semi-transparent frames. A photographic sequence needs no alpha.
- **Budget.** Under ~250 KB per frame if the set is meant to scrub on a phone;
  resize to the largest viewport it is painted at, not to the camera's output.
  PNG is for a capture you cannot re-encode; WebP/AVIF is for a set you ship.
- **Raw `<img>`, not `next/image`.** The engine needs `decode()`, `fetchPriority`
  and control of element lifetime. 59 unique originals through the optimizer is
  59 on-demand transforms, and the browser's own HTTP cache already does the job.

## Engine summary

Full walkthrough with the real code: `references/engine.md`. The contract is:

| Piece | Value | Why |
|---|---|---|
| `WARM_RADIUS` | `2` | painted + sun ± 2 ⇒ at most 5 mounted layers |
| `PREFETCH_RADIUS` | `4` | transport warmth ahead of the playhead |
| `START_FRAME` | `30` | golden hour; the first frame shown is already warm |
| `MIN_DRAG_SPAN` | `240` px | smallest drag that can cross the whole set |
| Promotion | nearest **decoded**, strictly closer to target | never backwards, never undecoded |
| Commit | one `requestAnimationFrame` | pointer bursts coalesced |

## Interaction summary

Full detail: `references/interaction.md`.

- **One funnel.** Rail pointer, stage drag and keyboard all call `goTo()`. No
  handler is allowed to touch `setFrame` directly.
- **Rail** is `role="slider"` with `aria-valuemin/max/now` and
  `aria-valuetext={phase.label}`; the visible strip is 26 px (32 px on phones)
  and `::before` extends the target to 48 px.
- **Stage drag** maps `deltaX` over `max(240, innerWidth - railWidth)` and is
  inverted — you drag the photograph, not the sun. Anything in `[data-no-scrub]`
  (the whole time control) is ignored.
- **Keys** work without focusing the rail: arrows ±1, `Shift` ×5, `PageUp/Down`
  ±7, `Home`/`End` the ends; inputs, textareas, selects and contenteditable are
  skipped.
- **Pointer capture** on down, released on up/cancel; the rAF is cancelled on
  unmount so a queued frame never lands on a dead page.

## Chrome and colour

The photograph is the subject, so the interface is one hairline and one disc.

- **Phases** are named thresholds placed where the light actually turns
  (`Daylight 1`, `Golden hour 24`, `Sunset 34`, `Blue hour 44`, `Night 59`). The
  readout prints the name only — the frame index is an implementation detail.
- **Sun ramp**: `night = (frame - 1) / (TOTAL_FRAMES - 1)`, squared into `moon`,
  then `mixRgb` between a day pair and a night pair; halo alpha tightens as night
  comes in. Emit `--dn-sun`, `--dn-sun-halo`, `--dn-sun-halo-soft` on the control
  container and let CSS read them — one palette source.
- **One column.** Header and rail share `--dn-column-left` (rail width + inset),
  `--dn-column-right` and `--dn-column-width` with `margin: 0 auto`, so the place
  label and the hairline start on the same vertical at every breakpoint.
- **Scrims** (240 px top, 400 px bottom) keep type legible over the photo. Focus
  is expressed as the sun scaling with an opening halo, never a box around the
  line. `prefers-reduced-motion` kills the sun's transition only — the sequence is
  user-driven and must still move.

## Failure modes

Full symptom → cause → guard table: `references/failure-modes.md`. The short
version, because these are the only bugs that matter:

| Symptom | Cause | Guard |
|---|---|---|
| Black frame between steps | a frame became opaque before it decoded, or the previous layer unmounted | decode gate + painted layer always mounted |
| White flash | light page behind an unloaded/transparent frame | dark `.page` **and** `.frames`; layers at `opacity: 0` until painted |
| Both frames visible, ghosting | cross-fade between two facade shots | no `transition`, no `animation` on `.frame` |
| Freezes while the control keeps moving | promoting a frame that is still decoding | promote the nearest **decoded** frame instead |
| Memory climbs until the tab dies | mounting the whole set | `WARM_RADIUS` window; prefetch off-DOM |
| Jump cut at the loop seam | wrap on an open (non-closed) capture | `bounce` mirroring, not `wrap` |
| Wrong frame appears | files are not contiguous with the code's mapping | one mapper, or rename the set |
| Flicker only on fast scrub | one commit per pointer event | rAF coalescing |

## Run order for a new sequence

Do not skip 3, 4 and 7 — they are where this pattern silently rots.

1. **Count the set.** Files, extension, padding, first and last index. Decide
   `TOTAL_FRAMES` from the files, never the other way around.
2. **Name the moments.** Pick the 4–6 frames where the subject actually changes
   phase; they drive the readout, the first prefetch tier and the resting pose.
3. **Choose the resting frame.** `START_FRAME` must be one of the named moments
   (or inside one) so the first paint already carries the light the control claims.
4. **Write the stage file.** Two cursors, promotion function, one `goTo`, rAF
   commit, mounted window, warm ladder, keyboard map. Copy the shape from
   `DayNightStage.tsx`; do not invent a fourth variant.
5. **Write the CSS.** Dark surface on page and stack, `.frame` absolute + cover +
   `opacity: 0`, `.frameOn` to `1`, no transition, scrims for the type.
6. **Wire the control.** One rail or drag surface; role/aria for the slider; every
   path through `goTo`.
7. **Gate the chrome.** Nothing but the photograph paints until the first decode
   resolves.
8. **Validate and rehearse.** Validator, `tsc`, `eslint`, then the browser pass
   below.

## Verify

```powershell
node skills/img-sequence/scripts/verify-sequence.mjs
npx tsc --noEmit
npx eslint src/app/scrapers/day-night
```

The validator reads the stage file, the CSS module and the real frame directory:
constants, contiguity, padding, phase coverage, dark surface, hard cut, decode
gate, single-commit rAF, slider semantics, reduced motion. Exit 1 means the
sequence can flash — fix it before review.

`eslint` reports one `@next/next/no-img-element` warning on the frame `<img>`.
That warning is expected: a sequence must not be routed through the image
optimizer (`references/assets.md`). Do not "fix" it by switching to `<Image>`.

Then in the browser, on `/scrapers/day-night`:

- drag the rail slowly, then flick it end to end: no black, no white, no ghost;
- drag the photograph sideways: the day moves in the same direction as the hand;
- `Tab` to the rail and hold `ArrowRight`/`Shift+ArrowRight`: the sun and readout
  keep up, the photo steps through decoded frames;
- `Home` / `End`: first and last frame land exactly, no overshoot;
- throttle to Slow 3G and reload: the page is dark, never white, and the chrome
  arrives with the photo;
- resize 1440 → 1180 → 960 → 767 and confirm the hairline stays on the column and
  clears the bottom bar;
- enable `prefers-reduced-motion`: the sun stops easing, the sequence still moves.

## Do not

- Do not paint a frame that has not decoded, and do not track readiness in a
  `Set` that outlives the element.
- Do not unmount the painted layer, and do not render "only the current frame".
- Do not cross-fade, dissolve or animate opacity between frames.
- Do not leave the surface under the stack white, transparent or unset.
- Do not commit per pointer event; one rAF, one commit.
- Do not preload the whole set at high priority, and do not let prefetch compete
  with the frame in the reader's hand.
- Do not add a second `TOTAL_FRAMES`, a second padding width or a second filename
  builder.
- Do not gate the sequence behind a full preload — that is a progress bar, not an
  instrument; decode the painted frame and warm the rest.
- Do not hide the control behind `aria-hidden` or leave the sequence
  keyboard-inaccessible.
- Do not put a transition on `.frame` "just for softness". It is the bug.

## Files in this skill

```
skills/img-sequence/
├── SKILL.md                     this file
├── README.md                    install + prompts it is built for
├── LICENSE                      MIT
├── references/
│   ├── engine.md                two cursors, promotion, window, rAF, variants
│   ├── assets.md                naming, padding, bytes, warming ladder, formats
│   ├── failure-modes.md         black flash, white flash, alpha, seams, stalls
│   └── interaction.md           rail, drag, keys, a11y, chrome gating, colour
└── scripts/
    └── verify-sequence.mjs      zero-dependency sequence validator
```

## Reference implementations

| File | Set | Control | Engine variant |
|---|---|---|---|
| `src/app/scrapers/day-night/DayNightStage.tsx` | 59 PNG | sun on a hairline, drag the photo, keys | two cursors + decode gate + warm ring |
| `src/components/DayNightViewer.tsx` | 165 JPG | click-and-hold to play | preload-all, critical first, ±2 window |
| `src/components/RotationViewer.tsx` | 36 WebP | drag, tap, hold, idle auto-rotate | continuous cursor, momentum, wrap/bounce, decode watchdog |

Start from the first. Take the second's preload ladder only when the set is small
enough to hold, and the third's continuous cursor only when the gesture is
rotation rather than a timeline.



