// GLSL ES 3.00 sources for the Aura engine.
//
// The liquid look is the shader of src/components/GradientLayer.jsx, split so
// that its expensive part (the noise) can be drawn at a lower resolution than
// the sharp part (the fluted glass). Keep the two in step until that component
// is retired.

/** Samples per side of the blur kernel, centre included: covers 3 sigma at sigma 4. */
export const BLUR_TAPS = 7

/** One triangle that covers the viewport; no vertex buffer needed. */
export const FULLSCREEN_VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
`

const NOISE = `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 a0 = x - floor(x + 0.5);
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float shimmer(vec2 p) { return snoise(p * 10.0 + u_time) * 0.05; }
`

// Colour grading, matching the postprocessing effects the React layer uses:
// brightness/contrast (on sRGB values), hue/saturation, sepia, then an sRGB
// encode. Their composer treats the picture as linear light and encodes its
// output, so graded scenes come out lighter than ungraded ones; saved scenes
// were designed that way.
const GRADE = `
uniform bool u_graded;
uniform vec2 u_brightnessContrast;
uniform bool u_hueSatEnabled;
uniform vec3 u_hue;
uniform float u_saturation;
uniform float u_sepia;

vec3 toSrgb(vec3 c) {
  return mix(pow(max(c, 0.0), vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}
vec3 toLinear(vec3 c) {
  return mix(pow(max(c, 0.0) * 0.9478672986 + 0.0521327014, vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045))));
}

vec3 grade(vec3 c) {
  if (!u_graded) return c;
  if (u_brightnessContrast != vec2(0.0)) {
    c = toSrgb(c) + u_brightnessContrast.x - 0.5;
    c = u_brightnessContrast.y > 0.0 ? c / (1.0 - u_brightnessContrast.y) : c * (1.0 + u_brightnessContrast.y);
    c = toLinear(c + 0.5);
  }
  if (u_hueSatEnabled) {
    c = vec3(dot(c, u_hue.xyz), dot(c, u_hue.zxy), dot(c, u_hue.yzx));
    vec3 diff = (c.r + c.g + c.b) / 3.0 - c;
    c += diff * (u_saturation > 0.0 ? 1.0 - 1.0 / (1.001 - u_saturation) : -u_saturation);
    c = min(c, 1.0);
  }
  vec3 sepia = vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)), dot(c, vec3(0.272, 0.534, 0.131)));
  c = mix(c, sepia, u_sepia);
  return toSrgb(c);
}
`

/**
 * The gradient. With u_split it leaves out what the glass pass adds at full
 * resolution, and stores square roots so dark colours keep their precision.
 */
export const LIQUID_FRAG = `${HEAD}
uniform float u_time;
uniform float u_aspect;
uniform vec2 u_mouse;
uniform vec3 u_colors[8];
uniform float u_stops[8];
uniform int u_numColors;
uniform int u_gradientType; // 0 = linear, 1 = radial, 2 = conic
uniform vec2 u_startPos;
uniform vec2 u_endPos;
uniform float u_waveIntensity;
uniform float u_mouseInfluence;
uniform vec2 u_waveVelocity;
uniform bool u_split;
${NOISE}
${GRADE}
float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amplitude * snoise(p);
    amplitude *= 0.5;
    p *= 2.0;
  }
  return value;
}

vec3 gradientColor(float t) {
  vec3 color = u_colors[0];
  for (int i = 1; i < u_numColors; i++) {
    float a = u_stops[i - 1];
    float b = u_stops[i];
    if (t >= a && t <= b) {
      color = mix(u_colors[i - 1], u_colors[i], smoothstep(0.0, 1.0, (t - a) / max(b - a, 0.001)));
    }
  }
  if (t >= u_stops[u_numColors - 1]) color = u_colors[u_numColors - 1];
  return color;
}

