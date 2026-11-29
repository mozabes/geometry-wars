// Final composite: chromatic aberration, bloom add, flash, ACES, vignette, dither.
// Bloom itself is ygg-engine/post. Prepended with ygg-engine's FULLSCREEN_VS,
// TONEMAP and HASH.
struct Comp { res: vec2f, time: f32, flash: f32, bloom: f32, chroma: f32, _pad: vec2f };

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> C: Comp;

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
  col = to_srgb(col);
  col += (hash21(in.uv * C.res + fract(C.time) * 91.0) - 0.5) * (2.0 / 255.0);
  return vec4f(col, 1.0);
}
