# Failure modes

Every bug in a sequence shows up as one of five pictures: black, white, both,
frozen, or a jump. Diagnose the picture first; the cause follows.

## Diagnose in 60 seconds

1. **Slow the network** (Slow 3G) and scrub. If the problem appears only when
   throttle is on, it is a decode/paint race, not a logic bug.
2. **Watch which `<img>` has `opacity: 1`** while the picture is wrong, in the
   Elements panel. Two visible layers ⇒ double exposure. None ⇒ black or white.
   One visible but wrong ⇒ index mapping.
3. **Check the element's `data-decoded`.** `"1"` on a frame that is still blank ⇒
   `onLoad` fired without `decode()`. Missing ⇒ the gate is working and the
   sequence simply has not caught up.
4. **Repaint flashing** (DevTools ⇒ Rendering) tells you whether the browser is
   painting a layer per frame (fine) or repainting the page background (the white
   flash).

## The five pictures

| Picture | Most likely | Fix |
|---|---|---|
| Black | nothing decoded is opaque; the surface under the stack is dark | see Black flash |
| White | the page behind the stack is light, or an alpha edge | see White flash |
| Both frames | an opacity transition exists, or two layers are on | see Double exposure |
| Frozen while the control moves | promotion is waiting for one exact frame | see Stall |
| Jump at an end | wrap on an open capture, or a gap in the files | see Seams and indices |

## Black flash

`day-night-sequence.md` names two causes. Only one of them can happen here.

| Cause | Applies | Guard |
|---|---|---|
| Frame 42 not decoded before the user scrolls past 41, so the canvas clears for a frame | yes, in any `<img>`/`<canvas>` swap | two cursors + decode gate + painted layer always mounted |
| H.264/H.265 keyframe or B-frame corruption during scrub | no — this is a still sequence | not applicable, and that is part of why it is one |

The condition to design against is **"the painted layer is not yet decoded"**.
The reference makes that unrepresentable:

- `paintedFrame` starts at `START_FRAME` and only ever moves to a node whose
  `dataset.decoded === "1"`;
- the painted node is always included in `layerFrames`, so React never unmounts it
  while it is visible;
- `.frames` and `.page` are `#0e1311`, so even a hypothetical gap reads as night.

If you see black anyway, one of those three was broken — usually a window that
was rewritten as "just the current frame", or a promotion that used `frame`
directly.

## White flash

Two independent causes, and they are often mistaken for each other.

1. **A light surface behind an unloaded or transparent frame.** The default page
   is white. If the container has no dark background and the frame takes 16 ms to
   decode, white shows through between images. Guard: dark background on the page
   *and* the stack, every frame at `opacity: 0` until painted, and no frame ever
   mounted at partial opacity.
2. **Premultiplied vs straight alpha mismatch.** Exporting a straight-alpha PNG
   into a pipeline that expects premultiplied (or the reverse) produces bright
   white fringes, and on a semi-transparent transition a full white frame. Guard:
   export opaque, sRGB, no alpha channel. A photographic capture has no reason to
   carry alpha.

A third, rarer cause: `filter: blur()` or `backdrop-filter` on a layer whose
backing is only partly painted can sample white at the edges. Keep filters off the
frame stack entirely.

## Double exposure

Seen as two facades ghosting, or as a soft "crossfade" through a grey/tan muddle.
Cause: `transition: opacity` on `.frame`, an `animation` on it, or two elements
both at `opacity: 1` (a stale `frameOn`).

Guard:

```css
.frame { opacity: 0; }        /* no transition, ever */
.frameOn { opacity: 1; }
```

with the class derived from exactly one variable (`paintedFrame`). There must be no
second source of "is this the visible frame" anywhere in the render.

Two layers at once is also the black/white flash mechanism in disguise: when both
are partially transparent, whatever is behind them shows through.

## Stall

Symptom: the control (sun, readout, cursor) keeps moving, the photograph does not.

