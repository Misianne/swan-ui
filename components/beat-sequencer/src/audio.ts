export type BeatVoice = 'kick' | 'snare' | 'hat' | 'pulse'

export type BeatTrack = {
  id: string
  name: string
  voice: BeatVoice
  /** Oscillator frequency in Hz for pulse voices. Clamped to 40–4000. */
  pitch?: number
  /** Optional CSS color for the track swatch and active cells. */
  color?: string
}

type AudioContextCtor = typeof AudioContext

export type BeatAudio = {
  /** Create or resume the AudioContext. Only call this from a user gesture. */
  ensure: () => AudioContext | null
  trigger: (track: BeatTrack) => void
  stopAll: () => void
  close: () => void
}

const voiceOf = (track: BeatTrack): BeatVoice =>
  track.voice === 'kick' || track.voice === 'snare' || track.voice === 'hat' || track.voice === 'pulse'
    ? track.voice
    : 'pulse'

const pitchOf = (track: BeatTrack) => {
  const value = track.pitch
  if (typeof value !== 'number' || !Number.isFinite(value)) return 440
  return Math.min(4000, Math.max(40, value))
}

function contextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const candidate = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
  return typeof candidate === 'function' ? candidate : null
}

export function createBeatAudio(): BeatAudio {
  let ctx: AudioContext | null = null
  let failed = false
  let noise: AudioBuffer | null = null
  const live = new Set<AudioScheduledSourceNode>()

  function ensure() {
    if (ctx || failed) return ctx
    const Ctor = contextCtor()
    if (!Ctor) {
      failed = true
      return null
    }
    try {
      ctx = new Ctor()
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    } catch {
      ctx = null
      failed = true
      return null
    }
    return ctx
  }

  function noiseBuffer(ac: AudioContext) {
    if (noise) return noise
    const length = Math.floor(ac.sampleRate * 0.2)
    const buffer = ac.createBuffer(1, length, ac.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    noise = buffer
    return buffer
  }

  function track(node: AudioScheduledSourceNode, nodes: AudioNode[]) {
    live.add(node)
    const release = () => {
      live.delete(node)
      for (const item of nodes) {
        try { item.disconnect() } catch { /* already disconnected */ }
      }
    }
    node.addEventListener('ended', release, { once: true })
  }

  function envelope(ac: AudioContext, peak: number, start: number, decay: number) {
    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + decay)
    gain.connect(ac.destination)
    return gain
  }

  function trigger(trackInfo: BeatTrack) {
    const ac = ctx
    if (!ac || ac.state === 'closed') return
    if (ac.state === 'suspended') void ac.resume().catch(() => {})
    const voice = voiceOf(trackInfo)
    const now = ac.currentTime + 0.012

    try {
      if (voice === 'kick') {
        const osc = ac.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(160, now)
        osc.frequency.exponentialRampToValueAtTime(46, now + 0.13)
        const gain = envelope(ac, 0.85, now, 0.24)
        osc.connect(gain)
        track(osc, [osc, gain])
        osc.start(now)
        osc.stop(now + 0.26)
        return
      }
      if (voice === 'snare') {
        const src = ac.createBufferSource()
        src.buffer = noiseBuffer(ac)
        const band = ac.createBiquadFilter()
        band.type = 'bandpass'
        band.frequency.value = 1800
        band.Q.value = 0.8
        const gain = envelope(ac, 0.42, now, 0.2)
        src.connect(band)
        band.connect(gain)
        track(src, [src, band, gain])
        src.start(now)
        src.stop(now + 0.22)
        return
      }
      if (voice === 'hat') {
        const src = ac.createBufferSource()
        src.buffer = noiseBuffer(ac)
        const high = ac.createBiquadFilter()
        high.type = 'highpass'
        high.frequency.value = 7200
        const gain = envelope(ac, 0.22, now, 0.06)
        src.connect(high)
        high.connect(gain)
        track(src, [src, high, gain])
        src.start(now)
        src.stop(now + 0.08)
        return
      }
      const osc = ac.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(pitchOf(trackInfo), now)
      const gain = envelope(ac, 0.3, now, 0.17)
      osc.connect(gain)
      track(osc, [osc, gain])
      osc.start(now)
      osc.stop(now + 0.19)
    } catch {
      // A restricted audio environment should never stop the visual sequencer.
    }
  }

  function stopAll() {
    for (const node of live) {
      try { node.stop() } catch { /* not started or already stopped */ }
      try { node.disconnect() } catch { /* already disconnected */ }
    }
    live.clear()
  }

  function close() {
    stopAll()
    const ac = ctx
    ctx = null
    noise = null
    if (ac && ac.state !== 'closed') {
      try { void ac.close().catch(() => {}) } catch { /* already closed */ }
    }
  }

  return { ensure, trigger, stopAll, close }
}
