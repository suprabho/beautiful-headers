// Turns a scene's saved config into uniform values for the liquid shaders.

export interface GradientConfig {
  type?: string
  colors?: string[]
  colorStops?: number[]
  numColors?: number
  startPos?: { x: number; y: number }
  endPos?: { x: number; y: number }
  waveIntensity?: number
  mouseInfluence?: number
  decaySpeed?: number
  wave1Speed?: number
  wave1Direction?: number
  wave2Speed?: number
  wave2Direction?: number
}

export interface EffectsConfig {
  blur?: number
  saturation?: number
  contrast?: number
  brightness?: number
  colorMap?: string
  flutedGlass?: {
    enabled?: boolean
    segments?: number
    rotation?: number
    motionValue?: number
    overlayOpacity?: number
    motionSpeed?: number
    distortionStrength?: number
    waveFrequency?: number
  }
}

type Uniforms = Record<string, number | boolean | number[]>

const MAX_COLORS = 8

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0, 0, 0]
}

export function gradientUniforms(config: GradientConfig): Uniforms {
  const colors = (config.colors?.length ? config.colors : ['#000000']).slice(0, MAX_COLORS)
  const rgb: number[] = []
  const stops: number[] = []
  for (let i = 0; i < MAX_COLORS; i++) {
    rgb.push(...(i < colors.length ? hexToRgb(colors[i]) : [0, 0, 0]))
    // A stop of 0 falls back to the even spread, as in the React layer.
    const stop = i < colors.length ? config.colorStops?.[i] || (i * 100) / Math.max(colors.length - 1, 1) : 100
    stops.push(stop / 100)
  }
  const start = config.startPos ?? { x: 0, y: 0 }
  const end = config.endPos ?? { x: 100, y: 100 }
  return {
    u_colors: rgb,
    u_stops: stops,
    u_numColors: Math.min(Math.max(config.numColors ?? colors.length, 1), MAX_COLORS),
    u_gradientType: config.type === 'linear' ? 0 : config.type === 'radial' ? 1 : 2,
    u_startPos: [start.x / 100, start.y / 100],
    u_endPos: [end.x / 100, end.y / 100],
  }
}

const HUE: Record<string, number> = { cyberpunk: 280 / 360, sunset: 30 / 360, matrix: 90 / 360, vintage: -0.03 }
const SATURATION: Record<string, number> = { cyberpunk: 1.5, sunset: 1.3, matrix: 2, vintage: 1.5 }

/** Mirrors PostProcessingEffects in GradientLayer.jsx, including its units. */
export function gradeUniforms(effects: EffectsConfig): Uniforms {
  const { saturation = 100, contrast = 100, brightness = 100, colorMap = 'none' } = effects
  const mapped = colorMap !== 'none'
  const hue = HUE[colorMap] ?? 0
  const c = Math.cos(hue)
  const s = Math.sqrt(3) * Math.sin(hue)
  return {
    u_graded: saturation !== 100 || contrast !== 100 || brightness !== 100 || mapped,
    u_brightnessContrast: [(brightness - 100) / 100, (contrast - 100) / 100],
    u_hueSatEnabled: saturation !== 100 || mapped,
    u_hue: [(2 * c + 1) / 3, (1 - s - c) / 3, (1 + s - c) / 3],
    u_saturation: colorMap === 'noir' ? -1 : (saturation - 100) / 100 + (SATURATION[colorMap] ?? 1) - 1,
    u_sepia: colorMap === 'sepia' ? 0.8 : colorMap === 'vintage' ? 0.3 : 0,
  }
}

export function glassUniforms(effects: EffectsConfig): Uniforms {
  const glass = effects.flutedGlass ?? {}
  return {
    u_segments: glass.segments ?? 80,
    u_rotation: ((glass.rotation ?? 0) * Math.PI) / 180,
    u_overlay: (glass.overlayOpacity ?? 0) / 100,
    u_distortion: glass.distortionStrength ?? 0.02,
    u_frequency: glass.waveFrequency ?? 1,
  }
}
