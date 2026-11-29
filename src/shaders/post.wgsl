// Bloom (threshold + downsample chain + tent upsample) and the final composite.
struct PP { texel: vec2f, mode: f32, strength: f32 };
struct Comp { res: vec2f, time: f32, flash: f32, bloom: f32, chroma: f32, _pad: vec2f };

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<uniform> P: PP;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> C: Comp;

struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO;
  o.pos = vec4f(p[i], 0.0, 1.0);
  o.uv = vec2f(p[i].x * 0.5 + 0.5, 0.5 - p[i].y * 0.5);
  return o;
}

fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(src, samp, uv, 0.0).rgb; }

@fragment fn fs_down(in: VO) -> @location(0) vec4f {
  let t = P.texel;
  var c = (tap(in.uv + vec2f(-t.x, -t.y)) + tap(in.uv + vec2f(t.x, -t.y)) +
           tap(in.uv + vec2f(-t.x, t.y)) + tap(in.uv + t)) * 0.25;
  if (P.mode > 0.5) {
    c = min(c, vec3f(30.0));
    let br = max(c.r, max(c.g, c.b));
    c *= max(br - 0.6, 0.0) / max(br, 1e-4);
  }
  return vec4f(c, 1.0);
}

@fragment fn fs_up(in: VO) -> @location(0) vec4f {
  let t = P.texel;
  var c = tap(in.uv) * 4.0;
  c += (tap(in.uv + vec2f(t.x, 0.0)) + tap(in.uv - vec2f(t.x, 0.0)) +
        tap(in.uv + vec2f(0.0, t.y)) + tap(in.uv - vec2f(0.0, t.y))) * 2.0;
  c += tap(in.uv + t) + tap(in.uv - t) + tap(in.uv + vec2f(t.x, -t.y)) + tap(in.uv + vec2f(-t.x, t.y));
  return vec4f(c / 16.0 * P.strength, 1.0);
}

fn aces(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }

@fragment fn fs_comp(in: VO) -> @location(0) vec4f {
  let d = in.uv - 0.5;
  let off = d * C.chroma * (0.4 + dot(d, d) * 2.0);
  let r = textureSampleLevel(src, samp, in.uv + off, 0.0).r;
  let g = textureSampleLevel(src, samp, in.uv, 0.0).g;
  let b = textureSampleLevel(src, samp, in.uv - off, 0.0).b;
  let bl = textureSampleLevel(bloomTex, samp, in.uv, 0.0).rgb;
  var col = vec3f(r, g, b) + bl * C.bloom + vec3f(C.flash);
  col = aces(col);
  col *= 1.0 - dot(d, d) * 0.85;
  col = pow(col, vec3f(1.0 / 2.2));
  col += (hash(in.uv * C.res + fract(C.time) * 91.0) - 0.5) * (2.0 / 255.0);
  return vec4f(col, 1.0);
}
