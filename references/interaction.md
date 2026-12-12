# The control surface

The sequence has one job on screen: make the photograph move. Every control is a
way to call `goTo`, and nothing else is allowed to touch the frames.

## The funnel

```ts
handleLinePointerDown / handleLinePointerMove   (rail)
handleStagePointerDown / handleStagePointerMove (drag the photo)
window keydown                                  (arrows, page, home/end)
                                |
                                v
                        goTo(nextFrame)
```

If you add wheel, scroll or an external API, it calls `goTo`. A handler that calls
`setFrame` directly skips the clamp, the rAF coalescing and the promotion — three
bugs in one line.

## The rail

The visible control is a hairline; the target is a 48 px strip.

| Piece | Value | Why |
|---|---|---|
| `.line` height | 26 px desktop, 32 px phone | labels hug the line, thumb has room |
| `.line::before` | `inset` 48 px tall | hit area without visual weight |
| `.track` | 1 px, gradient to 12% at both ends | the line fades rather than stops |
| `.fill` | width = `railPercent(frame)` | light already spent |
| `.sun` | `left: railPercent(frame)` | the only thumb |
| `railPercent` | `(clamp(frame)-1)/(TOTAL-1)*100` | 0 at first frame, 100 at last |

Mapping a pointer to a frame:

```ts
const rect = line.getBoundingClientRect();
const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
return 1 + ratio * (TOTAL_FRAMES - 1);
```

- `Math.max(1, rect.width)` guards a zero-width rect during layout.
- The ratio is not rounded here; `clampFrame` rounds once, in `goTo`.
- `setPointerCapture` on down means a drag that leaves the rail still scrubs, and
  the release always arrives.

Keyboard is on the rail element itself (`tabIndex={0}`) *and* on `window`, so the
instrument works whether or not the reader has focused it.

## Dragging the photograph

The second gesture is the same movement without the rail: grab the picture and
pull it sideways.

```ts
const railWidth = window.innerWidth > 767 ? 200 : 0;
const span = Math.max(MIN_DRAG_SPAN, window.innerWidth - railWidth);
const delta = event.clientX - drag.x;
goTo(drag.frame - (delta / span) * (TOTAL_FRAMES - 1));
```

- **Inverted** (`drag.frame - delta`): dragging right moves the day backwards,
  which is what "pulling the photograph" means. Never "fix" this to `+`.
- The span is the usable width (viewport minus the rail), floored at 240 px so a
  narrow window still needs a deliberate drag instead of a twitch.
- The starting frame is captured once on pointer down; the mapping is absolute
  from that origin, so pointer jitter cannot accumulate drift.
- `[data-no-scrub]` on the time control stops the stage handler from also
  scrubbing when the reader grabs the sun. Any interactive chrome added over the
  stage needs the same attribute.
- `setDragging(true)` only drives `cursor: grabbing`. It must not gate the frames.

## Keyboard

| Key | Frames |
|---|---|
| `ArrowRight` / `ArrowUp` | +1 |
| `ArrowLeft` / `ArrowDown` | −1 |
| `Shift` + arrow | ±5 |
| `PageUp` / `PageDown` | +7 / −7 |
| `Home` / `End` | 1 / `TOTAL_FRAMES` |

- The listener is on `window`; it skips `INPUT`, `TEXTAREA`, `SELECT` and
  `contentEditable`, so typing in a form on a page that embeds the sequence still
  works.
- `preventDefault()` only for keys it handled, so the page can still scroll with
  arrows elsewhere.
- Strides are sized to the set: 5 and 7 are ~10% and ~12% of 59. Recompute them
  when the count changes rather than copying the numbers.

## Pointer capture and teardown

```ts
event.currentTarget.setPointerCapture(event.pointerId);
...
if (event.currentTarget.hasPointerCapture(event.pointerId)) {
  event.currentTarget.releasePointerCapture(event.pointerId);
}
```

- Capture on the element that received the down, release on up **and** cancel.
- Guard the release: a synthetic event or a browser that already released throws
  on an unguarded call.
- Cancel the pending rAF on unmount; a queued frame must never land on a dead
  route.

## Accessibility

The sequence is a slider, and it says so:

```tsx
<div
  ref={lineRef}
  className={styles.line}
  role="slider"
  tabIndex={0}
  aria-label="Time of day"
  aria-valuemin={1}
  aria-valuemax={TOTAL_FRAMES}
  aria-valuenow={frame}
  aria-valuetext={phase.label}
>
```

- `aria-valuemin` is the first frame index (1), `aria-valuemax` the last.
- `aria-valuenow` must be the **committed** frame (the same number the sun uses),
  not the queued one, so screen readers and sighted readers never disagree.
- `aria-valuetext` carries the human meaning — "Sunset", not "34".
- The images are `aria-hidden="true"` with `alt=""`: they are one photograph seen
  at different times, and the phase name is the information.
- Decorative layers (scrims, track, fill, sun) are `aria-hidden` too.
- Focus is a sun with an opening ring, not a box: `:focus-visible .sun` scales and
  grows the halo. A DOM outline around a 1 px hairline is invisible anyway.
- The sidebar is a real `<nav>` with an `aria-label`, and the active link carries
  `aria-current="page"` — `PropSideBar` already does this.

## Responsive

| Breakpoint | Stage | Rail | Header |
|---|---|---|---|
| > 767 | full bleed, `object-position: center 45%` | `top: 58%`, column 232/32/640 | `top: 32px`, same column |
| ≤ 767 | full bleed | `top: 60%`, insets 16, 32 px strip | `top: 20px`, insets 16 |
| ≤ 640 tall | full bleed | `top: 56%` | lead paragraph hidden |

- The rail sits below centre because that is where the building's base is; the sun
  should read as sitting over the homes, not over the sky.
- `--dn-column-left: 232px` clears the 200 px rail plus its own inset, which is why
  the place label and the hairline begin on the same vertical. Both `.chrome` and
  `.time` repeat `max-width` + `margin: 0 auto`; changing one alone breaks the
  alignment.
- On phones the rail becomes a bottom bar, so the control moves up rather than
  hiding behind it, and the header loses its lead paragraph on short viewports.
- `100dvh` with `100vh` fallback; `touch-action: none` on the stage and the line so
  a drag does not also scroll the page.

## Colour and the sun ramp

Two pairs of constants, mixed once per frame:

```ts
const SUN_DAY: Rgb = [255, 210, 130];
const SUN_NIGHT: Rgb = [222, 232, 255];
const HALO_DAY: Rgb = [255, 164, 80];
const HALO_NIGHT: Rgb = [140, 170, 240];

const night = Math.min(1, Math.max(0, (frame - 1) / (TOTAL_FRAMES - 1)));
const moon = night * night;          // stay warm through sunset
const sunColor = mixRgb(SUN_DAY, SUN_NIGHT, moon);
```

- **Squared**, not linear: a linear ramp turns the sun pale the moment it leaves
  daylight, which is wrong for a capture whose warm frames run well past the
  midpoint.
- Halo alpha tightens with night (`0.62 → 0.38`, `0.30 → 0.16`) so the disc stays
  legible against a dark sky.
- The values are emitted as CSS variables on the control container and every
  element reads them. A second colour literal in the CSS module is a bug.
- Text colours are three roles (`--dn-text`, `-2`, `-3`) plus one hairline
  (`--dn-line`). Over a photograph, more roles read as a dashboard.
- Scrims (240 px top, 400 px bottom) are the only forgiving surface; keep type
  inside their gradient or move the type, never brighten the photo.

