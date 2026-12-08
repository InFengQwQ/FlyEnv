import { defineAsyncComponent } from 'vue'
import type { AllAppModule, AppModuleItem } from '@/core/type'

export const typeFlag = 'strata' as AllAppModule
export const title = 'Strata'
export const icon = () => import('./strata.svg?raw')

const module = {
  moduleType: 'ai',
  typeFlag,
  label: title,
  icon: icon(),
  index: defineAsyncComponent(() => import('./Index.vue')),
  aside: defineAsyncComponent(() => import('./aside.vue')),
  asideIndex: 73,
  isService: true,
  isTray: true,
  customVersionDir: false,
  platform: ['Windows', 'Linux', 'macOS']
} as unknown as AppModuleItem

export default module
