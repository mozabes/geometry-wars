// Shared by grid.wgsl and entities.wgsl. Must match writeScene() in renderer.ts (64 bytes).
struct Scene {
  cam:      vec2f,
  viewHalf: vec2f,
  res:      vec2f,
  time:     f32,
  pxWorld:  f32,   // world units per pixel, for analytic AA
  arena:    vec2f, // arena half extents
  gridDims: vec2f, // node counts (nx, ny)
  gridCell: f32,
  heat:     f32,   // 0..1 intensity, tints the grid as the run escalates
  beat:     f32,   // 0..1, spikes on music onsets (Waveform mode)
  _pad:     f32,
};
@group(0) @binding(0) var<uniform> S: Scene;
