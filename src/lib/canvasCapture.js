import html2canvas from 'html2canvas'

const TEXT_FONT_FAMILIES = {
  'sans-serif': "'Manrope', sans-serif",
  'serif': "'Playfair Display', serif",
  'mono': "'Space Grotesk', monospace",
  'scribble': "'Petit Formal Script', cursive",
}

/**
 * Draw text sections directly onto the canvas at absolute positions
 * computed from font sizes and the configured gap — no animation pausing needed.
 */
export const drawTextToCanvas = (ctx, canvasWidth, canvasHeight, textData, scale) => {
  const { sections, gap, color = '#ffffff', opacity = 1 } = textData
  if (!sections?.length) return

  // Match TextLayer.jsx responsive breakpoints
  const viewportWidth = canvasWidth / scale
  let responsiveScale = 1
  if (viewportWidth <= 480) responsiveScale = 0.35
  else if (viewportWidth <= 768) responsiveScale = 0.65
  else if (viewportWidth <= 1024) responsiveScale = 0.85

  const getResponsiveFontSize = (baseSize) =>
    responsiveScale < 1 ? Math.max(14, Math.round(baseSize * responsiveScale)) : baseSize

  const scaledGap = Math.round(gap * responsiveScale) * scale

  // Parse hex colour for shadow rgba values
  const cleaned = (color || '#ffffff').replace('#', '').trim()
  const rgb = {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  }

  // Measure each section so we know the total block height
  const sectionMetrics = sections.map((section) => {
    const fontSize = getResponsiveFontSize(section.size) * scale
    const fontFamily = TEXT_FONT_FAMILIES[section.font] || TEXT_FONT_FAMILIES['sans-serif']
    const fontStyle = section.italic ? 'italic' : 'normal'
    const letterSpacingPx = section.spacing * fontSize // em → px
    const lineHeight = fontSize * 1.2 // approximate default line-height

    return { section, fontSize, fontFamily, fontStyle, letterSpacingPx, lineHeight }
  })

  const totalHeight =
    sectionMetrics.reduce((sum, m) => sum + m.lineHeight, 0) +
    (sectionMetrics.length - 1) * scaledGap

  // Draw text + shadows onto an offscreen canvas, then composite with 'difference'
  const offscreen = document.createElement('canvas')
  offscreen.width = canvasWidth
  offscreen.height = canvasHeight
  const offCtx = offscreen.getContext('2d')

  offCtx.globalAlpha = opacity
  offCtx.textAlign = 'center'
  offCtx.textBaseline = 'top'

  let currentY = (canvasHeight - totalHeight) / 2

  sectionMetrics.forEach(({ section, fontSize, fontFamily, fontStyle, letterSpacingPx, lineHeight }) => {
    offCtx.font = `${fontStyle} ${section.weight} ${fontSize}px ${fontFamily}`
    if ('letterSpacing' in offCtx) {
      offCtx.letterSpacing = `${letterSpacingPx}px`
    }
    offCtx.fillStyle = color

    const x = canvasWidth / 2
    const textY = currentY + (lineHeight - fontSize) / 2

    // Combined shadow approximating the CSS text-shadow stack
    offCtx.shadowColor = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.3)`
    offCtx.shadowBlur = 40 * scale
    offCtx.shadowOffsetX = 0
    offCtx.shadowOffsetY = 2 * scale
    offCtx.fillText(section.text, x, textY)

    offCtx.shadowColor = 'transparent'
    offCtx.shadowBlur = 0
    offCtx.shadowOffsetY = 0

    currentY += lineHeight + scaledGap
  })

  // Manual difference blend — canvas globalCompositeOperation='difference'
  // does not match CSS mix-blend-mode:difference in all browsers, so we
  // compute the blend per-pixel.  Opacity is already baked into the
  // offscreen pixel alpha via offCtx.globalAlpha, so we use it directly.
  const backdrop = ctx.getImageData(0, 0, canvasWidth, canvasHeight)
  const bd = backdrop.data
  const textImg = offCtx.getImageData(0, 0, canvasWidth, canvasHeight)
  const tp = textImg.data

  for (let i = 0; i < bd.length; i += 4) {
    const srcA = tp[i + 3]
    if (srcA === 0) continue
    const a = srcA / 255 // opacity already included
    bd[i]     = Math.round(a * Math.abs(bd[i]     - tp[i])     + (1 - a) * bd[i])
    bd[i + 1] = Math.round(a * Math.abs(bd[i + 1] - tp[i + 1]) + (1 - a) * bd[i + 1])
    bd[i + 2] = Math.round(a * Math.abs(bd[i + 2] - tp[i + 2]) + (1 - a) * bd[i + 2])
  }

  ctx.putImageData(backdrop, 0, 0)
}

const parseHexRgb = (hex) => {
  const cleaned = (hex || '').replace('#', '').trim()
  if (cleaned.length !== 6) return { r: 255, g: 255, b: 255 }
  const rgb = {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  }
  return Object.values(rgb).some(Number.isNaN) ? { r: 255, g: 255, b: 255 } : rgb
}

/**
 * Split a rendered text section into its visual lines, in client px.
 * Each character's box is read with a Range, so wrapping, letter-spacing and
 * the browser's own line placement are taken as they are on screen.
 */
const measureSectionLines = (el) => {
  const lines = []
  const range = document.createRange()
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let current = null

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const str = node.data
    for (let i = 0; i < str.length;) {
      const ch = String.fromCodePoint(str.codePointAt(i))
      range.setStart(node, i)
      range.setEnd(node, i + ch.length)
      i += ch.length

      if (/\s/.test(ch)) {
        // Collapsed whitespace: belongs to the line it follows
        if (current && !current.text.endsWith(' ')) current.text += ' '
        continue
      }

      const rect = range.getClientRects()[0]
      if (!rect) continue

      const mid = (rect.top + rect.bottom) / 2
      if (!current || mid > current.bottom) {
        current = { text: ch, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
        lines.push(current)
      } else {
        current.text += ch
        current.right = Math.max(current.right, rect.right)
        current.top = Math.min(current.top, rect.top)
        current.bottom = Math.max(current.bottom, rect.bottom)
      }
    }
  }

  range.detach?.()
  lines.forEach((line) => { line.text = line.text.trimEnd() })
  return lines
}

/**
 * Draw the live text layer onto the canvas at the positions the browser
 * rendered it, with the same text-shadow stack, opacity and
 * mix-blend-mode:difference as TextLayer.jsx.
 */
const drawLiveTextToCanvas = async (ctx, container, textLayer, textData, scale) => {
  if (document.fonts?.ready) await document.fonts.ready

  // Measure at the rest position of the floating animation
  const pauseStyle = document.createElement('style')
  pauseStyle.textContent = '.text-layer .text-section { animation: none !important; transform: none !important; }'
  document.head.appendChild(pauseStyle)

  let sections
  let containerRect
  try {
    void textLayer.offsetHeight
    containerRect = container.getBoundingClientRect()
    sections = Array.from(textLayer.querySelectorAll('.text-section')).map((el) => ({
      style: getComputedStyle(el),
      lines: measureSectionLines(el),
    }))
  } finally {
    document.head.removeChild(pauseStyle)
  }

  // Client px → canvas px (accounts for any CSS transform on the container)
  const cssScale = container.offsetWidth ? containerRect.width / container.offsetWidth : 1
  const k = scale / (cssScale || 1)
  const toX = (x) => (x - containerRect.left) * k
  const toY = (y) => (y - containerRect.top) * k

  const { color = '#ffffff', opacity = 1 } = textData
  const rgb = parseHexRgb(color)
  // Same stack as TextLayer.jsx, painted bottom-most first
  const shadows = [
    { x: 0, y: 4, blur: 20, color: 'rgba(0, 0, 0, 0.5)' },
    { x: 0, y: 0, blur: 80, color: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.2)` },
    { x: 0, y: 0, blur: 40, color: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.3)` },
  ]
  const pad = Math.ceil(100 * scale)
  const canvasW = ctx.canvas.width
  const canvasH = ctx.canvas.height

  sections.forEach(({ style, lines }) => {
    if (!lines.length) return

    // Region this section (with its shadows) can touch
    const x0 = Math.max(0, Math.floor(Math.min(...lines.map((l) => toX(l.left))) - pad))
    const y0 = Math.max(0, Math.floor(Math.min(...lines.map((l) => toY(l.top))) - pad))
    const x1 = Math.min(canvasW, Math.ceil(Math.max(...lines.map((l) => toX(l.right))) + pad))
    const y1 = Math.min(canvasH, Math.ceil(Math.max(...lines.map((l) => toY(l.bottom))) + pad))
    const w = x1 - x0
    const h = y1 - y0
    if (w <= 0 || h <= 0) return

    const layer = document.createElement('canvas')
    layer.width = w
    layer.height = h
    const lctx = layer.getContext('2d')

    const fontSize = parseFloat(style.fontSize) * scale
    lctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${style.fontFamily}`
    const spacing = parseFloat(style.letterSpacing)
    if ('letterSpacing' in lctx) {
      lctx.letterSpacing = `${Number.isFinite(spacing) ? spacing * scale : 0}px`
    }
    lctx.textAlign = 'left'
    lctx.textBaseline = 'alphabetic'
    lctx.fillStyle = color

    // A glyph's box spans ascent + descent; the baseline sits at the ascent
    const metrics = lctx.measureText('Hg')
    const ascent = metrics.fontBoundingBoxAscent
    const descent = metrics.fontBoundingBoxDescent
    const ascentRatio = ascent > 0 && descent >= 0 ? ascent / (ascent + descent) : 0.8

    const placed = lines.map((line) => ({
      text: line.text,
      x: toX(line.left) - x0,
      y: toY(line.top) - y0 + (toY(line.bottom) - toY(line.top)) * ascentRatio,
    }))

    // Shadows only: draw the glyphs off-canvas and offset the shadow back in
    const off = w + h + 10000
    shadows.forEach((s) => {
      lctx.shadowColor = s.color
      lctx.shadowBlur = s.blur * scale
      lctx.shadowOffsetX = off + s.x * scale
      lctx.shadowOffsetY = s.y * scale
      placed.forEach((p) => lctx.fillText(p.text, p.x - off, p.y))
    })
    lctx.shadowColor = 'transparent'
    lctx.shadowBlur = 0
    lctx.shadowOffsetX = 0
    lctx.shadowOffsetY = 0
    placed.forEach((p) => lctx.fillText(p.text, p.x, p.y))

    // mix-blend-mode:difference with element opacity, blended per pixel
    // (canvas 'difference' compositing isn't consistent across browsers)
    const backdrop = ctx.getImageData(x0, y0, w, h)
    const bd = backdrop.data
    const tp = lctx.getImageData(0, 0, w, h).data
    for (let i = 0; i < bd.length; i += 4) {
      if (tp[i + 3] === 0) continue
      const a = (tp[i + 3] / 255) * opacity
      bd[i]     = Math.round(a * Math.abs(bd[i]     - tp[i])     + (1 - a) * bd[i])
      bd[i + 1] = Math.round(a * Math.abs(bd[i + 1] - tp[i + 1]) + (1 - a) * bd[i + 1])
      bd[i + 2] = Math.round(a * Math.abs(bd[i + 2] - tp[i + 2]) + (1 - a) * bd[i + 2])
    }
    ctx.putImageData(backdrop, x0, y0)
  })
}

