/**
 * Options the app registries refuse because the apps read and write through
 * the `ToolRegistry`'s data layer: each names where that setting goes.
 */
const TOOL_REGISTRY_OPTIONS: Record<string, string> = {
  apiUrl: "the ToolRegistry's createApiClient, which builds the client for its API",
  createApiClient: "the ToolRegistry's createApiClient, which takes the token alone",
  dataLayer: "the ToolRegistry's dataLayer",
  defaultConvention: "the ToolRegistry's defaultConvention",
  apiNamespace: "the ToolRegistry's namespace",
  defaultShaper: "the ToolRegistry's defaultShaper",
  searchGroups: "the ToolRegistry's searchGroups",
  getAccessToken: 'createDataLayer, which createServer builds from the ToolRegistry'
}

/** Throw when `options` holds a setting that belongs on the `ToolRegistry`. */
export function refuseToolRegistryOptions(
  caller: string,
  options: object,
  accepted: readonly string[] = []
): void {
  for (const option of Object.keys(options)) {
    const destination = TOOL_REGISTRY_OPTIONS[option]
    if (destination && !accepted.includes(option)) {
      throw new Error(`${caller} does not take "${option}": set it on ${destination}`)
    }
  }
}
