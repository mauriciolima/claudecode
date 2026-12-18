/* Media & info tiles: web/video embed, app launcher, weather, news, clock. */
(function (global) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Web / video ----------
  // Turns normal YouTube links into embeddable player links, leaves other URLs alone
  function embedUrl(raw) {
    let url;
    try { url = new URL(raw.trim()); } catch (e) { return null; }
    const host = url.hostname.replace(/^www\.|^m\./, '');
    const yt = (id, list) => {
      const q = 'playsinline=1&rel=0' + (list ? '&list=' + encodeURIComponent(list) : '');
      return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}?${q}` : `https://www.youtube.com/embed/videoseries?${q}`;
    };
    if (host === 'youtu.be') return yt(url.pathname.slice(1), url.searchParams.get('list'));
    if (host === 'youtube.com' || host === 'music.youtube.com') {
      const p = url.pathname;
      if (p === '/watch') return yt(url.searchParams.get('v'), url.searchParams.get('list'));
      if (p === '/playlist') return yt(null, url.searchParams.get('list'));
      const m = p.match(/^\/(shorts|live|embed)\/([\w-]+)/);
      if (m) return yt(m[2], url.searchParams.get('list'));
    }
    // Normal Google Maps links do not embed, turn place / coordinate links into an embeddable map
    if ((host === 'google.com' || /^google\.[a-z.]+$/.test(host)) && url.pathname.startsWith('/maps') && !url.pathname.startsWith('/maps/embed') || host === 'maps.google.com' && url.searchParams.get('output') !== 'embed') {
      const at = url.pathname.match(/@(-?[\d.]+),(-?[\d.]+),(\d+(?:\.\d+)?)z/);
      const place = url.pathname.match(/\/maps\/(?:place|search)\/([^/@]+)/);
      const q = place ? decodeURIComponent(place[1].replace(/\+/g, ' ')) : at ? at[1] + ',' + at[2] : url.searchParams.get('q');
      if (q) return `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=${at ? Math.round(at[3]) : 15}&output=embed`;
    }
    if (host === 'open.spotify.com' && !url.pathname.startsWith('/embed')) {
      return 'https://open.spotify.com/embed' + url.pathname;
    }
    if (host === 'twitch.tv') {
      const ch = url.pathname.split('/')[1];
      if (ch) return `https://player.twitch.tv/?channel=${encodeURIComponent(ch)}&parent=${location.hostname || 'localhost'}`;
    }
    return url.href;
  }

  function renderWeb(body, t, locked) {
    const src = t.url ? embedUrl(t.url) : null;
    if (!src) {
      body.innerHTML = '<div class="na">No link set yet.<br>Tap <b>Customize</b>, then ✎ on this tile to add a YouTube link or any web page.</div>';
      return;
    }
    if (locked) {
      if (!body.querySelector('.locked')) body.innerHTML = '<div class="na locked">⏸ Paused while the car is moving.<br>Comes back when you stop.</div>';
      return;
    }
    const f = body.querySelector('iframe');
    if (f && f.dataset.src === src) return;
    body.innerHTML = `<iframe data-src="${esc(src)}" src="${esc(src)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; geolocation" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" loading="lazy" title="${esc(t.label || 'Web')}"></iframe>`;
  }

  // ---------- Google Maps ----------
  // With an API key it uses the official Maps Embed API (free), without one the classic keyless embed
  let gpsPos = null, gpsWatch = null;
  function distM(a, b) {
    const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // Calls onMove when the car has moved more than 250 m, so the map does not reload all the time
  function watchGps(onMove) {
    if (gpsWatch != null || !navigator.geolocation) return;
    gpsWatch = navigator.geolocation.watchPosition(p => {
      const pos = { lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5), t: Date.now() };
      if (!gpsPos || (distM(gpsPos, pos) > 250 && pos.t - gpsPos.t > 15000)) { gpsPos = pos; onMove(); }
    }, err => { if (!gpsPos) { gpsPos = { error: err.code === 1 ? 'Location blocked. Allow location for this page, or use a place or route.' : 'Waiting for GPS…' }; onMove(); } },
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  }
  function mapSrc(t, key, pos) {
    const z = +t.zoom || 15, sat = t.mapType === 'satellite', here = pos && !pos.error ? pos.lat + ',' + pos.lon : null;
    const mode = t.mapMode || 'here', dest = (t.place || '').trim();
    if (key) {
      const base = 'https://www.google.com/maps/embed/v1/', k = 'key=' + encodeURIComponent(key), mt = '&maptype=' + (sat ? 'satellite' : 'roadmap');
      if (mode === 'route' && dest) return base + 'directions?' + k + '&mode=driving&destination=' + encodeURIComponent(dest) + '&origin=' + encodeURIComponent(here || dest) + mt;
      if (mode === 'place' && dest) return base + 'place?' + k + '&q=' + encodeURIComponent(dest) + '&zoom=' + z + mt;
      if (here) return base + 'view?' + k + '&center=' + here + '&zoom=' + z + mt;
      return null;
    }
    const tt = sat ? '&t=k' : '&t=m';
    if (mode === 'route' && dest) return here
      ? `https://maps.google.com/maps?saddr=${here}&daddr=${encodeURIComponent(dest)}${tt}&output=embed`
      : `https://maps.google.com/maps?q=${encodeURIComponent(dest)}&z=${z}${tt}&output=embed`;
    if (mode === 'place' && dest) return `https://maps.google.com/maps?q=${encodeURIComponent(dest)}&z=${z}${tt}&output=embed`;
    if (here) return `https://maps.google.com/maps?q=${here}&z=${z}${tt}&output=embed`;
    return null;
  }
  // Opens the Google Maps app on Android (turn-by-turn navigation cannot run inside a page)
  function mapAppLink(t) {
    const dest = (t.place || '').trim(), mode = t.mapMode || 'here';
    if (mode === 'route' && dest) return { href: 'https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=' + encodeURIComponent(dest), text: '➤ Navigate' };
    if (mode === 'place' && dest) return { href: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(dest), text: 'Open in Maps' };
    return { href: gpsPos && !gpsPos.error ? `https://www.google.com/maps/search/?api=1&query=${gpsPos.lat},${gpsPos.lon}` : 'https://maps.google.com', text: 'Open in Maps' };
  }
  function renderMap(body, t, key, onMove) {
    const mode = t.mapMode || 'here';
    if ((mode === 'place' || mode === 'route') && !(t.place || '').trim()) {
      body.innerHTML = '<div class="na">No place set. Tap Customize, then ✎ on this tile.</div>'; return;
    }
    if (mode !== 'place') watchGps(onMove);
    const src = mapSrc(t, key, mode === 'place' ? null : gpsPos);
    if (!src) { body.innerHTML = `<div class="na">${esc(gpsPos && gpsPos.error || 'Finding your location…')}</div>`; return; }
    const f = body.querySelector('iframe');
    if (f && f.dataset.src === src) return;
    const link = mapAppLink(t);
    body.innerHTML = `<iframe data-src="${esc(src)}" src="${esc(src)}" allowfullscreen referrerpolicy="no-referrer-when-downgrade" loading="lazy" title="Google Maps"></iframe>
      <a class="maplink" href="${esc(link.href)}" target="_blank" rel="noopener">${link.text}</a>`;
  }

  // ---------- Launcher ----------
  const PRESET_APPS = [
    ['Netflix', 'https://www.netflix.com'], ['YouTube', 'https://www.youtube.com'], ['Spotify', 'https://open.spotify.com'],
    ['Prime Video', 'https://www.primevideo.com'], ['Disney+', 'https://www.disneyplus.com'], ['Max', 'https://play.max.com'],
    ['Google Maps', 'https://maps.google.com'], ['Waze', 'https://waze.com/ul'], ['YouTube Music', 'https://music.youtube.com'],
  ];
  function parseLinks(text) {
    return String(text || '').split('\n').map(l => l.split('|').map(s => s.trim())).filter(p => p.length >= 2 && /^https?:\/\//i.test(p[1]))
      .map(([name, url]) => ({ name, url }));
  }
  function renderLauncher(body, t) {
    const links = parseLinks(t.links);
    if (!links.length) { body.innerHTML = '<div class="na">No apps yet. Tap Customize, then ✎ to add some.</div>'; return; }
    body.innerHTML = `<div class="launcher">${links.map(l => {
      let host = ''; try { host = new URL(l.url).hostname; } catch (e) {}
      return `<a class="app" href="${esc(l.url)}" target="_blank" rel="noopener">
        <span class="ico" data-letter="${esc(l.name[0] || '?')}"><img alt="" src="https://www.google.com/s2/favicons?domain=${esc(host)}&sz=64" onerror="this.remove()"></span>
        <span class="nm">${esc(l.name)}</span></a>`;
    }).join('')}</div>`;
  }

  // ---------- Clock ----------
  function renderClock(body) {
    const now = new Date();
    const parts = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).formatToParts(now);
    const time = parts.filter(p => p.type !== 'dayPeriod').map(p => p.value).join('').trim();
    const ampm = (parts.find(p => p.type === 'dayPeriod') || {}).value || '';
    body.innerHTML = `<div class="clock"><div class="v">${time}<small>${ampm}</small></div>
      <div class="u">${now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>`;
  }

  // ---------- Weather (Open-Meteo, free, no key) ----------
  const WMO = {
    0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Overcast'], 45: ['🌫️', 'Fog'], 48: ['🌫️', 'Freezing fog'],
    51: ['🌦️', 'Light drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌧️', 'Heavy drizzle'], 56: ['🌧️', 'Freezing drizzle'], 57: ['🌧️', 'Freezing drizzle'],
    61: ['🌦️', 'Light rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'], 66: ['🌧️', 'Freezing rain'], 67: ['🌧️', 'Freezing rain'],
    71: ['🌨️', 'Light snow'], 73: ['🌨️', 'Snow'], 75: ['❄️', 'Heavy snow'], 77: ['🌨️', 'Snow grains'],
    80: ['🌦️', 'Showers'], 81: ['🌧️', 'Showers'], 82: ['⛈️', 'Heavy showers'], 85: ['🌨️', 'Snow showers'], 86: ['🌨️', 'Snow showers'],
    95: ['⛈️', 'Thunderstorm'], 96: ['⛈️', 'Thunderstorm, hail'], 99: ['⛈️', 'Thunderstorm, hail'],
  };
  const cache = {};
  function cached(key, maxAgeMs, fn) {
    const c = cache[key];
    if (c && Date.now() - c.t < maxAgeMs) return c.p;
    const p = fn();
    cache[key] = { t: Date.now(), p };
    p.catch(() => { delete cache[key]; });
    return p;
  }
  function getPosition() {
    return cached('gps', 10 * 60000, () => new Promise((res, rej) => {
      if (!navigator.geolocation) return rej(new Error('No GPS in this browser'));
      navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, name: 'Current location' }),
        () => rej(new Error('Location blocked. Allow location, or set a city on this tile.')), { timeout: 15000, maximumAge: 600000 });
    }));
  }
  async function geocode(city) {
    return cached('geo:' + city, 24 * 3600000, async () => {
      const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(city));
      const j = await r.json();
      if (!j.results || !j.results.length) throw new Error('City not found: ' + city);
      const g = j.results[0];
      return { lat: g.latitude, lon: g.longitude, name: g.name + (g.country_code ? ', ' + g.country_code : '') };
    });
  }
  async function renderWeather(body, t, units) {
    if (!body.innerHTML) body.innerHTML = '<div class="na">Loading weather…</div>';
    try {
      const pos = t.city ? await geocode(t.city) : await getPosition();
      const imp = units === 'imperial';
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${pos.lat}&longitude=${pos.lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&forecast_days=4&timezone=auto` + (imp ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '');
      const w = await cached(url, 15 * 60000, () => fetch(url).then(r => { if (!r.ok) throw new Error('Weather service error'); return r.json(); }));
      const c = w.current, d = w.daily, [ico, txt] = WMO[c.weather_code] || ['🌡️', ''];
      const deg = '°', wind = imp ? 'mph' : 'km/h';
      const days = d.time.slice(1, 4).map((day, i) => {
        const [di] = WMO[d.weather_code[i + 1]] || ['🌡️'];
        return `<div class="day"><span>${new Date(day + 'T12:00').toLocaleDateString([], { weekday: 'short' })}</span><span>${di}</span><span>${Math.round(d.temperature_2m_max[i + 1])}${deg} <i>${Math.round(d.temperature_2m_min[i + 1])}${deg}</i></span></div>`;
      }).join('');
      body.innerHTML = `<div class="weather">
        <div class="now"><span class="ico">${ico}</span><span class="v">${Math.round(c.temperature_2m)}${deg}</span></div>
        <div class="desc">${txt} · ${esc(pos.name)}</div>
        <div class="meta">Feels ${Math.round(c.apparent_temperature)}${deg} · H ${Math.round(d.temperature_2m_max[0])}${deg} L ${Math.round(d.temperature_2m_min[0])}${deg} · Wind ${Math.round(c.wind_speed_10m)} ${wind} · Rain ${d.precipitation_probability_max[0] ?? 0}%</div>
        <div class="days">${days}</div></div>`;
    } catch (e) {
      body.innerHTML = `<div class="na">${esc(e.message || 'Weather not available')}</div>`;
    }
  }

  // ---------- News (RSS) ----------
  const PRESET_FEEDS = [
    ['BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml'],
    ['Google News (US)', 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en'],
    ['Google News (Brasil)', 'https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419'],
    ['The Guardian World', 'https://www.theguardian.com/world/rss'],
    ['NPR News', 'https://feeds.npr.org/1001/rss.xml'],
    ['Hacker News', 'https://hnrss.org/frontpage'],
  ];
  // Most feeds block direct browser reads (CORS), so fall back to a free RSS-to-JSON service
  async function loadFeed(feed, proxy) {
    try {
      const r = await fetch(feed);
      if (r.ok) {
        const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
        const items = [...xml.querySelectorAll('item, entry')].map(it => ({
          title: (it.querySelector('title') || {}).textContent,
          link: (it.querySelector('link') || {}).textContent || ((it.querySelector('link') || { getAttribute() {} }).getAttribute('href')),
          date: (it.querySelector('pubDate, updated, published') || {}).textContent,
        }));
        if (items.length) return { title: (xml.querySelector('channel > title, feed > title') || {}).textContent, items };
      }
    } catch (e) { /* blocked, use proxy */ }
    const r = await fetch((proxy || 'https://api.rss2json.com/v1/api.json?rss_url=') + encodeURIComponent(feed));
    const j = await r.json();
    if (j.status && j.status !== 'ok') throw new Error(j.message || 'Feed not available');
    return { title: j.feed && j.feed.title, items: (j.items || []).map(i => ({ title: i.title, link: i.link, date: i.pubDate })) };
  }
  function ago(date) {
    const t = Date.parse(date); if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d';
  }
  async function renderNews(body, t, proxy) {
    if (!t.feed) { body.innerHTML = '<div class="na">No feed set. Tap Customize, then ✎.</div>'; return; }
    if (!body.innerHTML) body.innerHTML = '<div class="na">Loading news…</div>';
    try {
      const f = await cached('feed:' + t.feed, 15 * 60000, () => loadFeed(t.feed, proxy));
      body.innerHTML = `<ul class="news">${f.items.slice(0, 15).map(i =>
        `<li><a href="${esc(i.link)}" target="_blank" rel="noopener">${esc(i.title)}</a><span>${ago(i.date)}</span></li>`).join('')}</ul>`;
    } catch (e) {
      body.innerHTML = `<div class="na">Could not load this feed.<br><small>${esc(e.message)}</small></div>`;
    }
  }

  global.Media = { embedUrl, renderWeb, renderMap, renderLauncher, renderClock, renderWeather, renderNews, PRESET_APPS, PRESET_FEEDS };
})(window);
