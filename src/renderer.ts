import type { GPU } from 'ygg-engine';
import commonSrc from './shaders/common.wgsl?raw';
import gridSrc from './shaders/grid.wgsl?raw';
import entitySrc from './shaders/entities.wgsl?raw';
import postSrc from './shaders/post.wgsl?raw';

export const INSTANCE_FLOATS = 12;
const INSTANCE_BYTES = INSTANCE_FLOATS * 4;
const HDR: GPUTextureFormat = 'rgba16float';
const BLOOM_LEVELS = 6;

export interface GridInfo { nx: number; ny: number; cell: number; aw: number; ah: number }

export interface FrameInput {
  cam: [number, number];
  viewHalf: [number, number];
  time: number;
  heat: number;
  beat: number;
  flash: number;
  chroma: number;
  instances: Float32Array<ArrayBuffer>;
  instanceCount: number;
  gridDisp: Float32Array<ArrayBuffer>;
}

export interface GameRenderer {
  render(f: FrameInput): void;
  /** Debug: read back a row of HDR pixels (rgba16f as raw u16) at y. */
  debugReadRow(y: number, which?: number): Promise<Uint16Array>;
}

export function createGameRenderer(gpu: GPU, maxInstances: number, grid: GridInfo): GameRenderer {
  const { device, context, format, canvas } = gpu;

  const sceneBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const sceneData = new Float32Array(16);
  const gridBuf = device.createBuffer({ size: grid.nx * grid.ny * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const instBuf = device.createBuffer({ size: maxInstances * INSTANCE_BYTES, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const compBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const compData = new Float32Array(8);

  const gridMod = device.createShaderModule({ label: 'grid', code: commonSrc + gridSrc });
  const entMod = device.createShaderModule({ label: 'entities', code: commonSrc + entitySrc });
  const postMod = device.createShaderModule({ label: 'post', code: postSrc });

  const additive: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  };

  const gridPipe = device.createRenderPipeline({
    label: 'grid', layout: 'auto',
    vertex: { module: gridMod, entryPoint: 'vs' },
    fragment: { module: gridMod, entryPoint: 'fs', targets: [{ format: HDR }] },
  });

  const entPipe = device.createRenderPipeline({
    label: 'entities', layout: 'auto',
    vertex: {
      module: entMod, entryPoint: 'vs',
      buffers: [{
        arrayStride: INSTANCE_BYTES, stepMode: 'instance',
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x4' },
          { shaderLocation: 1, offset: 16, format: 'float32x4' },
          { shaderLocation: 2, offset: 32, format: 'float32x4' },
        ],
      }],
    },
    fragment: { module: entMod, entryPoint: 'fs', targets: [{ format: HDR, blend: additive }] },
  });

  const downPipe = device.createRenderPipeline({
    label: 'bloom-down', layout: 'auto',
    vertex: { module: postMod, entryPoint: 'vs' },
    fragment: { module: postMod, entryPoint: 'fs_down', targets: [{ format: HDR }] },
  });
  const upPipe = device.createRenderPipeline({
    label: 'bloom-up', layout: 'auto',
    vertex: { module: postMod, entryPoint: 'vs' },
    fragment: { module: postMod, entryPoint: 'fs_up', targets: [{ format: HDR, blend: additive }] },
  });
  const compPipe = device.createRenderPipeline({
    label: 'composite', layout: 'auto',
    vertex: { module: postMod, entryPoint: 'vs' },
    fragment: { module: postMod, entryPoint: 'fs_comp', targets: [{ format }] },
  });

  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

  const gridBG = device.createBindGroup({
    layout: gridPipe.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: sceneBuf } }, { binding: 1, resource: { buffer: gridBuf } }],
  });
  const entBG = device.createBindGroup({
    layout: entPipe.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: sceneBuf } }],
  });

  // ─── Size-dependent resources ─────────────────────────────

  let w = 0, h = 0;
  let hdrTex: GPUTexture | null = null;
  let hdrView!: GPUTextureView;
  let mips: { tex: GPUTexture; view: GPUTextureView; w: number; h: number }[] = [];
  let downBGs: GPUBindGroup[] = [];
  let upBGs: GPUBindGroup[] = [];
  let compBG!: GPUBindGroup;
  let ppBufs: GPUBuffer[] = [];

  function makeTex(tw: number, th: number) {
    const tex = device.createTexture({
      size: [tw, th], format: HDR,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    return { tex, view: tex.createView(), w: tw, h: th };
  }

  function ppBuffer(texelX: number, texelY: number, mode: number, strength: number) {
    const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, new Float32Array([texelX, texelY, mode, strength]));
    ppBufs.push(b);
    return b;
  }

  function resize() {
    if (canvas.width === w && canvas.height === h && hdrTex) return;
    w = canvas.width; h = canvas.height;
    hdrTex?.destroy();
    for (const m of mips) m.tex.destroy();
    for (const b of ppBufs) b.destroy();
    ppBufs = [];

    const hdr = makeTex(w, h);
    hdrTex = hdr.tex; hdrView = hdr.view;
    mips = [];
    let mw = w, mh = h;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
      mips.push(makeTex(mw, mh));
      if (mw <= 4 || mh <= 4) break;
    }

    downBGs = mips.map((_, i) => {
      const srcW = i === 0 ? w : mips[i - 1].w;
      const srcH = i === 0 ? h : mips[i - 1].h;
      const srcView = i === 0 ? hdrView : mips[i - 1].view;
      return device.createBindGroup({
        layout: downPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: sampler },
          { binding: 1, resource: srcView },
          { binding: 2, resource: { buffer: ppBuffer(1 / srcW, 1 / srcH, i === 0 ? 1 : 0, 1) } },
        ],
      });
    });
    // upBGs[i] reads mips[i] and adds into mips[i-1].
    upBGs = mips.map((m, i) => device.createBindGroup({
      layout: upPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: m.view },
        { binding: 2, resource: { buffer: ppBuffer(1 / m.w, 1 / m.h, 0, i === 0 ? 1 : 0.85) } },
      ],
    }));
    compBG = device.createBindGroup({
      layout: compPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: hdrView },
        { binding: 3, resource: mips[0].view },
        { binding: 4, resource: { buffer: compBuf } },
      ],
    });
  }

  function fullscreen(enc: GPUCommandEncoder, view: GPUTextureView, pipe: GPURenderPipeline, bg: GPUBindGroup, load: GPULoadOp) {
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view, loadOp: load, storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
  }

  return {
    render(f) {
      resize();

      sceneData.set([
        f.cam[0], f.cam[1], f.viewHalf[0], f.viewHalf[1],
        w, h, f.time, (f.viewHalf[1] * 2) / h,
        grid.aw, grid.ah, grid.nx, grid.ny,
        grid.cell, f.heat, f.beat, 0,
      ]);
      device.queue.writeBuffer(sceneBuf, 0, sceneData);
      device.queue.writeBuffer(gridBuf, 0, f.gridDisp);
      const count = Math.min(f.instanceCount, maxInstances);
      if (count > 0) device.queue.writeBuffer(instBuf, 0, f.instances, 0, count * INSTANCE_FLOATS);
      compData.set([w, h, f.time, f.flash, 0.55, f.chroma, 0, 0]);
      device.queue.writeBuffer(compBuf, 0, compData);

      const enc = device.createCommandEncoder();

      const scene = enc.beginRenderPass({
        colorAttachments: [{ view: hdrView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      scene.setPipeline(gridPipe);
      scene.setBindGroup(0, gridBG);
      scene.draw(3);
      if (count > 0) {
        scene.setPipeline(entPipe);
        scene.setBindGroup(0, entBG);
        scene.setVertexBuffer(0, instBuf);
        scene.draw(6, count);
      }
      scene.end();

      for (let i = 0; i < mips.length; i++) fullscreen(enc, mips[i].view, downPipe, downBGs[i], 'clear');
      for (let i = mips.length - 1; i >= 1; i--) fullscreen(enc, mips[i - 1].view, upPipe, upBGs[i], 'load');
      fullscreen(enc, context.getCurrentTexture().createView(), compPipe, compBG, 'clear');

      device.queue.submit([enc.finish()]);
    },

    async debugReadRow(y, which = -1) {
      const src = which < 0 ? { tex: hdrTex!, w, h } : mips[which];
      const bpr = Math.ceil((src.w * 8) / 256) * 256;
      const buf = device.createBuffer({ size: bpr, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: src.tex, origin: [0, Math.min(y, src.h - 1)] }, { buffer: buf, bytesPerRow: bpr }, [src.w, 1]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(GPUMapMode.READ);
      const out = new Uint16Array(buf.getMappedRange().slice(0, src.w * 8));
      buf.destroy();
      return out;
    },
  };
}
