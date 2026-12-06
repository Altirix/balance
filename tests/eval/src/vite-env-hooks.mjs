// Module hook of `vite-env.mjs`: `import.meta.env` in the app's sources becomes `{}`.
export async function load(url, context, next) {
  const result = await next(url, context);
  if (url.includes('/apps/web/src/') && result.source !== undefined && result.source !== null) {
    const source = String(result.source).replaceAll('import.meta.env', '({})');
    return { ...result, source };
  }
  return result;
}