Cause: the engine is waiting for one specific frame to decode before it moves at
all. A correctly built reference does not do that — it promotes the **nearest
decoded** frame, so it steps through whatever landed.

If the whole sequence freezes and never recovers:

- `decode()` never settled (rare, but happens on a corrupt file). `RotationViewer`
  force-paints after `DECODE_STALL_MS = 450`; the reference does not, by design,
  because a missing local frame is a build error, not a network condition.
- `onLoad` fired but `decode()` rejected and nobody retried. The reference leaves
  the frame unpromoted and stays on the last good photo — the sequence pauses,
  the page does not break.
- A `useEffect` dependency restarted the engine on every parent render. Read
  callbacks through refs (`RotationViewer` does this) so an inline prop cannot
  restart preloading.

## Memory

Symptom: the tab grows while scrubbing and eventually crashes on a phone.

Cause: mounting the whole set, or keeping every decoded bitmap in a `Set` that
never clears. 59 frames at 1920 × 1080 RGBA is roughly 490 MB decoded, whatever the
compressed size says.

Guard: `WARM_RADIUS = 2` and `PREFETCH_RADIUS = 4`, both clamped to the set. Prefetch
images are not retained (no array, no ref) — `requestedRef` stores numbers, not
elements.

## Seams and indices

**Jump cut at the loop seam.** Wrapping an open capture (one that does not return
to its start) shows a hard cut from the last pose to the first. `RotationViewer`
solves it with `loopMode: "bounce"`, mirroring the cursor at both ends so every
frame, including the extremes, gets screen time and the turnaround is symmetric.
Use `wrap` only for a closed 360° loop or a day cycle that genuinely returns to
frame 1.

**Wrong frame for a moment.** Three ways to get it:

1. `padStart` width does not match the filenames (3 vs 4 digits) ⇒ 404s that look
   like dropped frames.
2. A gap in the export, patched with an index offset
   (`frame > 159 ? frame + 10`) ⇒ every later frame is right, and every assumption
   about "frame N is N" is wrong.
3. `TOTAL_FRAMES` disagrees with the directory ⇒ `End` lands on a 404 or stops
   short of the last frame.

The validator catches all three. A gap is fixed by renaming the files, not by
teaching the engine arithmetic.

## Flicker only under a fast scrub

Symptom: slow drag is perfect, a flick shows a single stale or blank beat.

Cause: one commit per pointer event. The pointer can report several times per
paint; each commit is another chance to swap layers while one is still decoding.

Guard: the `rafRef` coalescing in `goTo`. If you add a new input (wheel, scroll,
touch), it must call `goTo` too — a handler that writes `setFrame` directly
reintroduces the bug without touching the engine.

## Chrome over an empty viewport

Symptom: the sidebar, title or slider is visible for a beat over nothing.

Cause: the chrome renders on mount, the photograph renders when it decodes.
Guard: `photoReady`, flipped by the painted frame's `decode()` (or its `onError`),
and every overlay reads it:

```tsx
<PropSideBar project="scrapers" show={photoReady} variant="on-dark" />
```

## Reduced motion

`prefers-reduced-motion` must **not** disable the sequence — it is user-driven.
Disable the decorative easing (the sun's transition, an auto-rotate, an intro
pulse). `RotationViewer`'s idle auto-rotation should also stay off, because it is
motion nobody asked for.

## Table of one-line fixes

| Symptom | One-line fix |
|---|---|
| Black between steps | include `paintedFrame` in `layerFrames` |
| White between steps | `background: #0e1311` on `.page` and `.frames` |
| Ghosting | delete `transition` from `.frame` |
| Frozen photo, moving control | promote nearest decoded, not exact |
| Crash on phone | lower `WARM_RADIUS` before anything else |
| Jump at the end | `loopMode="bounce"` |
| Frames 404 | fix pad width / `TOTAL_FRAMES` |
| Flicker on flick | route the new input through `goTo` |
| Chrome before photo | gate on `photoReady` |