/**
 * Draw texture patterns directly to a canvas context.
 */
export const drawTextureToCanvas = (ctx, width, height, textureType, textureSize, textureOpacity, blendMode) => {
  if (textureType === 'none') return

  const textureCanvas = document.createElement('canvas')
  textureCanvas.width = width
  textureCanvas.height = height
  const textureCtx = textureCanvas.getContext('2d')

  const lineWidth = Math.max(1, textureSize * 0.1)
  const dotSize = Math.max(1, textureSize * 0.15)

  switch (textureType) {
    case 'grain': {
      const imageData = textureCtx.createImageData(width, height)
      const data = imageData.data
      for (let i = 0; i < data.length; i += 4) {
        const value = Math.random() * 255
        data[i] = value
        data[i + 1] = value
        data[i + 2] = value
        data[i + 3] = 255
      }
      textureCtx.putImageData(imageData, 0, 0)
      break
    }
    case 'scanlines': {
      textureCtx.fillStyle = 'rgba(0, 0, 0, 0.3)'
      for (let y = 0; y < height; y += textureSize) {
        textureCtx.fillRect(0, y + textureSize - lineWidth, width, lineWidth)
      }
      break
    }
    case 'dots': {
      textureCtx.fillStyle = 'rgba(255, 255, 255, 0.4)'
      for (let y = dotSize; y < height; y += textureSize) {
        for (let x = dotSize; x < width; x += textureSize) {
          textureCtx.beginPath()
          textureCtx.arc(x, y, dotSize, 0, Math.PI * 2)
          textureCtx.fill()
        }
      }
      break
    }
    case 'grid': {
      textureCtx.fillStyle = 'rgba(255, 255, 255, 0.15)'
      for (let y = 0; y < height; y += textureSize) {
        textureCtx.fillRect(0, y, width, lineWidth)
      }
      for (let x = 0; x < width; x += textureSize) {
        textureCtx.fillRect(x, 0, lineWidth, height)
      }
      break
    }
    case 'diagonal': {
      textureCtx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
      textureCtx.lineWidth = lineWidth
      const spacing = textureSize + lineWidth
      const totalDiagonals = Math.ceil((width + height) / spacing)
      for (let i = -Math.ceil(height / spacing); i < totalDiagonals; i++) {
        const startX = i * spacing
        textureCtx.beginPath()
        textureCtx.moveTo(startX, height)
        textureCtx.lineTo(startX + height, 0)
        textureCtx.stroke()
      }
      break
    }
  }

  ctx.save()
  ctx.globalAlpha = textureOpacity
  ctx.globalCompositeOperation = blendMode
  ctx.drawImage(textureCanvas, 0, 0)
  ctx.restore()
}

