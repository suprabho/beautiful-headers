// The Aura engine: draws a background straight to a canvas with WebGL2, with
// no React or three.js. Only the liquid background is ported so far.
//
// The noise is what costs time, and it is soft, so it is drawn at no more than
// one pixel per CSS pixel (less under a blur). Only the glass is drawn at the
// display's own density. Without glass the canvas itself is kept small and the
// browser scales it up.
//
//   plain         gradient -> canvas
//   glass         gradient -> glass -> canvas
//   blur          gradient -> blur x -> blur y -> canvas
//   glass + blur  gradient -> glass -> blur x -> blur y -> canvas

import { createProgram, createTarget, deleteTarget, type Program, type Target } from './gl'
import { BLUR_FRAG, BLUR_TAPS, FULLSCREEN_VERT, GLASS_FRAG, LIQUID_FRAG } from './shaders'
import { glassUniforms, gradeUniforms, gradientUniforms, type EffectsConfig, type GradientConfig } from './liquid'

const MAX_DENSITY = 2
/** Blur radius (sigma) to aim for in buffer pixels: small, but wide enough to scale up smoothly. */
const BLUR_SIGMA = 4
/** Longest animation step, so returning to a hidden tab does not jump. */
const MAX_DELTA = 0.1

type AudioBand = 'bass' | 'mid' | 'treble' | 'amplitude'

/** Live levels plus the parameters each one drives (src/audio). */
export interface AudioInput {
  data: Record<AudioBand, number> & { isActive: boolean }
  mappings: { param: string; band: string; weight: number }[]
}

export interface EngineOptions {
  canvas: HTMLCanvasElement
  audio?: AudioInput
  /** Called if the shaders can't be built after a lost context comes back. */
  onError?: (error: Error) => void
}

export interface EngineInput {
  gradient: GradientConfig
  effects: EffectsConfig
  /** Strength of the pointer's pull; 0 turns it off. */
  mouseIntensity: number
}

export interface Engine {
  setInput(input: EngineInput): void
  /** Pointer position, 0..1 from the top left. */
  setPointer(x: number, y: number): void
  setPaused(paused: boolean): void
  /** Size of the box the canvas fills, in CSS pixels. */
  resize(width: number, height: number): void
  /** Draw one frame at a fixed time in seconds, for captures and tests. */
  renderAt(time: number): void
  destroy(): void
}

interface Resources {
  liquid: Program
  glass: Program | null
  blur: Program | null
  base: Target | null
  glassTarget: Target | null
  blurTarget: Target | null
}

/** Normalised Gaussian, folded into one centre tap and pairs of neighbouring pixels. */
function blurKernel(sigma: number, taps: number) {
  const gauss = (x: number) => Math.exp((-0.5 * x * x) / (sigma * sigma))
  const offsets = [0]
  const weights = [1]
  let total = 1
  for (let i = 1; i < taps; i++) {
    const near = gauss(2 * i - 1)
    const far = gauss(2 * i)
    const weight = near + far
    offsets.push(weight > 0 ? 2 * i - 1 + far / weight : 0)
    weights.push(weight)
    total += 2 * weight
  }
  return { offsets, weights: weights.map((w) => w / total) }
}

