// The demo shop's environments. Each runs as its own shop on its own port and address; browsers (and Playwright MCP)
// resolve every *.localhost name to this machine, so no hosts file entry is needed.
export const ENVIRONMENTS = {
  develop: { name: 'develop', label: 'Develop', port: 4101, url: 'http://develop.shop.localhost:4101' },
  staging: { name: 'staging', label: 'Staging', port: 4102, url: 'http://staging.shop.localhost:4102' },
};

/** develop / dev / development → Develop, staging / stage → Staging, anything else → null (no environment). */
export function shopEnvironment(name) {
  const n = String(name ?? '').trim().toLowerCase();
  if (/^dev(elop(ment)?)?$/.test(n)) return ENVIRONMENTS.develop;
  if (/^stag(e|ing)$/.test(n)) return ENVIRONMENTS.staging;
  return null;
}
