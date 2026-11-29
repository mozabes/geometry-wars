import {
  BLEND_ADDITIVE, FULLSCREEN_VS, type GPU, HASH, LINEAR_CLAMP, TONEMAP, createTarget, fullscreenPass,
} from 'ygg-engine/gpu';
import { createBloom } from 'ygg-engine/post';
import commonSrc from './shaders/common.wgsl?raw';
import gridSrc from './shaders/grid.wgsl?raw';
import entitySrc from './shaders/entities.wgsl?raw';
import postSrc from './shaders/post.wgsl?raw';

export const INSTANCE_FLOATS = 12;
const INSTANCE_BYTES = INSTANCE_FLOATS * 4;
const HDR: GPUTextureFormat = 'rgba16float';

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
  const postMod = device.createShaderModule({ label: 'post', code: FULLSCREEN_VS + TONEMAP + HASH + postSrc });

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
    fragment: { module: entMod, entryPoint: 'fs', targets: [{ format: HDR, blend: BLEND_ADDITIVE }] },
  });

  const bloom = createBloom(device, { levels: 6, threshold: 0.6, ceiling: 30, falloff: 0.85, format: HDR });
  const compPipe = device.createRenderPipeline({
    label: 'composite', layout: 'auto',
    vertex: { module: postMod, entryPoint: 'vs' },
    fragment: { module: postMod, entryPoint: 'fs_comp', targets: [{ format }] },
  });

  const sampler = device.createSampler(LINEAR_CLAMP);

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
  let compBG!: GPUBindGroup;

  function resize() {
    if (canvas.width === w && canvas.height === h && hdrTex) return;
    w = canvas.width; h = canvas.height;
    hdrTex?.destroy();
    hdrTex = createTarget(device, w, h, HDR, 'hdr');
    hdrView = hdrTex.createView();
    bloom.resize(hdrView, w, h);
    compBG = device.createBindGroup({
      layout: compPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: hdrView },
        { binding: 3, resource: bloom.output },
        { binding: 4, resource: { buffer: compBuf } },
      ],
    });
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

      bloom.encode(enc);
      fullscreenPass(enc, context.getCurrentTexture().createView(), compPipe, compBG, 'clear');

      device.queue.submit([enc.finish()]);
    },

    async debugReadRow(y, which = -1) {
      const l = bloom.levels[which];
      const src = which < 0 ? { tex: hdrTex!, w, h } : { tex: l.texture, w: l.width, h: l.height };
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