/** Throws if WebGL2 is missing or the shaders don't build. */
export function createEngine({ canvas, audio, onError }: EngineOptions): Engine {
  const context = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    // Captures read the canvas between frames.
    preserveDrawingBuffer: true,
  })
  if (!context) throw new Error('Aura engine: WebGL2 is not available')
  const gl = context

  let input: EngineInput = { gradient: {}, effects: {}, mouseIntensity: 0 }
  let size = { width: 0, height: 0 }
  let time = 0
  let last = 0
  let raf = 0
  let paused = false
  let destroyed = false
  let lost = false
  let stale = true
  const mouse = { x: 0.5, y: 0.5 }
  const target = { x: 0.5, y: 0.5 }

  const createResources = (): Resources => ({
    liquid: createProgram(gl, FULLSCREEN_VERT, LIQUID_FRAG),
    glass: null,
    blur: null,
    base: null,
    glassTarget: null,
    blurTarget: null,
  })
  let res = createResources()

  const glassOn = () => input.effects.flutedGlass?.enabled ?? false
  const blurSigma = () => Math.max(input.effects.blur ?? 0, 0)

  /** Size the canvas and buffers, and upload everything that isn't per-frame. */
  const configure = () => {
    stale = false
    const glass = glassOn()
    const sigma = blurSigma()
    const device = Math.min(window.devicePixelRatio || 1, MAX_DENSITY)
    const base = Math.min(device, 1)
    const px = (density: number): [number, number] => [
      Math.max(1, Math.round(size.width * density)),
      Math.max(1, Math.round(size.height * density)),
    ]

    const blurDensity = sigma > 0 ? Math.min(base, BLUR_SIGMA / sigma) : base
    const [width, height] = px(sigma > 0 ? blurDensity : glass ? device : base)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height

    deleteTarget(gl, res.base)
    deleteTarget(gl, res.glassTarget)
    deleteTarget(gl, res.blurTarget)
    // Under a blur, twice its density is enough to keep the noise from flickering.
    res.base = glass || sigma > 0 ? createTarget(gl, ...px(sigma > 0 && !glass ? Math.min(base, blurDensity * 2) : base)) : null
    // The slices can be finer than a CSS pixel, and a light blur still shows them:
    // draw them at full density, then average them down to the blur buffer.
    res.glassTarget = glass && sigma > 0 ? createTarget(gl, ...px(sigma < BLUR_SIGMA ? device : base), true) : null
    res.blurTarget = sigma > 0 ? createTarget(gl, width, height) : null

    const setAll = (program: Program, uniforms: ReturnType<typeof gradeUniforms>) => {
      for (const name in uniforms) program.set(name, uniforms[name])
    }
    const aspect = size.width / size.height
    const grade = gradeUniforms(input.effects)
    res.liquid.use()
    setAll(res.liquid, gradientUniforms(input.gradient))
    setAll(res.liquid, grade)
    res.liquid.set('u_aspect', aspect)
    res.liquid.set('u_split', glass)
    if (glass) {
      res.glass ??= createProgram(gl, FULLSCREEN_VERT, GLASS_FRAG)
      res.glass.use()
      setAll(res.glass, glassUniforms(input.effects))
      setAll(res.glass, grade)
      res.glass.set('u_aspect', aspect)
    }
    if (sigma > 0) {
      res.blur ??= createProgram(gl, FULLSCREEN_VERT, BLUR_FRAG)
      res.blur.use()
      const kernel = blurKernel((sigma * width) / size.width, BLUR_TAPS)
      res.blur.set('u_offsets', kernel.offsets)
      res.blur.set('u_weights', kernel.weights)
      res.blur.set('u_sigmaUv', [sigma / size.width, sigma / size.height])
    }
  }

  const drawTo = (to: Target | null) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.framebuffer ?? null)
    gl.viewport(0, 0, to?.width ?? canvas.width, to?.height ?? canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const draw = () => {
    if (lost || !size.width || !size.height) return
    if (stale) configure()

    const { gradient, effects } = input
    // Sound replaces the pointer while it is on.
    const boost = (param: string) =>
      audio?.data.isActive
        ? audio.mappings.reduce((sum, m) => (m.param === param ? sum + audio.data[m.band as AudioBand] * m.weight : sum), 0)
        : 0
    const speed1 = (gradient.wave1Speed ?? 0.2) + boost('wave1Speed')
    const speed2 = (gradient.wave2Speed ?? 0.15) + boost('wave2Speed')

    const { liquid, glass, blur, base, glassTarget, blurTarget } = res
    liquid.use()
    liquid.set('u_time', time)
    liquid.set('u_mouse', [mouse.x, 1 - mouse.y])
    liquid.set('u_mouseInfluence', audio?.data.isActive ? 0 : (gradient.mouseInfluence ?? 0.5) * input.mouseIntensity)
    liquid.set('u_waveIntensity', (gradient.waveIntensity ?? 0.3) + boost('waveIntensity'))
    liquid.set('u_waveVelocity', [speed1 * (gradient.wave1Direction ?? 1), speed2 * (gradient.wave2Direction ?? -1)])
    drawTo(base)
    let picture = base

    if (glassOn() && glass) {
      const settings = effects.flutedGlass
      glass.use()
      glass.set('u_time', time)
      glass.set('u_motion', (settings?.motionValue ?? 0.5) + Math.sin(time * (settings?.motionSpeed ?? 0.5)) * 0.3)
      gl.bindTexture(gl.TEXTURE_2D, picture!.texture)
      drawTo(glassTarget)
      picture = glassTarget
    }

    if (blurTarget && blur && picture) {
      gl.bindTexture(gl.TEXTURE_2D, picture.texture)
      if (glassTarget) gl.generateMipmap(gl.TEXTURE_2D)
      blur.use()
      blur.set('u_lod', glassTarget ? Math.max(0, Math.log2(picture.width / blurTarget.width)) : 0)
      blur.set('u_step', [1 / blurTarget.width, 0])
      blur.set('u_final', false)
      drawTo(blurTarget)
      gl.bindTexture(gl.TEXTURE_2D, blurTarget.texture)
      blur.set('u_lod', 0)
      blur.set('u_step', [0, 1 / blurTarget.height])
      blur.set('u_final', true)
      drawTo(null)
    }
  }

  const tick = () => {
    const now = performance.now()
    time += Math.min((now - last) / 1000, MAX_DELTA)
    last = now
    const ease = 1 - (input.gradient.decaySpeed ?? 0.92)
    mouse.x += (target.x - mouse.x) * ease
    mouse.y += (target.y - mouse.y) * ease
    raf = requestAnimationFrame(tick)
    draw()
  }

  /** Run the loop while playing; while paused, just draw what changed. */
  const update = () => {
    cancelAnimationFrame(raf)
    raf = 0
    if (destroyed || lost) return
    if (paused) raf = requestAnimationFrame(draw)
    else {
      last = performance.now()
      raf = requestAnimationFrame(tick)
    }
  }

  const onLost = (event: Event) => {
    event.preventDefault() // lets the browser give the context back
    lost = true
    cancelAnimationFrame(raf)
  }
  const onRestored = () => {
    lost = false
    stale = true
    try {
      res = createResources()
      update()
    } catch (error) {
      onError?.(error as Error)
    }
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  return {
    setInput(next) {
      input = next
      stale = true
      if (paused) update()
    },
    setPointer(x, y) {
      target.x = x
      target.y = y
    },
    setPaused(next) {
      paused = next
      update()
    },
    resize(width, height) {
      if (width === size.width && height === size.height) return
      size = { width, height }
      stale = true
      // Resizing clears the canvas: redraw before the browser paints.
      draw()
    },
    renderAt(seconds) {
      time = seconds
      draw()
    },
    destroy() {
      destroyed = true
      cancelAnimationFrame(raf)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
