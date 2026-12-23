// O build gera um único index.html; guardá-lo já basta para abrir offline.
const CACHE = "assistente-ia-v1";
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const store = (key, res) => {
  const copy = res.clone();
  return caches.open(CACHE).then((c) => c.put(key, copy));
};

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;

  // Página: rede primeiro, para sempre pegar a versão nova; cache quando offline.
  if (request.mode === "navigate") {
    e.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) e.waitUntil(store("/", res));
          return res;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }

  // Leitor de PDF: depois do primeiro uso, funciona offline.
  if (new URL(request.url).pathname.startsWith("/pdfjs/")) {
    e.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) e.waitUntil(store(request, res));
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Imagens (ícones e avatar): cache primeiro.
  if (request.destination === "image") {
    e.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            if (res.ok || res.type === "opaque") e.waitUntil(store(request, res));
            return res;
          })
      )
    );
  }
});
