/** The package version, read from package.json at runtime. */
export const VERSION: string = (() => {
  try {
    return String(require('../package.json').version)
  } catch {
    return '0.0.0'
  }
})()
