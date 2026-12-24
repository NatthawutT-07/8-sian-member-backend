export function allowedOriginsFor(config) {
  const origins = new Set(
    [config.origin, config.posOrigin, config.pos2Origin, config.pos3Origin].filter(Boolean),
  );
  if (config.production) return [...origins];
  // Vite may advertise 127.0.0.1 while local .env files use localhost.
  // Expand only configured loopback origins, keeping their scheme and port.
  for (const origin of [...origins]) {
    try {
      const url = new URL(origin);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      )
        continue;
      if (!['localhost', '127.0.0.1'].includes(url.hostname)) continue;
      url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
      origins.add(url.origin);
    } catch {
      /* Invalid configured origins never grant an additional origin. */
    }
  }
  return [...origins];
}
