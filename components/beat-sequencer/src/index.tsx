import {
  useEffect, useId, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createBeatAudio, type BeatAudio, type BeatTrack } from './audio'
import './style.css'

export type { BeatTrack, BeatVoice } from './audio'

export type BeatPattern = boolean[][]

export interface BeatSequencerProps {
  /** Controlled 2D grid; rows follow tracks, columns are 16 steps. */
  pattern?: BeatPattern
  /** Initial grid when pattern is not provided. */
  defaultPattern?: BeatPattern
  tracks?: BeatTrack[]
  /** Controlled tempo in BPM, clamped to 40–240. */
  bpm?: number
  defaultBpm?: number
  /** Controlled playback state. */
  playing?: boolean
  defaultPlaying?: boolean
  /** Controlled mute state. Muting stops audio and never creates an AudioContext. */
  muted?: boolean
  defaultMuted?: boolean
  disabled?: boolean
  label?: string
  onPatternChange?: (pattern: BeatPattern) => void
  onBpmChange?: (bpm: number) => void
  onPlayingChange?: (playing: boolean) => void
  onMutedChange?: (muted: boolean) => void
}

export const BEAT_STEPS = 16
export const MIN_BPM = 40
export const MAX_BPM = 240

const MAX_VOICES = 4

const FALLBACK_TRACKS: BeatTrack[] = [
  { id: 'kick', name: '底鼓', voice: 'kick' },
  { id: 'snare', name: '军鼓', voice: 'snare' },
  { id: 'hat', name: '踩镲', voice: 'hat' },
  { id: 'pulse', name: '合成脉冲', voice: 'pulse', pitch: 330 },
]

const clampBpm = (value: number) => {
  if (!Number.isFinite(value)) return 120
  return Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, value)))
}

const emptyRows = (rows: number) =>
  Array.from({ length: rows }, () => Array.from({ length: BEAT_STEPS }, () => false))

function normalizePattern(input: BeatPattern | undefined, rows: number): BeatPattern {
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: BEAT_STEPS }, (_, s) => Boolean(input?.[r]?.[s])))
}

const clonePattern = (pattern: BeatPattern) => pattern.map(row => [...row])

const samePattern = (a: BeatPattern, b: BeatPattern) =>
  a.length === b.length && a.every((row, r) =>
    row.length === b[r]?.length && row.every((cell, s) => cell === b[r][s]))

const patternFrom = (rows: number[][]): BeatPattern =>
  Array.from({ length: 4 }, (_, r) =>
    Array.from({ length: BEAT_STEPS }, (_, s) => rows[r]?.includes(s) ?? false))

const DEMO_PRESETS: { id: string; name: string; pattern: BeatPattern }[] = [
  {
    id: 'four',
    name: '四拍律动',
    pattern: patternFrom([
      [0, 4, 8, 12],
      [4, 12],
      [0, 2, 4, 6, 8, 10, 12, 14],
      [3, 7, 11, 15],
    ]),
  },
  {
    id: 'break',
    name: '碎拍',
    pattern: patternFrom([
      [0, 3, 8, 10, 14],
      [4, 7, 12, 15],
      [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14],
      [2, 6, 11, 13],
    ]),
  },
  {
    id: 'sync',
    name: '切分',
    pattern: patternFrom([
      [0, 6, 10, 12],
      [4, 12, 14],
      [2, 4, 8, 10, 14],
      [4, 8, 12],
    ]),
  },
]

function rowColor(track: BeatTrack, index: number) {
  return track.color || `var(--sbs-track-${(index % MAX_VOICES) + 1})`
}

