import { createContext, use } from 'react'
import type { FeatureId, Schema } from './api/client'

// Environment-specific values fetched from the server at runtime, and which features are on. ConfigProvider in
// config.tsx does the fetching; this lives in its own file because a module exporting both a component and a hook
// breaks Fast Refresh.
export type AppConfig = Schema<'Config'>

export type ConfigState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'loaded'; config: AppConfig }

export const ConfigContext = createContext<ConfigState>({ kind: 'loading' })

/**
 * Returns a function building the public URL of a static asset from its key in the assets bucket.
 * Because the configuration arrives over the network, the URL is undefined until it has been
 * fetched, and consumers render without one until then.
 */
export function useAssetUrl(): (key: string) => string | undefined {
  const state = use(ConfigContext)
  return (key: string) => (state.kind === 'loaded' ? `https://${state.config.assetsDomain}/${key}` : undefined)
}

/**
 * Returns whether a feature flag is on (see docs/design/server/features.md), or undefined until that's known. Until then, a
 * page that depends on a flag shows nothing that differs between its two versions, e.g. only that it's loading, rather
 * than one version of itself before switching to the other. When the configuration can't be fetched, every flag is off,
 * since off is the safe option.
 */
export function useFeature(id: FeatureId): boolean | undefined {
  const state = use(ConfigContext)
  if (state.kind === 'loading') return undefined
  return state.kind === 'loaded' && state.config.features[id] === true
}

/**
 * Cloudflare Turnstile's site key, for the "Appliquer" form and the login form: undefined until the configuration is
 * fetched, or if it can't be.
 */
export function useTurnstileSiteKey(): string | undefined {
  const state = use(ConfigContext)
  return state.kind === 'loaded' ? state.config.turnstileSiteKey : undefined
}

/**
 * The address of the page that shows the chat, for Home to embed: undefined until that's known, and null when there's
 * none, or when the configuration can't be fetched.
 */
export function useChatAddress(): string | null | undefined {
  const state = use(ConfigContext)
  if (state.kind === 'loading') return undefined
  return state.kind === 'loaded' ? state.config.chatAddress : null
}

/**
 * The environment's stamp, e.g. "DEV" or "TEST" (see "Environment" in docs/design/client/architecture.md): undefined in
 * production, and until the configuration is fetched, or if it can't be.
 */
export function useEnvironmentStamp(): string | undefined {
  const environment = useEnvironment()
  if (environment === undefined || environment === 'production') return undefined
  return environment === 'development' ? 'DEV' : environment.toUpperCase()
}

/**
 * The server's environment, e.g. "production" or "test" (see "Environment" in docs/design/client/architecture.md):
 * undefined until the configuration is fetched, or if it can't be.
 */
function useEnvironment(): string | undefined {
  const state = use(ConfigContext)
  return state.kind === 'loaded' ? state.config.environment : undefined
}
