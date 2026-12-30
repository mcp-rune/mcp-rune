/**
 * Loads an optional peer package for an integration the deployer configured.
 *
 * The tracing and error-tracking packages are optional peers (the packaging record): a
 * deployer who configures neither does not install them, so the integrations
 * import them only once configuration asks for them. When it does and the
 * package is absent, start-up fails with an error naming what to install
 * rather than a stack from the failed import.
 */

export class OptionalPackageMissingError extends Error {
  readonly packageName: string

  constructor(packageName: string, feature: string, install: readonly string[]) {
    super(
      `${feature} is configured, but the package ${packageName} is not installed. ` +
        `Install it with: npm install ${install.join(' ')}`
    )
    this.name = 'OptionalPackageMissingError'
    this.packageName = packageName
  }
}

function isMissing(error: unknown, packageName: string): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  return (
    (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') &&
    typeof message === 'string' &&
    message.includes(`'${packageName}'`)
  )
}

export async function importOptionalPackage<T>(
  packageName: string,
  feature: string,
  install: readonly string[],
  load: () => Promise<T>
): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if (isMissing(error, packageName)) {
      throw new OptionalPackageMissingError(packageName, feature, install)
    }
    throw error
  }
}
