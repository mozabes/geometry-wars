// The floor: an SDF of grid lines, domain-warped by a spring-mass displacement field.
@group(0) @binding(1) var<storage, read> disp: array<vec2f>;

struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO;
  o.pos = vec4f(p[i], 0.0, 1.0);
  o.ndc = p[i];
  return o;
}

fn node(ix: i32, iy: i32) -> vec2f {
  let nx = i32(S.gridDims.x);
  let ny = i32(S.gridDims.y);
  return disp[clamp(iy, 0, ny - 1) * nx + clamp(ix, 0, nx - 1)];
}

fn sampleDisp(p: vec2f) -> vec2f {
  let g = (p + S.arena) / S.gridCell;
  let i = floor(g);
  let f = g - i;
  let ix = i32(i.x);
  let iy = i32(i.y);
  let a = node(ix, iy);
  let b = node(ix + 1, iy);
  let c = node(ix, iy + 1);
  let d = node(ix + 1, iy + 1);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

fn lineDist(q: vec2f, spacing: f32) -> f32 {
  let g = (q + S.arena) / spacing;
  let f = abs(fract(g + 0.5) - 0.5) * spacing;
  return min(f.x, f.y);
}

@fragment fn fs(in: VO) -> @location(0) vec4f {
  let p = S.cam + in.ndc * S.viewHalf;
  // Two fixed-point steps approximate the inverse warp (q such that q + disp(q) = p).
  var q = p - sampleDisp(p);
  q = p - sampleDisp(q);
  let dsp = sampleDisp(q);
  let stretch = clamp(length(dsp), 0.0, 2.0);
  let px = S.pxWorld;

  let dMinor = lineDist(q, S.gridCell);
  let dMajor = lineDist(q, S.gridCell * 4.0);
  let minor = 1.0 - smoothstep(0.0, px * 1.1 + 0.01, dMinor);
  let major = 1.0 - smoothstep(0.0, px * 1.4 + 0.025, dMajor);
  let haze  = exp(-dMajor * 4.0) * 0.18 + exp(-dMinor * 9.0) * 0.06;

  let cool = mix(vec3f(0.08, 0.10, 0.55), vec3f(0.30, 0.06, 0.45), S.heat);
  let hot  = vec3f(0.55, 0.35, 1.0);
  var col = cool * (minor * 0.12 + major * 0.38 + haze * 0.6) * (1.0 + stretch * 3.5);
  col += hot * stretch * stretch * (minor + major) * 1.2;

  col *= 1.0 + S.beat * 0.4;
  col += hot * S.beat * major * 0.12;

  // Outside the arena the lattice fades into the void.
  let dq = abs(q) - S.arena;
  let outside = max(dq.x, dq.y);
  col *= select(1.0, exp(-outside * 0.6) * 0.25, outside > 0.0);

  // Arena wall, warped along with everything else.
  let rd = abs(length(max(dq, vec2f(0.0))) + min(max(dq.x, dq.y), 0.0));
  let wallCore = 1.0 - smoothstep(0.0, px * 1.5 + 0.06, rd);
  col += vec3f(0.35, 0.55, 1.0) * (wallCore * 1.6 + exp(-rd * 2.5) * 0.25) * (1.0 + stretch);

  // Faint void tint so black isn't dead.
  col += vec3f(0.006, 0.004, 0.016);
  return vec4f(col, 1.0);
}