void main() {
  vec2 aspect = vec2(u_aspect, 1.0);
  vec2 p = vUv * aspect;

  vec2 toMouse = u_mouse - vUv;
  float pull = exp(-length(toMouse * aspect) * 1.5) * u_mouseInfluence;
  vec2 wave = vec2(fbm(p * 3.0 + u_time * u_waveVelocity.x), fbm(p * 2.0 + u_time * u_waveVelocity.y + 10.0));
  vec2 q = vUv + wave * u_waveIntensity + toMouse * pull * 0.8;

  float t = 0.0;
  if (u_gradientType == 0) {
    vec2 dir = u_endPos - u_startPos;
    float len2 = dot(dir, dir);
    if (len2 > 1e-6) t = dot(q - u_startPos, dir) / len2;
  } else {
    vec2 center = (u_startPos + u_endPos) * 0.5;
    if (u_gradientType == 1) {
      float radius = length(u_endPos - u_startPos) * 0.5;
      if (radius > 0.001) t = length((q - center) * aspect) / radius;
    } else {
      vec2 d = q - center;
      t = (atan(d.y, d.x) / 3.14159 + 1.0) * 0.5;
    }
  }
  t = clamp(t, 0.0, 1.0);
  t = clamp(t + snoise(q * aspect * 2.0 + u_time * 0.1) * 0.1, 0.0, 1.0);
  vec3 color = gradientColor(t);

  if (u_split) {
    outColor = vec4(sqrt(color), 1.0);
    return;
  }
  color += shimmer(p);
  color *= smoothstep(0.0, 0.7, 1.0 - length((vUv - 0.5) * 1.2));
  outColor = vec4(grade(color), 1.0);
}`

/** Fluted glass over the (low-resolution) gradient. */
export const GLASS_FRAG = `${HEAD}
uniform sampler2D u_source;
uniform float u_time;
uniform float u_aspect;
uniform float u_segments;
uniform float u_rotation;
uniform float u_motion;
uniform float u_overlay;
uniform float u_distortion;
uniform float u_frequency;
${NOISE}
${GRADE}
const float PI = 3.14159265;

void main() {
  float c = cos(u_rotation);
  float s = sin(u_rotation);
  mat2 rot = mat2(c, s, -s, c);
  vec2 r = rot * (vUv - 0.5) + 0.5;
  float slice = fract(r.x * u_segments + u_motion);
  r.x += u_distortion * sin(slice * PI * 2.0 * u_frequency) * (1.0 - 0.5 * abs(slice - 0.5));
  vec2 uv = (r - 0.5) * rot + 0.5;
  uv = mix(fract(uv), 1.0 - fract(uv), mod(floor(uv), 2.0));

  // Explicit LOD: the slice edges would otherwise confuse the derivatives.
  vec3 color = textureLod(u_source, uv, 0.0).rgb;
  color = color * color + shimmer(vUv * vec2(u_aspect, 1.0));

  if (u_overlay > 0.0) {
    color *= 1.0 - 0.08 * (1.0 - abs(sin(slice * PI * 0.5 + 1.57))) * u_overlay;
    color = mix(color, vec3(1.0), 0.2 * (1.0 - abs(sin(slice * PI * 0.7 - 0.7))) * u_overlay);
  }
  outColor = vec4(grade(color), 1.0);
}`

/**
 * One direction of a Gaussian blur. Like CSS blur(), everything outside the
 * picture counts as transparent, so the edges fade out.
 */
export const BLUR_FRAG = `${HEAD}
uniform sampler2D u_source;
uniform vec2 u_step;   // one output pixel along the blur direction, in uv
// The kernel's right half: tap 0 is the centre, each later tap sits between two
// pixels so that linear filtering reads both at once.
uniform float u_offsets[${BLUR_TAPS}];
uniform float u_weights[${BLUR_TAPS}];
uniform float u_lod;
uniform vec2 u_sigmaUv;
uniform bool u_final;

float coverage(float x, float sigma) {
  // Logistic approximation of the Gaussian integral over 0..1
  float k = 1.702 / sigma;
  return 1.0 / (1.0 + exp(-k * x)) - 1.0 / (1.0 + exp(-k * (x - 1.0)));
}

vec3 tap(vec2 uv) {
  bool inside = all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
  return inside ? textureLod(u_source, uv, u_lod).rgb : vec3(0.0);
}

void main() {
  vec3 sum = tap(vUv) * u_weights[0];
  for (int i = 1; i < ${BLUR_TAPS}; i++) {
    vec2 offset = u_offsets[i] * u_step;
    sum += (tap(vUv + offset) + tap(vUv - offset)) * u_weights[i];
  }
  // Premultiplied: the picture is opaque, so alpha is the kernel's coverage.
  float alpha = u_final ? clamp(coverage(vUv.x, u_sigmaUv.x) * coverage(vUv.y, u_sigmaUv.y), 0.0, 1.0) : 1.0;
  outColor = vec4(u_final ? min(sum, alpha) : sum, alpha);
}`
