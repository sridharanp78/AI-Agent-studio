export function matchCredentialRoute(pathname) {
  const collection = pathname.match(/^\/api\/agents\/([\w-]+)\/credentials$/);
  if (collection) return { type: "collection", agentId: collection[1] };
  const active = pathname.match(/^\/api\/agents\/([\w-]+)\/credentials\/active$/);
  if (active) return { type: "active", agentId: active[1] };
  const item = pathname.match(/^\/api\/agents\/([\w-]+)\/credentials\/([\w-]+)$/);
  if (item) return { type: "item", agentId: item[1], credentialId: item[2] };
  return null;
}
