[简体中文](README.md)

# BeatSequencer · Web Beat Sequencer

Arrange a four-track, sixteen-step rhythm loop directly in the page: kick, snare, hi-hat and synth pulse. Toggle steps with a pointer or keyboard, adjust the tempo, and audition locally. Every sound is synthesized on the fly with the browser's built-in Web Audio; no audio files or external requests are loaded.

## Try it

In Swan Studio, **import only the [src](src) folder** and choose [index.tsx](src/index.tsx) as the entry. Or follow the [local development guide](../../docs/develop.en.md), install locked dependencies, and run `node tools/community.mjs preview beat-sequencer` from the repository root, then open `build/beat-sequencer.html`.

1. The demo opens on the "four on the floor" preset, paused. Press Play: the playhead advances and loops while active steps trigger the synthesized kick, snare, hi-hat and pulse.
2. Switch presets or press Clear for an empty grid; an empty grid still moves the playhead without making sound. Steps can be toggled while playing.
3. Drag the tempo slider or focus it and use arrow keys to change between 40 and 240 BPM; the step interval follows immediately.
4. Muting stops audio while keeping the visual playhead. Pressing Play while muted never creates an AudioContext. Unmute and press Play again to restore sound.
5. Check light and dark system themes, `prefers-reduced-motion: reduce`, and an environment without AudioContext.
6. Press Run again in the studio to return to the initial preset, 120 BPM and paused state.

### Keyboard checks

1. Tab into the grid; focus starts on the first step with a visible focus ring.
2. Arrow keys wrap across steps and tracks; Home / End jump to the first / last step of the current row, Ctrl/Cmd + Home / End jump to the first / last cell of the grid.
3. Space or Enter toggles the focused step; pressing ten times returns to the original state without extra callbacks.
4. Press P in the component to play or pause. Holding P, Space or Enter toggles once. Input controls keep their own keyboard behavior.
5. In a 320px studio preview, press End, then move left to the first cell. The focus ring should stay clear of the sticky row header without widening the page. Click another cell, Tab away and Shift+Tab back to verify focus returns to it.

## Use in a page

Keep the relative paths of the three files in [src](src). The component depends only on React; the entry imports [style.css](src/style.css). Neither the component nor the demo makes external requests.

```tsx
import { useState } from 'react'
import { BeatSequencer, type BeatPattern } from './src'

export function Groove() {
  const [pattern, setPattern] = useState<BeatPattern>(
    Array.from({ length: 4 }, (_, r) =>
      Array.from({ length: 16 }, (_, s) => r === 0 && s % 4 === 0)))
  return (
    <BeatSequencer
      pattern={pattern}
      onPatternChange={setPattern}
      bpm={110}
      label="Drum sketch"
    />
  )
}
```

Named exports: `BeatSequencer`, `BeatSequencerProps`, `BeatPattern`, `BeatTrack`, `BeatVoice`, `BEAT_STEPS`, `MIN_BPM`, `MAX_BPM`. The default export `Demo` runs without props and owns the presets, Clear action and local state.

| Prop | Type and contract |
| --- | --- |
| `pattern` | Optional `boolean[][]`, rows follow `tracks`, always 16 columns. Controlled when provided; missing rows or cells are padded as inactive without mutating the input. |
| `defaultPattern` | Optional initial grid for uncontrolled use; empty by default. |
| `tracks` | Optional `BeatTrack[]` with `id`, `name`, `voice` (`kick` / `snare` / `hat` / `pulse`), optional `pitch` (pulse oscillator 40–4000 Hz, clamped) and optional `color` (CSS color). Falls back to four built-in tracks when omitted or empty. |
| `bpm` / `defaultBpm` | Tempo, default 120, clamped to 40–240; non-finite values fall back to 120. |
| `playing` / `defaultPlaying` | Playback state, paused by default. A controlled `playing` value is authoritative. |
| `muted` / `defaultMuted` | Mute state, default `false`. Muting stops sound but keeps the playhead; pressing Play while muted never creates an AudioContext. |
| `disabled` | Optional, default `false`. Disables the grid, transport and tempo, and stops timers and audio immediately. |
| `label` | Optional heading and region name, default "节奏步进器". Use distinct labels for multiple instances. |
| `onPatternChange` | `(next: BeatPattern) => void` after a step toggle, with the full next grid. |
| `onBpmChange` | `(bpm: number) => void` only when the clamped tempo changes. |
| `onPlayingChange` | `(playing: boolean) => void` when the user toggles play or presses P. |
| `onMutedChange` | `(muted: boolean) => void` when the user toggles mute. |

Web Audio starts only on an explicit unmuted play action. The visual indicator still works if AudioContext is unavailable or initialization fails. Pausing, disabling or unmounting clears timers and closes the context. Muting closes the context and keeps the visual indicator running. Changing the speed reuses the active context, stops old nodes and resets the timer. Each instance has independent state.

## Interaction and verification

- The grid exposes `grid` semantics, one row per track, buttons with `aria-pressed` for steps, readable row/column headers and names. Playback state is announced through a single `role="status"` node without interrupting screen readers on every step.
- On touch devices every step and standalone button is at least 44 × 44 CSS px. Narrow widths scroll horizontally inside the component with sticky track labels and visible column numbers, without page-level horizontal overflow.
- All styles are scoped under `.swan-beat-sequencer`; light and dark system themes are supported; focus rings are 2 px and fully visible; reduced-motion disables transitions and scaling.
- Empty grids, empty tracks, extreme BPM, disabled, muted and no-audio environments are all handled; disabled steps never emit callbacks.

Run from the repository root:

```sh
node tools/community.mjs check
node tools/community.mjs compile
node tools/community.mjs preview beat-sequencer
```

Check 320 / 378 / 390 / 768 / 1440 CSS px and 200% zoom in light and dark themes, then import `src/` in the studio and press Run again to confirm the initial state.

## Source and license

Original component, interface and synthesis logic by lmy-0311, MIT license. No third-party audio, images or fonts are included.
