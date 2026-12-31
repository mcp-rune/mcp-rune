// The package `dotenv`, which a scaffolded project installs and this
// repository does not, declared for the guide fences marked check=scaffold:
// check-fences.mjs resolves `dotenv` to this file for such a fence only. It
// declares exactly what the advanced template's server entry points use
// (`templates/advanced/__only_if_hasStdio__/src/servers/local.ts` and
// `templates/advanced/__only_if_hasHttp__/src/servers/remote.ts.ejs` in the
// mcp-rune-cli repository): the default export and its `config({ path, quiet })`.

declare const dotenv: {
  config(options?: { path?: string; quiet?: boolean }): {
    parsed?: Record<string, string>
    error?: Error
  }
}

export default dotenv
