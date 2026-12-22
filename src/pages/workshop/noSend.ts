// A try-out sends nothing. index.html has a content policy that lets the page reach only its own files,
// this branch has no api/ folder, and every other request gets this answer in the page itself.
const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const own = url.origin === window.location.origin && !url.pathname.startsWith('/api/');
  if ((own && request.method === 'GET') || url.protocol === 'blob:') return real(input, init);
  return new Response(JSON.stringify({ error: 'This is a try-out: nothing is sent.' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
};
navigator.sendBeacon = () => false;
