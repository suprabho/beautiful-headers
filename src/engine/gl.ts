// Small WebGL2 helpers shared by the engine's passes.

type UniformValue = number | boolean | number[]

export interface Program {
  use(): void
  /** Set a uniform; the call used follows the type declared in the shader. */
  set(name: string, value: UniformValue): void
}

/** Compile and link. Throws with the driver's log if the shader is refused. */
export function createProgram(gl: WebGL2RenderingContext, vert: string, frag: string): Program {
  const program = gl.createProgram()!
  const shaders = ([[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const).map(([type, source]) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    return shader
  })
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = [gl.getProgramInfoLog(program), ...shaders.map((s) => gl.getShaderInfoLog(s))].filter(Boolean).join('\n')
    throw new Error(`Aura engine: shader failed to build\n${log}`)
  }
  shaders.forEach((s) => gl.deleteShader(s))

  const uniforms = new Map<string, { location: WebGLUniformLocation; type: number }>()
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i)!
    uniforms.set(info.name.replace('[0]', ''), {
      location: gl.getUniformLocation(program, info.name)!,
      type: info.type,
    })
  }

  return {
    use: () => gl.useProgram(program),
    set(name, value) {
      const uniform = uniforms.get(name)
      if (!uniform) return
      const { location, type } = uniform
      if (typeof value === 'number' || typeof value === 'boolean') {
        if (type === gl.FLOAT) gl.uniform1f(location, Number(value))
        else gl.uniform1i(location, Number(value))
      } else if (type === gl.FLOAT) gl.uniform1fv(location, value)
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(location, value)
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(location, value)
    },
  }
}

export interface Target {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
  width: number
  height: number
}

/** A 10-bit render target, so soft dark gradients survive the extra passes. */
export function createTarget(gl: WebGL2RenderingContext, width: number, height: number, mipmaps = false): Target {
  const texture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, texture)
  const levels = mipmaps ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGB10_A2, width, height)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  const framebuffer = gl.createFramebuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  return { texture, framebuffer, width, height }
}

export function deleteTarget(gl: WebGL2RenderingContext, target: Target | null) {
  if (!target) return
  gl.deleteFramebuffer(target.framebuffer)
  gl.deleteTexture(target.texture)
}
