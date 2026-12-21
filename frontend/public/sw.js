/*
 * Service worker di Languorino.
 *
 * Serve perche' Chrome su Android installi l'app come app vera (WebAPK) e non
 * come semplice collegamento: solo cosi' Languorino compare nel tasto
 * Condividi (share_target del manifest, ADR 0034). Scontrino, che ce l'ha,
 * compariva; Languorino senza no.
 *
 * Niente cache: le pagine arrivano sempre dalla rete come prima. Solo se la
 * rete manca una pagina risponde con un avviso invece dell'errore del browser.
 * File servito cosi' com'e' da public/: niente build, niente import.
 */

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

const OFFLINE_PAGE = `<!doctype html>
<html lang="it"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Languorino</title>
<style>body{font-family:system-ui,sans-serif;background:#faf8ff;color:#1a1b20;
display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}</style>
</head><body><div><h1>Sei offline</h1>
<p>Languorino ha bisogno della rete. Riprova quando sei di nuovo connesso.</p></div></body></html>`

self.addEventListener('fetch', (event) => {
  // Solo le pagine: API, immagini e file dell'app passano senza toccarli.
  if (event.request.mode !== 'navigate') return
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(OFFLINE_PAGE, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    ),
  )
})
