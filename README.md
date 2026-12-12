# img-sequence

An agent skill for **frame sequences you scrub** — day-to-night captures, 360
turntables, construction timelapses, scroll-driven sequences. The contract is one
sentence: *the viewport is never empty*. A step is an opacity flip between two
bitmaps that are already decoded and already in the DOM.

Get that wrong once and the screen flashes: black while a frame decodes, white
while the page shows through, or both frames ghosting into a double exposure.
Get it right and 59 photographs read as one continuous hour.

## What is inside

```
img-sequence/
├── SKILL.md                  the skill itself — read this first
├── LICENSE                   MIT
├── references/
│   ├── engine.md             two cursors, promotion rule, mount window, rAF, variants
│   ├── assets.md             naming, padding, byte budgets, export, caching
│   ├── failure-modes.md      black flash, white flash, alpha, seams, stalls
│   └── interaction.md        rail, drag, keys, a11y, chrome column, colour
└── scripts/
    └── verify-sequence.mjs   zero-dependency sequence validator
```

Reference implementation: `src/app/scrapers/day-night/` — one fixed view, 59 PNG
frames, a hairline with the sun on it. Sibling variants:
`src/components/DayNightViewer.tsx` (165 frames, hold-to-play) and
`src/components/RotationViewer.tsx` (36 frames, drag momentum, wrap/bounce).

## Install

A skill is a folder containing `SKILL.md`. Copy the whole `img-sequence` folder
into the skills directory your agent reads.

### Google Antigravity

| Location | Scope |
|---|---|
| `<workspace-root>/.agents/skills/img-sequence/` | workspace, committed with the repo |
| `~/.gemini/config/skills/img-sequence/` | global, all workspaces |
| `~/.gemini/antigravity/skills/img-sequence/` | legacy global path, still read by the IDE |

**Windows PowerShell**, from the repository root:

```powershell
# workspace — travels with this repo
New-Item -ItemType Directory -Force ".\.agents\skills\img-sequence" | Out-Null
Copy-Item -Recurse -Force ".\skills\img-sequence\*" ".\.agents\skills\img-sequence\"

# or global — available in every workspace
New-Item -ItemType Directory -Force "$HOME\.gemini\config\skills\img-sequence" | Out-Null
Copy-Item -Recurse -Force ".\skills\img-sequence\*" "$HOME\.gemini\config\skills\img-sequence\"
```

**macOS / Linux:**

```bash
mkdir -p .agents/skills/img-sequence
cp -R skills/img-sequence/. .agents/skills/img-sequence/
```

Then `/skills reload` in the Antigravity CLI, or start a new conversation, and
check **Customizations** in the agent side panel.

### Claude Code

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\skills\img-sequence" | Out-Null
Copy-Item -Recurse -Force ".\skills\img-sequence\*" "$HOME\.claude\skills\img-sequence\"
```

or project-scoped: `.claude/skills/img-sequence/`.

### Any other agent

Point it at `SKILL.md`. There is nothing to build, install or compile.

## Use

Invoke it by name — the folder name becomes the slash command:

```
/img-sequence add a construction sequence from public/capture/frames
```

or describe the task:

> Use the img-sequence skill to fix the white flash on `/scrapers/day-night`
> when the page loads on a slow connection.

Prompts it is built for:

| Goal | Prompt |
|---|---|
| New sequence | "Add a day-to-night sequence for Oakheaven from these 48 frames" |
| New scrub surface | "Wire the scroll position to the frames, with the rail hidden on phones" |
| Flash bug | "A white frame appears between steps on a throttled connection" |
| Ghosting | "Both photographs are visible for a moment when I drag fast" |
| Freeze | "The sun moves but the photo stops on one frame while it catches up" |
| Weight | "This 98 MB PNG set is too heavy — convert it and keep it smooth" |
| Seam | "There is a jump cut when the turntable loops" |
| Audit | "Check whether our sequence can flash before we ship it" |

## Validate

```powershell
node skills/img-sequence/scripts/verify-sequence.mjs
node skills/img-sequence/scripts/verify-sequence.mjs --route src/app/scrapers/day-night

# clone of this repo, pointed at a project elsewhere
node scripts/verify-sequence.mjs --root ../my-app --route src/app/scrapers/day-night
```

It reads the stage component, the CSS module and the real frame directory, with
no dependencies, and checks:

- `TOTAL_FRAMES` / `FRAME_DIR` / `START_FRAME` / `WARM_RADIUS` / `PREFETCH_RADIUS`
  parse;
- the directory holds **exactly** `TOTAL_FRAMES` files, contiguous from 1, one
  extension, padding matching `padStart`;
- every frame shares one pixel size (read from the PNG/JPEG/WebP header);
- `PHASES` is strictly increasing and spans frame 1 to `TOTAL_FRAMES`;
- the stack and page surfaces are dark (the white-flash guard);
- `.frame` is `cover` at `opacity: 0` with **no** opacity transition (the
  double-exposure guard);
- the decode gate (`dataset.decoded`, `decode()`), two cursors, rAF coalescing,
  mounted painted layer, pointer capture, slider semantics and reduced motion all
  exist.

Exit code 1 means the sequence can flash. The report names the failing invariant.

## License

MIT. See [LICENSE](LICENSE).