/**
 * Draw a vignette effect to a canvas context.
 */
export const drawVignetteToCanvas = (ctx, width, height, intensity) => {
  if (intensity <= 0) return

  const gradient = ctx.createRadialGradient(
    width / 2, height / 2, 0,
    width / 2, height / 2, Math.max(width, height) * 0.7
  )
  gradient.addColorStop(0, 'transparent')
  gradient.addColorStop(0.3, 'transparent')
  gradient.addColorStop(1, `rgba(0, 0, 0, ${intensity})`)

  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)
}

/**
 * Resize a base64 image for AI API calls (smaller to avoid 413 errors).
 */
export const resizeThumbnailForAI = (base64Data, maxWidth = 800) => {
  return new Promise((resolve) => {
    const img = document.createElement('img')
    img.onload = () => {
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, maxWidth / img.width)
      canvas.width = img.width * scale
      canvas.height = img.height * scale
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      // Use JPEG at 70% quality for much smaller file size
      resolve(canvas.toDataURL('image/jpeg', 0.7))
    }
    img.onerror = () => resolve(base64Data) // Fallback to original if resize fails
    img.src = base64Data
  })
}

/**
 * Capture the layers container to a canvas.
 * Returns the canvas element — callers can do toDataURL or toBlob as needed.
 *
 * @param {HTMLElement} container - The layers container DOM element
 * @param {object} effectsConfig - The effects configuration
 * @param {object} options - { scale, mode }
 *   - scale: Resolution multiplier (default 2)
 *   - mode: 'all' captures tessellation + text layers, 'background' skips them
 *   - textData: { sections, gap, color, opacity } — when provided, text is drawn
 *     at absolute positions computed from row sizes + gap instead of capturing the DOM
 */
