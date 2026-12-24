// Кнопки «Скачать» при наведении на видео, звук и картинки
(() => {
  // Адреса страниц отдельных роликов: с них yt-dlp берёт лучшее качество
  const VIDEO_PAGE = new RegExp([
    'youtube\\.com/(watch\\?|shorts/|live/|embed/)', 'youtu\\.be/\\w', '(vk\\.com|vkvideo\\.ru|vk\\.ru)/.*(video|clip)-?\\d',
    'tiktok\\.com/.+/video/\\d', 'instagram\\.com/([^/]+/)?(p|reel|reels|tv)/[\\w-]', '(twitter|x)\\.com/[^/]+/status/\\d',
    'twitch\\.tv/(videos/\\d|[^/]+/clip/)', 'clips\\.twitch\\.tv/\\w', 'vimeo\\.com/(video/)?\\d', 'dailymotion\\.com/(embed/)?video/',
    'rutube\\.ru/(video|shorts|play/embed)/\\w', 'ok\\.ru/video', 'facebook\\.com/(watch|reel/|.+/videos/)', 'reddit\\.com/r/[^/]+/comments/'
  ].join('|'), 'i');
  const isWeb = u => /^https?:/i.test(u || '');

  const holder = document.createElement('div');
  holder.style.cssText = 'all:initial;position:fixed;top:0;left:0;z-index:2147483647';
  const root = holder.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    :host{color-scheme:light}[hidden]{display:none!important}
    /* В покое виден только квадратик со стрелкой, под курсором он раскрывается */
    #bar{position:fixed;display:flex;width:max-content;height:32px;opacity:.55;touch-action:none;user-select:none;transition:opacity .15s}
    #bar:hover,#bar:has(:focus-visible),#bar.drag{opacity:1}
    #bar.right{transform:translateX(-100%)}#bar.right,#bar.right button{flex-direction:row-reverse}
    button{display:flex;align-items:center;height:32px;padding:0;border:0;background:#fff;color:#141414;font:600 15px/1 Bahnschrift,"Segoe UI",sans-serif;cursor:pointer;white-space:nowrap}
    button:focus-visible{outline:2px solid #141414;outline-offset:-4px}button:hover{background:#d92d20;color:#fff}
    #bar.drag button{background:#fff;color:#141414;cursor:grabbing}
    svg{flex:none;width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:2.5}
    .more{display:grid;grid-template-columns:0fr;transition:grid-template-columns .16s ease-out}
    .more>*{overflow:hidden;min-width:0}
    #bar:hover:not(.drag) .more,#bar:has(:focus-visible):not(.drag) .more{grid-template-columns:1fr;transition-delay:.1s}
    .label{display:block;padding:0 12px 0 2px}.right .label{padding:0 2px 0 12px}.label small{margin-left:8px;font-weight:400;font-size:13px;opacity:.7}
    .more button{border-left:1px solid #d5d5d5}.right .more button{border-width:0 1px 0 0;border-right:1px solid #d5d5d5}.more .label{padding:0 12px}
    #corner{position:fixed;right:16px;bottom:16px;width:min(320px,calc(100vw - 32px));display:grid;gap:4px;font:14px/1.35 Bahnschrift,"Segoe UI",sans-serif;pointer-events:none}
    #toast,.load{background:#141414;color:#fff;padding:12px 14px;overflow-wrap:anywhere;box-shadow:0 2px 14px #0006}
    /* Полоска наливается красным, пока видео качается */
    .load{position:relative;overflow:hidden}.load i{position:absolute;inset:0 auto 0 0;width:var(--done);background:#d92d20;transition:width .4s linear}
    .load p{position:relative;margin:0}.load p:first-of-type{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #toast div{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;pointer-events:auto}#toast div:empty{display:none}#toast button{padding:0 12px}
    @media(prefers-reduced-motion:reduce){*{transition:none!important}}
  </style><div id="bar" hidden></div><template><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 8v11m-5-5 5 5 5-5M10 24h12"/></svg><svg viewBox="0 0 32 32" aria-hidden="true"><path d="m11 11 10 10m0-10L11 21"/></svg></template><div id="corner"><div id="toast" role="status" hidden></div></div>`;
  const bar = root.getElementById('bar');
  const toast = root.getElementById('toast');
  const attach = () => { if (!holder.isConnected) document.documentElement.append(holder); };

  const corner = root.getElementById('corner');
  const QUALITY = { best: 'лучшее', 1080: 'до 1080p', 720: 'до 720p', 480: 'до 480p' };
  let quality = 'best';
  let enabled = true;
  let place = { x: 0, y: 0 };  // где кнопка на видео: доли от 0 до 1
  let hiddenSites = [];        // сайты, на которых её убрали
  let closed = false;          // закрыли крестиком, до перезагрузки страницы
  const SIZE = 32;
  const [arrow, cross] = root.querySelector('template').content.children;
  // Внутри встроенного плеера считаем сайтом саму страницу, а не адрес плеера
  const site = (() => {
    try { return new URL([...location.ancestorOrigins].at(-1) || location.origin).hostname.replace(/^www\./, ''); } catch { return ''; }
  })();
  const allowed = () => enabled && !closed && !hiddenSites.includes(site);
  const remember = values => { try { chrome.storage.local.set(values).catch(() => {}); } catch {} }; // после обновления расширения связи уже нет
  let current;
  let hideTimer;
  let toastTimer;
  let idleTimer;
  let drag;

  function showToast(text, actions = []) {
    attach();
    const buttons = document.createElement('div');
    buttons.append(...actions.map(([label, run]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = e => { e.stopPropagation(); if (e.isTrusted) { toast.hidden = true; run(); } };
      return b;
    }));
    toast.replaceChildren(text, buttons);
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, actions.length ? 9000 : 5000);
  }

  const loads = new Map(); // id загрузки -> плашка в углу
  function showLoad({ id, title, state, percent, text }) {
    attach();
    let box = loads.get(id);
    if (!box) {
      box = document.createElement('div');
      box.className = 'load';
      box.append(document.createElement('i'), document.createElement('p'), document.createElement('p'));
      loads.set(id, box);
      corner.append(box);
    }
    box.style.setProperty('--done', state === 'error' ? '0%' : state === 'done' ? '100%' : `${Number(percent)}%`);
    box.children[1].textContent = title;
    box.children[2].textContent = state === 'done' ? 'Скачано' : text;
    if (state !== 'running') setTimeout(() => { box.remove(); loads.delete(id); }, state === 'done' ? 5000 : 9000);
  }

  // Кадр для окна расширения: то, что сейчас на экране. Если браузер не даёт его снять, берём обложку
  function snap(video, width) {
    try {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = Math.round(width * video.videoHeight / video.videoWidth);
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', .72);
    } catch { return ''; }
  }
  function describe(video) {
    const meta = name => document.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.content;
    const size = v => v.clientWidth * v.clientHeight;
    video ||= [...document.querySelectorAll('video')].filter(v => size(v) > 20000).sort((a, b) => size(b) - size(a))[0];
    const live = video?.readyState > 1 && video.videoWidth && video.currentTime > 0;
    const id = /(^|\.)youtube\.com$/.test(location.hostname) && (new URLSearchParams(location.search).get('v') || location.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/)?.[1]);
    let cover = id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : video?.poster || meta('og:image') || '';
    try { cover = cover && new URL(cover, document.baseURI).href; } catch { cover = ''; }
    if (!cover.startsWith('https:')) cover = '';
    const length = video?.duration;
    return {
      title: document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''), video: Boolean(video),
      image: live && snap(video, 640) || cover, thumb: live && snap(video, 144) || cover,
      length: length > 0 && length < 1e6 ? length : 0
    };
  }

  function hide() {
    clearTimeout(hideTimer);
    clearTimeout(idleTimer);
    hideTimer = null;
    bar.hidden = true;
    bar.classList.remove('drag');
    current = drag = null;
  }

  const clamp = (v, max) => Math.min(Math.max(v, 0), Math.max(max, 0));
  // Куда можно поставить кнопку: видимая часть видео с отступом от краёв
  function area() {
    const r = current.getBoundingClientRect();
    const left = Math.max(r.left, 0) + 8, top = Math.max(r.top, 0) + 8;
    return {
      left, top, sound: current.localName === 'audio', above: Math.max(8, r.top - SIZE - 6),
      width: Math.max(1, Math.min(r.right, document.documentElement.clientWidth) - 8 - SIZE - left),
      height: Math.max(1, Math.min(r.bottom, innerHeight) - 8 - SIZE - top)
    };
  }
  function put() {
    const a = area(), left = a.left + place.x * a.width;
    const right = left > innerWidth / 2; // раскрывается в ту сторону, где больше места
    bar.classList.toggle('right', right);
    bar.style.left = `${left + (right ? SIZE : 0)}px`;
    bar.style.top = `${a.sound ? a.above : a.top + place.y * a.height}px`;
  }

  function hideOnSite() {
    remember({ hiddenSites: hiddenSites = [...new Set([...hiddenSites, site])] });
    showToast(`На ${site} кнопки больше не будет. Вернуть её можно в настройках расширения.`, [['Вернуть', bringBack]]);
  }
  function bringBack() {
    closed = false;
    if (hiddenSites.includes(site)) remember({ hiddenSites: hiddenSites = hiddenSites.filter(s => s !== site) });
  }

  // Плеер под кнопкой не должен замечать нажатий на неё
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend']) {
    bar.addEventListener(type, e => e.stopPropagation());
  }
  bar.addEventListener('dragstart', e => e.preventDefault());
  bar.addEventListener('pointerdown', e => {
    if (!e.isTrusted || e.button || !current) return;
    const a = area();
    drag = {
      id: e.pointerId, x: e.clientX, y: e.clientY,
      dx: clamp(e.clientX - a.left - place.x * a.width, SIZE), dy: clamp(e.clientY - bar.getBoundingClientRect().top, SIZE)
    };
  });
  // Слушаем всё окно: при резком движении курсор сразу вылетает за кнопку
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    e.stopPropagation();
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; // это ещё обычное нажатие
      drag.moved = true;
      bar.setPointerCapture(drag.id); // с этого момента кнопка под курсором нажатия не получит
      bar.classList.add('drag');
    }
    const a = area();
    place = { x: clamp((e.clientX - drag.dx - a.left) / a.width, 1), y: a.sound ? place.y : clamp((e.clientY - drag.dy - a.top) / a.height, 1) };
    put();
  }, true);
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => {
    if (drag?.moved) remember({ place });
    drag = null;
    bar.classList.remove('drag');
  }, true);

  const contains = (el, x, y) => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };

  // Плееры часто накрывают видео прозрачными слоями, поэтому смотрим всё, что под курсором
  function findMedia(e) {
    const top = e.composedPath()[0];
    if (!(top instanceof Element)) return;
    const stack = top.getRootNode().elementsFromPoint?.(e.clientX, e.clientY) || [];
    let near = top;
    for (let i = 0; i < 4 && near; i++, near = near.parentElement) {
      const v = near.querySelector('video');
      if (v && contains(v, e.clientX, e.clientY)) stack.push(v);
    }
    // Внутри встроенного плеера видео может лежать под чем угодно
    if (window !== window.top) stack.push(...[...document.querySelectorAll('video')].filter(v => contains(v, e.clientX, e.clientY)));
    const media = stack.find(x => x.localName === 'video' || x.localName === 'audio') || stack.find(x => x.localName === 'img');
    if (!media) return;
    const r = media.getBoundingClientRect();
    const min = media.localName === 'img' ? 120 : 100;
    if (media.localName !== 'audio' && (r.width < min || r.height < min)) return;
    return { media, link: stack.map(x => x.closest('a[href]')).find(Boolean)?.href };
  }

  // Ссылка на ролик в ленте: только если рядом с плеером она одна
  function permalink(el) {
    for (let i = 0; i < 12 && el; i++, el = el.parentElement) {
      const urls = new Set([...el.querySelectorAll('a[href]')].map(a => a.href.split('#')[0])
        .filter(u => VIDEO_PAGE.test(u)).map(u => u.replace(/(\/status\/\d+).*/, '$1')));
      if (urls.size) return urls.size === 1 ? [...urls][0] : null;
    }
  }

  function bestImage(img) {
    let best = { url: img.currentSrc || img.src, size: 0 };
    for (const m of img.srcset.matchAll(/(\S+)\s+([\d.]+)[wx]\s*(?:,|$)/g)) {
      if (+m[2] > best.size) best = { url: new URL(m[1], document.baseURI).href, size: +m[2] };
    }
    return best.url;
  }

  function choices({ media, link }) {
    if (media.localName === 'img') {
      const image = { text: 'Скачать картинку', kind: 'image', url: bestImage(media) };
      return VIDEO_PAGE.test(link || '') ? [{ text: 'Скачать видео', kind: 'video', url: link }, image] : [image];
    }
    if (media.dataset.downloadOffer !== undefined) return [{ text: 'Скачать из плеера', kind: 'offer' }];
    const src = media.currentSrc || media.src;
    if (media.localName === 'audio') return isWeb(src) ? [{ text: 'Скачать звук', kind: 'video', url: src }] : [];
    const page = VIDEO_PAGE.test(link || '') ? link : VIDEO_PAGE.test(location.href) ? location.href : permalink(media);
    if (page) return [{ text: 'Скачать видео', kind: 'video', url: page }];
    return [isWeb(src) ? { text: 'Скачать видео', kind: 'video', url: src, direct: true }
      : { text: 'Скачать видео', kind: 'video', url: location.href, player: true }];
  }

  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // Плеер с пометкой data-download-offer сам отдаёт готовый файл в ответ на просьбу
  let waitingOffer = false;
  addEventListener('message', e => {
    const m = e.data;
    if (e.source !== window || !waitingOffer) return;
    if (m?.videoDownloader === 'progress') showToast(`Собрано ${Number(m.ready)} из ${Number(m.total)}. Скачаю, когда плеер соберёт всё.`);
    if (m?.videoDownloader === 'file' && m.file instanceof Blob && m.file.type.startsWith('video/')) {
      waitingOffer = false;
      saveBlob(m.file, String(m.name || 'video.mp4'));
      showToast('Видео сохраняется в «Загрузки»');
    }
  });

  async function grab({ kind, url, player, direct }, image) {
    if (kind === 'offer') {
      waitingOffer = true;
      showToast('Прошу видео у плеера…');
      return window.postMessage({ videoDownloader: 'request' }, location.origin);
    }
    if (kind === 'image' && url.startsWith('blob:')) { // такая картинка доступна только самой странице
      const a = document.createElement('a');
      a.href = url;
      a.download = 'image';
      a.click();
      return showToast('Картинка сохраняется');
    }
    try {
      const r = await chrome.runtime.sendMessage({ action: 'grab', kind, url, player, direct, referer: location.href, title: document.title, image });
      if (r?.error || kind === 'image') showToast(r?.error || 'Картинка сохраняется');
    } catch {
      showToast('Расширение обновилось. Перезагрузите страницу.');
    }
  }

  function show(found) {
    const list = choices(found);
    if (!list.length) return hide();
    current = found.media;
    const more = e => { const box = document.createElement('span'); box.className = 'more'; box.append(document.createElement('span')); box.firstChild.append(e); return box; };
    const close = document.createElement('button');
    close.title = close.ariaLabel = 'Убрать кнопку';
    close.append(cross.cloneNode(true));
    close.onclick = e => {
      if (!e.isTrusted) return;
      closed = true;
      hide();
      showToast('Кнопка скрыта, пока не обновишь страницу.', [[`Не показывать на ${site}`, hideOnSite], ['Вернуть', bringBack]]);
    };
    bar.replaceChildren(...list.map((c, i) => {
      const b = document.createElement('button');
      const label = document.createElement('span');
      const sound = quality === 'mp3' && c.text === 'Скачать видео';
      label.className = 'label';
      label.textContent = sound ? 'Скачать MP3' : c.text;
      if (c.text === 'Скачать видео' && QUALITY[quality]) {
        const q = document.createElement('small');
        q.textContent = QUALITY[quality];
        label.append(q);
      }
      if (i) b.append(label);
      else b.append(arrow.cloneNode(true), more(label));
      b.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        if (!e.isTrusted) return; // страница не может нажать за пользователя
        const image = c.kind === 'video' && found.media.localName === 'video' ? describe(found.media).thumb : undefined;
        hide();
        grab(c, image);
      };
      return i ? more(b) : b;
    }), more(close));
    attach();
    put();
    bar.hidden = false;
  }

  let last = 0;
  document.addEventListener('pointermove', e => {
    if (!allowed() || drag || e.timeStamp - last < 80) return;
    last = e.timeStamp;
    const onBar = e.composedPath().includes(holder);
    const found = onBar ? null : findMedia(e);
    if (onBar || found) { clearTimeout(hideTimer); hideTimer = null; }
    clearTimeout(idleTimer);
    if (found) idleTimer = setTimeout(hide, 2500); // мышь замерла: человек смотрит видео
    if (found && found.media !== current) show(found);
    if (!onBar && !found && current && !hideTimer) hideTimer = setTimeout(hide, 400);
  }, { passive: true, capture: true });
  document.addEventListener('scroll', hide, { passive: true, capture: true });
  document.addEventListener('pointerleave', () => { if (current && !hideTimer) hideTimer = setTimeout(hide, 400); });

  chrome.storage.local.get(['buttons', 'quality', 'place', 'hiddenSites']).then(s => {
    enabled = s.buttons ?? true;
    quality = s.quality || 'best';
    place = s.place || place;
    hiddenSites = s.hiddenSites || [];
  });
  chrome.storage.onChanged.addListener((c, where) => {
    if (where !== 'local') return;
    if (c.quality) quality = c.quality.newValue;
    if (c.buttons) enabled = c.buttons.newValue;
    if (c.place && !drag) place = c.place.newValue || { x: 0, y: 0 };
    if (c.hiddenSites) {
      const was = hiddenSites.includes(site) || c.hiddenSites.oldValue?.includes(site);
      hiddenSites = c.hiddenSites.newValue || [];
      if (was && !hiddenSites.includes(site)) closed = false; // сайт снова включили в настройках
    }
    if (!allowed()) hide();
  });
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m.job) showLoad(m.job);
    if (m.describe) reply(describe());
    if (!m.probe) return;
    fetch(m.probe).then(r => r.text()).then(t => reply({ master: t.includes('#EXT-X-STREAM-INF') }), () => reply({}));
    return true;
  });
})();
