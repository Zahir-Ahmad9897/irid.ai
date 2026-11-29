export function postLoginDestination(value) {
  if (typeof value !== 'string' || !value.startsWith('/accept-invitation?')) return '/welcome';
  const url = new URL(value, 'https://local.invalid');
  const id = url.searchParams.get('id');
  return id && id.length <= 256 ? `/accept-invitation?id=${encodeURIComponent(id)}` : '/welcome';
}