export const captureLayersToCanvas = async (container, effectsConfig, { scale = 2, mode = 'all', targetAspectRatio = null, textData = null, hideIcons = false, hideText = false } = {}) => {
  const width = container.offsetWidth
  const height = container.offsetHeight

  const outputCanvas = document.createElement('canvas')
  outputCanvas.width = width * scale
  outputCanvas.height = height * scale
  const ctx = outputCanvas.getContext('2d')

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, outputCanvas.width, outputCanvas.height)

  // For layers with separate FlutedGlassCanvas overlay (fluid, aurora, waves),
  // we need to grab the LAST canvas (fluted glass if enabled, or base canvas)
  // GradientLayer has fluted glass built into its shader, so only has one canvas
  //
  // Skip canvases whose renderer never initialized: backing store still at the
  // browser default 300×150 with no data-engine tag and no explicit CSS size.
  // Compositing such a canvas paints an empty (black) frame over the scene, so
  // fall back to the live canvas beneath it instead.
  const isRendererInitialized = (canvas) =>
    canvas.width !== 300 || canvas.height !== 150 ||
    canvas.hasAttribute('data-engine') || canvas.style.width !== ''
  const getLastCanvas = (selector) => {
    const canvases = Array.from(container.querySelectorAll(`${selector} canvas`))
    const alive = canvases.filter(isRendererInitialized)
    const pool = alive.length > 0 ? alive : canvases
    return pool.length > 0 ? pool[pool.length - 1] : null
  }

  const backgroundCanvas =
    container.querySelector('.gradient-layer canvas') ||
    getLastCanvas('.simple-gradient-layer') ||
    getLastCanvas('.fluid-gradient-layer') ||
    getLastCanvas('.aurora-layer') ||
    getLastCanvas('.waves-layer') ||
    getLastCanvas('.ribbon-layer') ||
    getLastCanvas('.dandelion-layer') ||
    getLastCanvas('.particle-ring-layer') ||
    getLastCanvas('.guilloche-layer') ||
    getLastCanvas('.studio-gradient-layer') ||
    getLastCanvas('.shape-trail-layer')

  if (backgroundCanvas) {
    const wrapper = container.querySelector('.gradient-effects-wrapper')
    const filterStyle = wrapper ? getComputedStyle(wrapper).filter : 'none'
    ctx.filter = filterStyle !== 'none' ? filterStyle : 'none'
    ctx.drawImage(backgroundCanvas, 0, 0, outputCanvas.width, outputCanvas.height)
    ctx.filter = 'none'
  }

  drawTextureToCanvas(
    ctx,
    outputCanvas.width,
    outputCanvas.height,
    effectsConfig.texture || 'none',
    (effectsConfig.textureSize || 20) * scale,
    effectsConfig.textureOpacity ?? 0.5,
    effectsConfig.textureBlendMode || 'overlay'
  )

  drawVignetteToCanvas(ctx, outputCanvas.width, outputCanvas.height, effectsConfig.vignetteIntensity ?? 0)

  if (mode === 'all') {
    if (!hideIcons) {
      const tessellationLayer = container.querySelector('.tessellation-layer')
      if (tessellationLayer) {
        const tessCanvas = await html2canvas(tessellationLayer, {
          useCORS: true,
          allowTaint: true,
          scale: scale,
          backgroundColor: null,
          logging: false,
        })
        ctx.drawImage(tessCanvas, 0, 0, outputCanvas.width, outputCanvas.height)
      }
    }

    // Draw the text exactly where the browser laid it out. Each line's position
    // is read from the live DOM, so section gap, font metrics, wrapping and
    // responsive sizing all match the screen without re-deriving them here.
    if (!hideText && textData?.sections?.length) {
      const textLayer = container.querySelector('.text-layer')
      if (textLayer) {
        try {
          await drawLiveTextToCanvas(ctx, container, textLayer, textData, scale)
        } catch (err) {
          console.warn('Live text capture failed, falling back to canvas drawing:', err)
          drawTextToCanvas(ctx, outputCanvas.width, outputCanvas.height, textData, scale)
        }
      } else {
        // Text layer not in DOM — fall back to programmatic drawing
        drawTextToCanvas(ctx, outputCanvas.width, outputCanvas.height, textData, scale)
      }
    }
  }

  // Crop to target aspect ratio if specified (center crop)
  if (targetAspectRatio) {
    const srcW = outputCanvas.width
    const srcH = outputCanvas.height
    const currentRatio = srcW / srcH

    let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH
    if (currentRatio > targetAspectRatio) {
      // Too wide — crop sides
      cropW = Math.round(srcH * targetAspectRatio)
      cropX = Math.round((srcW - cropW) / 2)
    } else if (currentRatio < targetAspectRatio) {
      // Too tall — crop top/bottom
      cropH = Math.round(srcW / targetAspectRatio)
      cropY = Math.round((srcH - cropH) / 2)
    }

    const croppedCanvas = document.createElement('canvas')
    croppedCanvas.width = cropW
    croppedCanvas.height = cropH
    const croppedCtx = croppedCanvas.getContext('2d')
    croppedCtx.drawImage(outputCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH)
    return croppedCanvas
  }

  return outputCanvas
}
