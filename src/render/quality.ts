export type QualityName = 'low' | 'medium' | 'high' | 'ultra'
export interface Quality {
  label: string; pixelRatio: number; msaa: number; bake: number; texMax: number; atmoSteps: number; coronaSteps: number; bhSteps: number; bhScale: number
  /** 星云：密度体积边长、视线步数、相对渲染分辨率的比例 */
  nebVol: number; nebSteps: number; nebScale: number
  skySize: number; stars: number; galaxy: number; belt: number; sphere: number; dof: number; mblur: number; gasSteps: number; octaves: number; fxaa: boolean; aniso: number
}
export const QUALITY: Record<QualityName, Quality> = {
  low: { label: '低', pixelRatio: 0.75, msaa: 0, bake: 512, texMax: 2048, atmoSteps: 8, coronaSteps: 20, bhSteps: 90, bhScale: 0.7, nebVol: 96, nebSteps: 48, nebScale: 0.4, skySize: 512, stars: 12000, galaxy: 100000, belt: 1200, sphere: 96, dof: 20, mblur: 6, gasSteps: 26, octaves: 7, fxaa: true, aniso: 2 },
  medium: { label: '中', pixelRatio: 1, msaa: 2, bake: 1024, texMax: 4096, atmoSteps: 12, coronaSteps: 32, bhSteps: 150, bhScale: 0.6, nebVol: 128, nebSteps: 72, nebScale: 0.5, skySize: 1024, stars: 25000, galaxy: 250000, belt: 2500, sphere: 160, dof: 32, mblur: 8, gasSteps: 40, octaves: 9, fxaa: false, aniso: 4 },
  high: { label: '高', pixelRatio: 1.25, msaa: 4, bake: 2048, texMax: 4096, atmoSteps: 16, coronaSteps: 48, bhSteps: 220, bhScale: 0.55, nebVol: 160, nebSteps: 104, nebScale: 0.5, skySize: 1536, stars: 41000, galaxy: 500000, belt: 4000, sphere: 256, dof: 48, mblur: 12, gasSteps: 56, octaves: 10, fxaa: false, aniso: 8 },
  ultra: { label: '极致', pixelRatio: 2, msaa: 4, bake: 4096, texMax: 4096, atmoSteps: 24, coronaSteps: 72, bhSteps: 320, bhScale: 0.46, nebVol: 224, nebSteps: 150, nebScale: 0.5, skySize: 2048, stars: 41000, galaxy: 1000000, belt: 6000, sphere: 384, dof: 72, mblur: 16, gasSteps: 72, octaves: 11, fxaa: false, aniso: 16 },
}
