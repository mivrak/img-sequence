# The sequence engine

One photograph, N times. The engine exists to answer a single question on every
animation frame: **which decoded bitmap should be visible right now?**

## Two cursors

| Cursor | Lives in | Moves when | Meaning |
|---|---|---|---|
| `frame` | React state + `frameRef` | every committed rAF | the day the reader asked for |
| `paintedFrame` | React state only | when a decoded layer is closer to `frame` | the one layer at `opacity: 1` |

`frameRef` is written **synchronously** inside `goTo()` so keyboard strides and
drag maths never read a stale render. `paintedFrame` is written only by
`promoteDecodedLayer`, and only ever to a frame whose `<img>` has said it
decoded.

Why not one cursor: if the visible frame follows the request directly, the
request will eventually name a frame that is not decoded yet. The browser has
nothing to paint for it, so it paints what is behind the stack — black if the
canvas was cleared, white if the page is light. Two cursors make that state
impossible to represent.

## `goTo` — the only entrance

```ts
const goTo = useCallback(
  (next: number) => {
    const clamped = clampFrame(next);      // round, clamp to 1..TOTAL_FRAMES
    frameRef.current = clamped;            // synchronous truth
    if (clamped === queuedFrameRef.current) return;
    queuedFrameRef.current = clamped;
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(commitQueuedFrame);
    }
  },
  [commitQueuedFrame]
);
```

- `clampFrame` rounds, so a fractional position (rail ratio, drag delta, eased
  cursor) becomes exactly one frame index.
- The early return on an unchanged queue keeps a pointer that reports the same
  pixel from scheduling work.
- `rafRef.current === null` is the coalescing guard: however many events arrive
  before the next paint, exactly one commit runs.
- Cleanup cancels the pending rAF on unmount, so a queued frame cannot land after
  the route has gone.

```ts
useEffect(() => () => {
  if (rafRef.current !== null) {
    window.cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }
}, []);
```

## `commitQueuedFrame` — one commit, two effects

```ts
const commitQueuedFrame = useCallback(() => {
  rafRef.current = null;
  const next = queuedFrameRef.current;
  setFrame((previous) => (previous === next ? previous : next));
  promoteDecodedLayer(next);
}, [promoteDecodedLayer]);
```

`setFrame` changes which layers are mounted. `promoteDecodedLayer` changes which
mounted layer is opaque. They are separate on purpose: the window can move ahead
of the paint, and the paint catches up as decodes land.

## `promoteDecodedLayer` — the heart

```ts
const decoded: number[] = [];
for (const node of stack.querySelectorAll<HTMLImageElement>("img[data-frame]")) {
  if (node.dataset.decoded === "1") decoded.push(Number(node.dataset.frame));
}

setPaintedFrame((previous) => {
  let best = previous;
  let bestDistance = Math.abs(previous - wanted);
  for (const candidate of decoded) {
    const distance = Math.abs(candidate - wanted);
    if (distance >= bestDistance) continue;
    best = candidate;
    bestDistance = distance;
  }
  return best;
});
```

Three properties, each load-bearing:

1. **Never undecoded.** Only nodes carrying `data-decoded="1"` are candidates.
2. **Never backwards.** `distance >= bestDistance` rejects anything no closer than
   what is already up, so a late-arriving decode cannot drag the image away from
   the hand.
3. **Nearest, not exact.** After a fast scrub the exact frame may still be
   decoding; promoting the nearest decoded one shows a dense timelapse through
   whatever has landed instead of freezing on one frame while the control runs on.

The snapshot is taken before the state updater, and the updater is a pure choice
between numbers — no DOM reads inside `setState`, which keeps React's strict-mode
double invocation harmless.

Called from exactly two moments: a commit (`frame` moved) and a decode landing
(`onLoad` resolved). Those are the only two events that can change the answer.

## Decode marking — on the element, never in a set

```tsx
onLoad={(event) => {
  const image = event.currentTarget;
  const settle = () => {
    if (image.dataset.decoded === "1") return;
    image.dataset.decoded = "1";
    promoteDecodedLayer(frameRef.current);
  };
  if (typeof image.decode === "function") {
    image.decode().then(settle, () => {
      /* a frame that will not decode is never promoted */
    });
  } else {
    settle();
  }
}}
```

- `onLoad` alone is not enough: the bytes are in, the bitmap may not be.
  `decode()` resolves when the frame is paint-ready.
- The flag is written on the node, so it cannot outlive it. A remount starts from
  "not yet decoded" automatically.
- A rejection leaves the flag unset: the current photograph stays up and the
  sequence simply pauses on it. That is the designed failure, not a bug.
- `onError` on the painted frame flips `photoReady`, so the chrome can still
  arrive when a frame is permanently missing.

## The mounted window

```ts
addWindow(paintedFrame, 0);       // the bitmap currently on screen
addWindow(frame, WARM_RADIUS);    // the sun and its neighbours
```

`layerFrames` is a memoised, sorted `number[]` keyed by frame number. React keeps
any `<img>` whose key is still present, so a one-frame step mounts one node and
leaves one node — the painted node never unmounts and no surviving node reloads.

