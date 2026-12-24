import { useEffect, useRef } from 'react'
import { createEngine } from '../engine'
import { audioData } from '../audio/audioData'
import { AUDIO_MAPPINGS } from '../audio/audioMappings'

/**
 * Draws the liquid background with the Aura engine (src/engine) instead of
 * three.js. The engine applies the scene's blur itself, so the wrapper must
 * not add a CSS blur on top. `onError` fires when the engine can't run here
 * (no WebGL2, or a shader the driver refuses); render <GradientLayer> then.
 */
function EngineLayer({ config, effectsConfig, mousePos, mouseIntensity = 1, isPaused = false, onError }) {
  const boxRef = useRef(null)
  const engineRef = useRef(null)
  const onErrorRef = useRef(onError)
  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  useEffect(() => {
    const box = boxRef.current
    // A fresh canvas per mount: a destroyed engine's context can't be reused.
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'display:block;width:100%;height:100%'
    canvas.dataset.engine = 'aura'
    box.appendChild(canvas)

    let engine
    let observer
    const fail = (error) => {
      console.warn('Aura engine unavailable, using the standard renderer:', error)
      onErrorRef.current?.(error)
    }
    try {
      engine = createEngine({ canvas, audio: { data: audioData, mappings: AUDIO_MAPPINGS.liquid }, onError: fail })
      engineRef.current = engine
      const measure = () => engine.resize(box.clientWidth, box.clientHeight)
      observer = new ResizeObserver(measure)
      observer.observe(box)
    } catch (error) {
      fail(error)
    }

    return () => {
      observer?.disconnect()
      engine?.destroy()
      engineRef.current = null
      canvas.remove()
    }
  }, [])

  useEffect(() => {
    engineRef.current?.setInput({ gradient: config, effects: effectsConfig, mouseIntensity })
  }, [config, effectsConfig, mouseIntensity])

  useEffect(() => {
    if (mousePos) engineRef.current?.setPointer(mousePos.x, mousePos.y)
  }, [mousePos])

  useEffect(() => {
    engineRef.current?.setPaused(isPaused)
  }, [isPaused])

  return <div ref={boxRef} className="gradient-layer" style={{ position: 'absolute', inset: 0, zIndex: 1 }} />
}

export default EngineLayer
