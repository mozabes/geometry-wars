// Every entity, bullet and particle is an instanced quad whose fragment evaluates a 2D SDF.
// The quad is just the bounding volume: no mesh geometry, the shape lives in the distance field.
//
// Instance layout (12 floats), must match putInstance() in game.ts:
//   a = (x, y, angle, halfExtentX)   b = (halfExtentY, shape, p0, p1)   c = (r, g, b, intensity)

struct VO {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,                       // local coord, world units
  @location(1) k: vec2f,                        // -1..1 across the quad, for edge fade
  @location(2) @interpolate(flat) shape: u32,
  @location(3) prm: vec2f,
  @location(4) col: vec4f,
};

@vertex fn vs(
  @builtin(vertex_index) vi: u32,
  @location(0) a: vec4f,
  @location(1) b: vec4f,
  @location(2) c: vec4f,
) -> VO {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
  );
  let k = corners[vi];
  let lp = k * vec2f(a.w, b.x);
  let cs = vec2f(cos(a.z), sin(a.z));
  let wp = a.xy + vec2f(lp.x * cs.x - lp.y * cs.y, lp.x * cs.y + lp.y * cs.x);
  var o: VO;
  o.pos = vec4f((wp - S.cam) / S.viewHalf, 0.0, 1.0);
  o.lp = lp;
  o.k = k;
  o.shape = u32(b.y + 0.5);
  o.prm = b.zw;
  o.col = c;
  return o;
}

const PI = 3.14159265;
const TH = 0.065; // neon stroke half-thickness

fn modf_(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }

fn rot(p: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y);
}

fn sdSeg(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// Unsigned distance to the outline of a regular n-gon with circumradius r.
fn polyOutline(p: vec2f, r: f32, n: f32) -> f32 {
  let an = PI / n;
  let bn = modf_(atan2(p.y, p.x), 2.0 * an);
  let ang = min(bn, 2.0 * an - bn);
  let q = length(p) * vec2f(cos(ang), sin(ang));
  return sdSeg(q, vec2f(r, 0.0), r * vec2f(cos(2.0 * an), sin(2.0 * an)));
}

// Signed star (after Inigo Quilez). n points, m in [2, n] controls sharpness.
fn sdStar(p0: vec2f, r: f32, n: f32, m: f32) -> f32 {
  let an = PI / n;
  let en = PI / m;
  let acs = vec2f(cos(an), sin(an));
  let ecs = vec2f(cos(en), sin(en));
  let bn = modf_(atan2(p0.x, p0.y), 2.0 * an) - an;
  var p = length(p0) * vec2f(cos(bn), abs(sin(bn)));
  p -= r * acs;
  p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y);
  return length(p) * sign(p.x);
}

fn ring(p: vec2f, r: f32) -> f32 { return abs(length(p) - r); }

// Returns e: negative inside the bright core, positive distance outside it.
fn shapeE(s: u32, p: vec2f, a: f32, b: f32) -> f32 {
  switch s {
    case 0u: { return ring(p, a) - TH; }                                  // ring
    case 1u: { return length(p) - a; }                                    // soft dot
    case 2u: { return sdSeg(p, vec2f(-a, 0.0), vec2f(a, 0.0)) - b; }      // capsule
    case 3u: {                                                            // player ship
      let q = vec2f(p.x, abs(p.y)) / a;
      var d = sdSeg(q, vec2f(1.15, 0.0), vec2f(-0.75, 0.8));
      d = min(d, sdSeg(q, vec2f(-0.75, 0.8), vec2f(-0.35, 0.0)));
      d = min(d, sdSeg(q, vec2f(0.5, 0.0), vec2f(-0.2, 0.28)));
      return d * a - TH;
    }
    case 4u: {                                                            // drifter: hex in hex
      let d = min(polyOutline(p, a, 6.0), polyOutline(rot(p, b), a * 0.48, 6.0));
      return d - TH;
    }
    case 5u: {                                                            // hunter: tri + inner spin tri
      let d = min(polyOutline(p, a, 3.0), polyOutline(rot(p, b), a * 0.42, 3.0));
      return d - TH;
    }
    case 6u: {                                                            // orbiter: linked pair
      let o = vec2f(a * 0.7, 0.0);
      var d = min(ring(p - o, a * 0.36), ring(p + o, a * 0.36));
      d = min(d, sdSeg(p, -o * 0.48, o * 0.48));
      return d - TH;
    }
    case 7u: {                                                            // lancer: needle rhombus
      let q = abs(p);
      var d = sdSeg(q, vec2f(a * 1.6, 0.0), vec2f(0.0, a * 0.42));
      // Charge line extends forward while aiming; b = charge 0..1.
      d = min(d, sdSeg(p, vec2f(-a * 0.8, 0.0), vec2f(a * (0.8 + b * 2.5), 0.0)) + (1.0 - b) * 4.0);
      return d - TH;
    }
    case 8u: {                                                            // hive: six-point star
      var d = abs(sdStar(p, a, 6.0, 3.2));
      d = min(d, ring(p, a * (0.32 + 0.06 * sin(b))));
      d = min(d, polyOutline(rot(p, -b * 0.3), a * 0.62, 6.0));
      return d - TH;
    }
    case 9u: {                                                            // shard pickup
      return min(polyOutline(p, a, 4.0) - TH * 0.7, length(p) - a * 0.22);
    }
    case 10u: {                                                           // pulsar: ring + spokes
      let q = abs(rot(p, b));
      var d = ring(p, a);
      d = min(d, sdSeg(q, vec2f(a * 0.25, 0.0), vec2f(a * 0.75, 0.0)));
      d = min(d, sdSeg(q, vec2f(0.0, a * 0.25), vec2f(0.0, a * 0.75)));
      d = min(d, ring(p, a * 0.12));
      return d - TH;
    }
    case 11u: { return ring(p, a) - b; }                                  // shockwave
    case 12u: {                                                           // spawn marker: dashed ring
      let ang = atan2(p.y, p.x) + b;
      let dash = step(0.5, fract(ang * 8.0 / (2.0 * PI)));
      return ring(p, a) - TH + dash * 5.0;
    }
    default: { return 100.0; }
  }
}

@fragment fn fs(in: VO) -> @location(0) vec4f {
  let e = shapeE(in.shape, in.lp, in.prm.x, in.prm.y);
  let px = S.pxWorld;
  let core = 1.0 - smoothstep(-px, px, e);
  let ee = max(e, 0.0);
  let glow = exp(-ee * 8.0) * 0.45 + exp(-ee * 2.0) * 0.12;
  let edge = 1.0 - smoothstep(0.75, 1.0, max(abs(in.k.x), abs(in.k.y)));
  let inten = in.col.w;
  let rgb = (in.col.rgb * (core * 1.7 + glow * edge) + vec3f(core * 0.45)) * inten;
  return vec4f(rgb, 0.0);
}