Cost of the window, for a 1920 × 1080 capture:

| Layers | Decoded RGBA (approx.) | Note |
|---|---|---|
| 5 (`WARM_RADIUS = 2`) | ~41 MB | the shipped choice |
| 9 (`WARM_RADIUS = 4`) | ~75 MB | only for a very cheap decode |
| 59 (whole set) | ~490 MB | tab-level memory pressure |

`WARM_RADIUS` is the one number to tune per device class. Bigger is smoother on a
fast scrub; smaller survives a low-end phone.

## The warm ladder (transport, not paint)

```ts
const image = new window.Image();
image.decoding = "async";
image.fetchPriority = "low";     // never compete with the visible photo
image.src = frameUrl(target);
```

Deduped with a `Set` of already-requested indices. Order:

1. **After `photoReady`** — nothing runs before the first frame is on screen.
2. The named `PHASES` frames.
3. After 400 ms, a lattice every 5th frame plus the last one.
4. A tight radius (`PREFETCH_RADIUS = 4`) around the current frame, refilled on
   every move.

The warmer holds no reference to the image and never paints. A warmed frame still
has to be decoded by its own DOM element before it can be shown, which is what
stops the warmer from ever making the viewport lie.

## `<img>` vs `<canvas>`

Both work; this repo uses `<img>` layers and should keep doing so:

- the browser's HTTP cache is the sequence cache;
- `decode()` is per element, so readiness is exact;
- each frame is a compositor layer, so a step is an opacity flip with no paint;
- no `getContext` state, no manual `drawImage`, no canvas clearing between frames
  (the black-flash cause named in `day-night-sequence.md`).

A `<canvas>` is only worth it when frames must be transformed per-pixel (tone
mapping, exposure ramps, masks). If you do use one: keep an offscreen canvas, draw
the incoming frame into it, and only `drawImage` to the visible canvas once the
source has decoded — never clear first.

## Variant matrix

The three sequences in this repo share the contract and differ in control:

| | `DayNightStage` | `DayNightViewer` | `RotationViewer` |
|---|---|---|---|
| Files | 59 PNG, 97.8 MB | 165 JPG, 61.9 MB | 36 WebP, 20.5 MB |
| Index | `0001.png`, pad 4 | `ezgif-frame-001.jpg`, pad 3 | `0001.webp`, pad 4 |
| Input | rail, drag, keys | hold to play, drag | drag, tap, hold, idle |
| Cursor | integer frame | fractional (`+0.7`/frame, `2.5` step) | continuous float + momentum |
| Gate | `dataset.decoded` + `decode()` | `onLoad` only | decoded `Set` + pending + watchdog |
| Window | painted + ±2 | current ±2 + criticals | current ±1 + target ±3 + interleaved |
| Loop | none (clamped) | wraps to 1 while held | `wrap` or `bounce` |
| Extra | sun ramp, phases | critical-frames-first preload | hotspots, ambient backdrop |

**`DayNightViewer`** is the "small enough to hold" variant: it preloads every frame
(eight at a time) and only then declares itself ready. Use it when the set is
cheap and the interaction is play/pause, not scrub. Its weaknesses are exactly
what this skill forbids elsewhere: inline styles, `onLoad` without `decode()`, and
a filename offset (`frame > 159 ? frame + 10`) that hides a gap in the export.

**`RotationViewer`** is the rotation variant. It drives a **continuous** cursor
(`positionRef`, fractional) through exponential easing and momentum, then resolves
it to an index:

```ts
// bounce: mirror at both ends so an open capture never shows a jump cut
const span = totalFrames - 1;
const period = span * 2;
let m = (position - 1) % period;
if (m < 0) m += period;
const offset = m <= span ? m : period - m;
return Math.min(totalFrames, Math.round(offset) + 1);
```

It also adds the escape hatch this skill's reference does not need: a pending frame
that never decodes is force-painted after `DECODE_STALL_MS = 450`, so the sequence
cannot freeze forever. Take that watchdog when the set is fetched lazily and a
missing frame is plausible; keep the reference's "pause on the last good frame"
when the set is a local capture that must be complete.

## Scrolling instead of dragging

For scrollytelling, the engine does not change — only the input:

```ts
onScroll -> progress = scrollTop / (scrollHeight - innerHeight)
         -> goTo(1 + progress * (TOTAL_FRAMES - 1))
```

- Keep the rAF commit; scroll fires faster than paint and is the classic place to
  reintroduce flicker.
- Map **absolute progress**, not velocity, for a timeline. Velocity mapping
  (`delta * gain`) is only for a turntable that should feel like a wheel, and it
  needs the momentum clamp `RotationViewer` uses.
- Do not pin with `position: fixed` plus a transformed spacer and then also
  animate opacity: one layer of motion is enough, and the compositor already has
  the frames.
- If the sequence is the whole page, a fixed stage + a tall invisible scroller is
  the simplest structure — it is the same instrument with the rail replaced by
  scroll position.


