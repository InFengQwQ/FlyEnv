import { AppI18n } from '@lang/runtime'
import { createT } from '../lang'

export const t = createT(() => AppI18n?.()?.global?.locale ?? 'en')
