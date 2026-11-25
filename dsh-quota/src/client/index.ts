/**
 * 「公司额度」插件浏览器半：只保留 `company-quota` 词典注册。
 *
 * 该插件原先还会在设置面板注册一个「公司额度」分区（settings.section）。
 * 分区的额度/日历数据已并入「Token 日历」插件的公司额度页签，设置页不再需要
 * 第二个入口，因此这里不注册任何插槽。
 *
 * 宿主半（额度采样、token-cache.json 落盘、/api/company-quota 路由）不在此文件，
 * 完全不受影响。
 * @module dsh-plugin-company-quota/client
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 仅类型：拉取 locale 插件的 Context 合并（ctx.locale）。
import type {} from '@deepseek-ai/dsh-client-locale/client'
// 仅类型：让下面的 LocaleNamespaceMap 声明合并到插槽包。
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { NS, en, zh, type CompanyQuotaKey } from './locales.ts'

export type { CompanyQuotaKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 「公司额度」分区的文案（设置分区已移除，词典保留给可能的复用）。 */
    'company-quota': CompanyQuotaKey
  }
}

/** 所需服务：词典注册表。 */
export const inject = ['locale']

/**
 * 客户端插件主体：仅注册词典，不向设置面板注册任何分区。
 * @param ctx - 客户端根上下文。
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-plugin-company-quota: dictionaries')
}
