import { createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/theme.css'
import '../src/index.css'
import '../src/App.css'
import '../src/DesktopLayout.css'
import '../src/views/canvas/CanvasEditor.css'
import { api } from '../src/api.ts'
import { useWorkbench } from '../src/store.ts'
import { CanvasComfyNode } from '../src/views/canvas/workflow/CanvasComfyNode.tsx'

const mockThumb =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f9a8d4"/><stop offset="1" stop-color="#93c5fd"/></linearGradient></defs><rect width="120" height="120" fill="url(#g)"/><circle cx="60" cy="48" r="22" fill="#fff" opacity=".88"/><rect x="28" y="76" width="64" height="24" rx="12" fill="#fff" opacity=".88"/></svg>',
  )

const mockWorkflows = [
  {
    id: 'wf-upscale',
    title: 'SeedVR2+TTP放大+HYPIR图像2K4K8K超高清放大降噪修复强化质感加强',
    formFields: [
      { nodeId: '10', input: 'seed', label: '随机编号' },
      { nodeId: '11', input: 'image', label: '要处理的图片' },
    ],
    graph: {
      '10': { class_type: 'KSampler', inputs: { seed: 902997936208790 } },
      '11': { class_type: 'LoadImage', inputs: { image: 'sample.png' } },
    },
  },
  {
    id: 'wf-complex',
    title: '电商主图光影重塑与细节高清修复工作流',
    graph: {
      '1': { class_type: 'LoadImage', inputs: { image: 'product.png' } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: '高级奶油风柔光，突出材质细节' } },
      '3': { class_type: 'KSampler', inputs: { seed: 423189012, steps: 24, cfg: 6.5, denoise: 0.45, sampler_name: 'dpmpp_2m' } },
      '4': { class_type: 'ImageScale', inputs: { width: 1024, height: 1024, upscale_by: 2 } },
      '5': { class_type: 'FlagNode', inputs: { keep_alpha: true } },
    },
  },
]

window.queuedCalls = []
api.listComfyWorkflows = async () => mockWorkflows
api.getAppPreferences = async () => ({ comfyServerUrl: 'http://127.0.0.1:8188', comfyTimeoutSecs: 180 })
api.queueComfyWorkflow = async (url, graph, inputs) => {
  window.queuedCalls.push({ url, graph, inputs })
  return 'job-1'
}

useWorkbench.setState({
  tab: 'canvas',
  imageCache: { 'D:/素材/春季连衣裙精修主图_01.png': mockThumb },
  ensureCanvasPreview: async () => undefined,
})

function DemoCard({ id, workflowId, images, latestComfyResult, selected = true }) {
  const [data, setData] = useState({ workflowId, comfyFields: {}, comfyImages: {} })
  return createElement(
    'div',
    {
      id,
      className: `react-flow__node ${selected ? 'selected' : ''}`,
      style: { position: 'relative', display: 'inline-block' },
    },
    createElement(
      'div',
      {
        className: 'nx-node specialist-node-card canvas-kind-comfy_flow',
        style: selected
          ? { borderColor: 'var(--desktop-accent)', boxShadow: '0 0 0 1px var(--desktop-accent), var(--c-shadow-card)' }
          : undefined,
      },
      createElement('div', {
        className: 'xm-handle target',
        style: {
          position: 'absolute',
          top: '50%',
          left: '-7px',
          transform: 'translateY(-50%)',
          borderRadius: '50%',
          background: 'var(--desktop-panel)',
        },
      }),
      createElement(CanvasComfyNode, {
        data,
        images,
        latestComfyResult,
        onChange: (patch) => setData((prev) => ({ ...prev, ...patch })),
        onDelete: () => { window.deletedId = id },
      }),
      selected
        ? createElement(
          'div',
          {
            className: 'canvas-node-resize-control react-flow__resize-control handle bottom right',
            style: { position: 'absolute' },
          },
          createElement('button', { type: 'button', className: 'canvas-node-size-grip', 'aria-label': '调整节点大小' }, createElement('span')),
        )
        : null,
    ),
  )
}

function Harness() {
  return createElement(
    'div',
    { className: 'shell', style: { minHeight: '100vh', display: 'block', background: 'var(--c-bg)' } },
    createElement(
      'div',
      { className: 'main', style: { padding: '28px', minHeight: '100vh', backgroundImage: 'var(--c-pink-blobs-stage, none)' } },
      createElement(
        'div',
        { className: 'canvas-fullscreen', style: { background: 'transparent' } },
        createElement(
          'div',
          {
            className: 'canvas-stage-full',
            style: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '28px' },
          },
          createElement(DemoCard, { id: 'card-upscale', workflowId: 'wf-upscale', images: [] }),
          createElement(DemoCard, {
            id: 'card-connected',
            workflowId: 'wf-upscale',
            images: ['D:/素材/春季连衣裙精修主图_01.png'],
            selected: false,
          }),
          createElement(DemoCard, {
            id: 'card-complex',
            workflowId: 'wf-complex',
            images: ['D:/素材/春季连衣裙精修主图_01.png'],
            selected: false,
          }),
          createElement(DemoCard, {
            id: 'card-running',
            workflowId: 'wf-upscale',
            images: ['D:/素材/春季连衣裙精修主图_01.png'],
            latestComfyResult: {
              id: 'res-1',
              outcome: { startedAt: Date.now(), phase: 'waiting', run: { id: 'r1', url: 'http://127.0.0.1:8188', deadline: Date.now() + 60000 } },
            },
            selected: false,
          }),
        ),
      ),
    ),
  )
}

createRoot(document.getElementById('root')).render(createElement(Harness))