export function BeatSequencer({
  pattern,
  defaultPattern,
  tracks,
  bpm,
  defaultBpm = 120,
  playing,
  defaultPlaying = false,
  muted,
  defaultMuted = false,
  disabled = false,
  label = '节奏步进器',
  onPatternChange,
  onBpmChange,
  onPlayingChange,
  onMutedChange,
}: BeatSequencerProps) {
  const tracksData = tracks && tracks.length ? tracks : FALLBACK_TRACKS
  const rows = tracksData.length

  const [innerPattern, setInnerPattern] = useState<BeatPattern>(() =>
    normalizePattern(defaultPattern ?? emptyRows(tracksData.length), tracksData.length))
  const [innerBpm, setInnerBpm] = useState(() => clampBpm(defaultBpm))
  const [innerPlaying, setInnerPlaying] = useState(defaultPlaying)
  const [innerMuted, setInnerMuted] = useState(defaultMuted)

  const patternData = normalizePattern(pattern ?? innerPattern, rows)
  const bpmValue = clampBpm(bpm ?? innerBpm)
  const isPlaying = playing ?? innerPlaying
  const mutedValue = muted ?? innerMuted

  const [playhead, setPlayhead] = useState(-1)
  const [focusAt, setFocusAt] = useState({ track: 0, step: 0 })

  const audioRef = useRef<BeatAudio | null>(null)
  const stepRef = useRef(-1)
  const cellRefs = useRef<Array<Array<HTMLButtonElement | null>>>([])
  const patternRef = useRef(patternData)
  const tracksRef = useRef(tracksData)
  const mutedRef = useRef(mutedValue)

  patternRef.current = patternData
  tracksRef.current = tracksData
  mutedRef.current = mutedValue

  const hintId = useId()
  const bpmId = useId()

  function releaseAudio() {
    const audio = audioRef.current
    audioRef.current = null
    audio?.close()
  }

  useEffect(() => releaseAudio, [])

  useEffect(() => {
    if (!isPlaying || disabled) {
      stepRef.current = -1
      setPlayhead(-1)
      releaseAudio()
      return
    }
    const stepMs = Math.max(30, 60000 / bpmValue / 4)
    let interval = 0
    const advance = () => {
      const next = (stepRef.current + 1) % BEAT_STEPS
      stepRef.current = next
      setPlayhead(next)
      const audio = audioRef.current
      if (!audio || mutedRef.current) return
      const current = patternRef.current
      const list = tracksRef.current
      for (let t = 0; t < list.length; t++) {
        if (current[t]?.[next]) audio.trigger(list[t])
      }
    }
    const start = window.setTimeout(() => {
      advance()
      interval = window.setInterval(advance, stepMs)
    }, 0)
    return () => {
      window.clearTimeout(start)
      window.clearInterval(interval)
      stepRef.current = -1
      setPlayhead(-1)
      audioRef.current?.stopAll()
    }
  }, [isPlaying, disabled, bpmValue])

  useEffect(() => {
    if (mutedValue) releaseAudio()
  }, [mutedValue])

  function ensureAudio() {
    if (!audioRef.current) audioRef.current = createBeatAudio()
    return audioRef.current.ensure()
  }

  function applyPlaying(next: boolean) {
    if (disabled || next === isPlaying) return
    if (next && !mutedValue) ensureAudio()
    if (!next) audioRef.current?.stopAll()
    if (playing === undefined) setInnerPlaying(next)
    onPlayingChange?.(next)
  }

  function applyMuted(next: boolean) {
    if (disabled || next === mutedValue) return
    if (next) audioRef.current?.stopAll()
    if (muted === undefined) setInnerMuted(next)
    onMutedChange?.(next)
  }

  function applyBpm(next: number) {
    if (disabled) return
    const value = clampBpm(next)
    if (value === bpmValue) return
    if (bpm === undefined) setInnerBpm(value)
    onBpmChange?.(value)
  }

  function toggleStep(trackIndex: number, stepIndex: number) {
    if (disabled) return
    const next = patternData.map((row, r) =>
      r === trackIndex ? row.map((cell, s) => s === stepIndex ? !cell : cell) : [...row])
    if (pattern === undefined) setInnerPattern(next)
    onPatternChange?.(next)
  }

  function focusCell(trackIndex: number, stepIndex: number) {
    const nextTrack = ((trackIndex % rows) + rows) % rows
    const nextStep = ((stepIndex % BEAT_STEPS) + BEAT_STEPS) % BEAT_STEPS
    const cell = cellRefs.current[nextTrack]?.[nextStep]
    cell?.focus({ preventScroll: true })
    // Native focus scrolling can place the target under the sticky track name.
    cell?.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' })
  }

  function onCellKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, trackIndex: number, stepIndex: number) {
    if (disabled) return
    const { key } = event
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault()
      if (key === 'ArrowLeft') focusCell(trackIndex, stepIndex - 1)
      else if (key === 'ArrowRight') focusCell(trackIndex, stepIndex + 1)
      else if (key === 'ArrowUp') focusCell(trackIndex - 1, stepIndex)
      else focusCell(trackIndex + 1, stepIndex)
      return
    }
    if (key === 'Home' || key === 'End') {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        focusCell(key === 'Home' ? 0 : rows - 1, key === 'Home' ? 0 : BEAT_STEPS - 1)
      } else {
        focusCell(trackIndex, key === 'Home' ? 0 : BEAT_STEPS - 1)
      }
      return
    }
    if (key === ' ' || key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) toggleStep(trackIndex, stepIndex)
    }
  }

  function onRootKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLButtonElement) {
      event.preventDefault()
      return
    }
    if (event.key !== 'p' && event.key !== 'P') return
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
    event.preventDefault()
    if (!event.repeat) applyPlaying(!isPlaying)
  }

  const tabTrack = Math.min(focusAt.track, rows - 1)

  return (
    <div
      className="swan-beat-sequencer"
      role="region"
      aria-label={label}
      aria-describedby={hintId}
      data-playing={isPlaying ? 'true' : 'false'}
      data-muted={mutedValue ? 'true' : 'false'}
      data-disabled={disabled ? 'true' : 'false'}
      onKeyDown={onRootKeyDown}
    >
      <div className="sbs-panel">
        <div className="sbs-head">
          <div className="sbs-heading">
            <h3 className="sbs-title">{label}</h3>
            <p className="sbs-sub">{rows} 轨 × {BEAT_STEPS} 步</p>
          </div>
          <div className="sbs-transport">
            <button
              type="button"
              className="sbs-btn sbs-play"
              aria-pressed={isPlaying}
              aria-keyshortcuts="P"
              disabled={disabled}
              onClick={() => applyPlaying(!isPlaying)}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
                <path d={isPlaying ? 'M5 4h4v12H5zm6 0h4v12h-4z' : 'M6 3.5 16 10 6 16.5z'} />
              </svg>
              <span>{isPlaying ? '暂停' : '播放'}</span>
            </button>
            <button
              type="button"
              className="sbs-btn sbs-mute"
              aria-pressed={mutedValue}
              disabled={disabled}
              onClick={() => applyMuted(!mutedValue)}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
                <path d="M3 7.5h3L10 4v12l-4-3.5H3z" />
                {mutedValue
                  ? <path d="m13 7 4 6m0-6-4 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  : <path d="M13 7.2a4 4 0 0 1 0 5.6M15.4 5a7 7 0 0 1 0 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
              </svg>
              <span>{mutedValue ? '取消静音' : '静音'}</span>
            </button>
          </div>
        </div>

        <div className="sbs-controls">
          <label className="sbs-bpm" htmlFor={bpmId}>
            <span>速度</span>
            <input
              id={bpmId}
              type="range"
              min={MIN_BPM}
              max={MAX_BPM}
              step={1}
              value={bpmValue}
              disabled={disabled}
              aria-valuetext={`${bpmValue} BPM`}
              onChange={event => applyBpm(event.currentTarget.valueAsNumber)}
            />
            <output htmlFor={bpmId}>{bpmValue} BPM</output>
          </label>
          <span className="sbs-beat" aria-hidden="true">
            {isPlaying && !disabled && playhead >= 0 ? `第 ${playhead + 1} / ${BEAT_STEPS} 步` : `共 ${tracksData.length * BEAT_STEPS} 格`}
          </span>
          <span className="sbs-state" role="status">
            {disabled ? '已禁用' : mutedValue ? '静音中' : isPlaying ? '播放中' : '已暂停'}
          </span>
        </div>

        <div className="sbs-scroll" role="grid" aria-label={`${label}节拍网格`}>
          <div className="sbs-grid">
            <div className="sbs-row sbs-row-head" role="row">
              <span className="sbs-corner" role="columnheader" aria-label="音轨">音轨</span>
              {Array.from({ length: BEAT_STEPS }, (_, step) => (
                <span
                  key={step}
                  role="columnheader"
                  className={`sbs-col ${step === playhead ? 'is-playhead' : ''}`}
                  aria-label={`第 ${step + 1} 拍`}
                >
                  {step + 1}
                </span>
              ))}
            </div>
            {tracksData.map((track, trackIndex) => (
              <div
                key={`${track.id}-${trackIndex}`}
                className={`sbs-row ${trackIndex === focusAt.track ? 'is-focus-row' : ''}`}
                role="row"
                style={{ '--sbs-track-color': rowColor(track, trackIndex) } as CSSProperties}
              >
                <div className="sbs-track" role="rowheader">
                  <span className="sbs-swatch" aria-hidden="true" />
                  <span className="sbs-track-name">{track.name}</span>
                </div>
                {patternData[trackIndex].map((active, stepIndex) => {
                  const tabbable = trackIndex === tabTrack && stepIndex === focusAt.step
                  return (
                    <div
                      key={stepIndex}
                      role="gridcell"
                      className={`sbs-cellwrap ${stepIndex === playhead ? 'is-playhead' : ''}`}
                    >
                      <button
                        type="button"
                        ref={node => {
                          if (!cellRefs.current[trackIndex]) cellRefs.current[trackIndex] = []
                          cellRefs.current[trackIndex][stepIndex] = node
                        }}
                        className={`sbs-cell ${active ? 'is-on' : ''}`}
                        tabIndex={tabbable ? 0 : -1}
                        disabled={disabled}
                        aria-pressed={active}
                        aria-label={`${track.name} 第 ${stepIndex + 1} 拍`}
                        onFocus={() => setFocusAt({ track: trackIndex, step: stepIndex })}
                        onClick={() => {
                          setFocusAt({ track: trackIndex, step: stepIndex })
                          toggleStep(trackIndex, stepIndex)
                        }}
                        onKeyDown={event => onCellKeyDown(event, trackIndex, stepIndex)}
                      >
                        <span className="sbs-cell-mark" aria-hidden="true" />
                      </button>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </div>

        <p id={hintId} className="sbs-hint">方向键移动 · 空格 / 回车切换 · Home / End 到行首行尾 · P 播放 / 暂停</p>
      </div>
    </div>
  )
}

export default function Demo() {
  const [pattern, setPattern] = useState<BeatPattern>(() => clonePattern(DEMO_PRESETS[0].pattern))
  const [bpm, setBpm] = useState(120)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)

  return (
    <main className="swan-beat-sequencer sbs-demo">
      <div className="sbs-demo-bar">
        <div className="sbs-presets" role="group" aria-label="预设节奏">
          {DEMO_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              className="sbs-chip"
              aria-pressed={samePattern(pattern, preset.pattern)}
              onClick={() => setPattern(clonePattern(preset.pattern))}
            >
              {preset.name}
            </button>
          ))}
          <button
            type="button"
            className="sbs-chip"
            onClick={() => setPattern(emptyRows(4))}
          >
            清空
          </button>
        </div>
      </div>
      <BeatSequencer
        pattern={pattern}
        onPatternChange={setPattern}
        bpm={bpm}
        onBpmChange={setBpm}
        playing={playing}
        onPlayingChange={setPlaying}
        muted={muted}
        onMutedChange={setMuted}
      />
    </main>
  )
}
