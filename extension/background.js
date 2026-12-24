const HOST = 'com.local.video_downloader';
const ports = new Map(); // id задачи -> соединение с загрузчиком
let jobs = [];

const ready = chrome.storage.session.get('jobs').then(({ jobs: saved = [] }) => {
  jobs = saved.map(j => j.state === 'running' ? { ...j, state: 'error', text: 'Загрузка прервана' } : j);
});

function save() {
  chrome.storage.session.set({ jobs });
  const n = jobs.filter(j => j.state === 'running').length;
  chrome.action.setBadgeBackgroundColor({ color: '#d92d20' });
  chrome.action.setBadgeText({ text: n ? String(n) : '' });
}

function hostError(message) {
  return /not found|forbidden/i.test(message || '')
    ? 'Загрузчик не установлен. Запустите установщик и перезапустите браузер.'
    : /exited|failed to start/i.test(message || '') ? 'Загрузчик не запустился. Запустите установщик ещё раз и перезапустите браузер.'
    : (message || 'Загрузчик неожиданно закрылся');
}

// Cookies только того сайта, с которого скачиваем
async function siteCookies(url) {
  const { useLogin = true } = await chrome.storage.local.get('useLogin');
  if (!useLogin) return;
  const site = new URL(url).hostname === 'youtu.be' ? 'https://www.youtube.com/' : url;
  const list = await chrome.cookies.getAll({ url: site }).catch(() => []);
  return list.map(({ domain, hostOnly, path, secure, httpOnly, expirationDate, name, value }) =>
    ({ domain, hostOnly, path, secure, httpOnly, expires: Math.floor(expirationDate || 0), name, value }));
}

// Поток, который открыл плеер вкладки: сначала из того же фрейма, списки качеств важнее отдельных файлов
async function findStream(tabId, frameId) {
  if (!tabId) return;
  const { media = {} } = await chrome.storage.session.get('media');
  const all = (media[tabId] || []).filter(x => x.kind !== 'Звук').reverse(); // новые первыми
  const same = all.filter(x => x.frameId === frameId);
  const list = same.length ? same : all;
  const manifests = list.filter(x => x.kind !== 'Видео').slice(0, 6);
  for (const item of manifests) if (item.kind === 'DASH' || await isMaster(tabId, item)) return item;
  return manifests[0] || list[0];
}

// Проверяем из самого плеера: многие серверы отвечают только ему
async function isMaster(tabId, item) {
  const reply = await Promise.race([
    chrome.tabs.sendMessage(tabId, { probe: item.url }, { frameId: item.frameId }).catch(() => null),
    new Promise(r => setTimeout(r, 4000))
  ]);
  return reply?.master === true;
}

const isImage = s => typeof s === 'string' && s.length < 60000 && /^(https:|data:image\/jpeg)/.test(s);

async function start({ url, quality, referer, title, tabId, frameId, stream, direct, page, image }) {
  await ready;
  const cookies = await siteCookies(url);
  const job = { id: crypto.randomUUID(), url, title: title || url, state: 'running', percent: 0, text: 'Подготовка…', tabId, page, image: isImage(image) ? image : undefined };
  jobs = [job, ...jobs].slice(0, 20);

  // Ход загрузки видно и на самой странице
  const tell = () => {
    const { id, title, state, percent, text } = job;
    if (tabId) chrome.tabs.sendMessage(tabId, { job: { id, title, state, percent, text } }, { frameId: 0 }).catch(() => {});
  };
  const finish = (state, text) => {
    Object.assign(job, { state, text });
    ports.delete(job.id);
    save();
    tell();
  };

  const connect = (request, fallback) => {
    const port = chrome.runtime.connectNative(HOST);
    ports.set(job.id, port);
    const active = () => ports.get(job.id) === port;
    port.onMessage.addListener(async m => {
      if (!active()) return;
      if (m.type === 'title') job.title = m.title;
      if (m.type === 'progress') { job.percent = m.percent; job.text = m.text; }
      if (m.type === 'processing') { job.percent = 100; job.text = 'Обработка файла…'; }
      if (m.type === 'done') { job.file = m.file; finish('done', 'Готово'); return port.disconnect(); }
      if (m.type === 'error') {
        const found = fallback && await findStream(tabId, frameId);
        if (!active()) return; // отменили, пока искали
        if (!found) { finish('error', m.text); return port.disconnect(); }
        job.text = 'Беру видео из плеера…';
        connect(await streamRequest(found), false);
        port.disconnect();
      }
      save();
      tell();
    });
    port.onDisconnect.addListener(() => {
      const message = chrome.runtime.lastError?.message;
      // Загрузчик закрывается сразу после ответа, а мы в это время можем искать поток
      setTimeout(() => { if (active()) finish('error', hostError(message)); }, fallback ? 30000 : 500);
    });
    port.postMessage({ cmd: 'download', quality, ...request });
  };

  const streamRequest = async s => ({
    url: s.url, referer: s.referer || referer, cookies: await siteCookies(s.url),
    name: title || 'Видео', userAgent: navigator.userAgent
  });
  if (stream) connect(await streamRequest(stream), false);
  else connect({ url, referer, cookies, ...(direct && { name: title || 'Видео' }) }, Boolean(tabId));
  save();
  tell();
}

async function cancel(id) {
  await ready;
  const job = jobs.find(j => j.id === id);
  const port = ports.get(id);
  ports.delete(id);
  port?.disconnect(); // загрузчик видит закрытие канала и останавливает yt-dlp
  if (job) Object.assign(job, { state: 'error', text: 'Отменено' });
  if (job?.tabId) chrome.tabs.sendMessage(job.tabId, { job: { id, title: job.title, state: 'error', percent: 0, text: 'Отменено' } }, { frameId: 0 }).catch(() => {});
  save();
}

const isWeb = url => /^https?:\/\//i.test(url || '');

// Окно выбора папки: держим соединение, пока человек выбирает
function pickFolder() {
  return new Promise(resolve => {
    const port = chrome.runtime.connectNative(HOST);
    port.onMessage.addListener(m => { resolve(m); port.disconnect(); });
    port.onDisconnect.addListener(() => resolve({ type: 'error', text: hostError(chrome.runtime.lastError?.message) }));
    port.postMessage({ cmd: 'pickFolder' });
  });
}

chrome.downloads.onChanged.addListener(async d => {
  if (d.state?.current !== 'complete') return;
  const { images = [] } = await chrome.storage.session.get('images');
  if (!images.includes(d.id)) return;
  const [item] = await chrome.downloads.search({ id: d.id });
  if (item) await chrome.runtime.sendNativeMessage(HOST, { cmd: 'move', file: item.filename }).catch(() => {});
});

async function saveImage(url) {
  if (!isWeb(url) && !/^data:image\//i.test(url || '')) return { error: 'Эту картинку скачать нельзя' };
  try {
    const id = await chrome.downloads.download({ url });
    const { images = [] } = await chrome.storage.session.get('images');
    await chrome.storage.session.set({ images: [...images, id].slice(-50) });
    return {};
  }
  catch (e) { return { error: `Не удалось скачать картинку: ${e.message}` }; }
}

// Кнопка на странице
async function grab({ kind, url, referer, title, player, direct, image }, sender) {
  if (kind === 'image') return saveImage(url);
  if (!isWeb(url)) return { error: 'Не удалось найти адрес файла' };
  const { quality = 'best' } = await chrome.storage.local.get('quality');
  const tabId = sender.tab?.id;
  const stream = player ? await findStream(tabId, sender.frameId) : undefined;
  await start({
    url, quality, referer: url === referer ? undefined : referer, title: sender.tab?.title || title,
    tabId, frameId: sender.frameId, stream, direct, image,
    page: url === referer || direct ? sender.tab?.url : undefined
  });
  return {};
}

const actions = {
  start,
  cancel: m => cancel(m.id),
  clear: async () => { await ready; jobs = jobs.filter(j => j.state === 'running'); save(); },
  pickFolder,
  host: async m => {
    try { return await chrome.runtime.sendNativeMessage(HOST, m.message); }
    catch (e) { return { type: 'error', text: hostError(e.message) }; }
  }
};
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  // Страницам доступна только кнопка, остальное управляется из окна расширения
  const own = sender.url?.startsWith(chrome.runtime.getURL(''));
  const run = m.action === 'grab' ? grab : own && Object.hasOwn(actions, m.action) && actions[m.action];
  if (!run) return;
  run(m, sender).then(reply);
  return true;
});

// Правый клик по странице, ссылке или плееру
chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({
  id: 'download', title: 'Скачать', contexts: ['page', 'link', 'video', 'audio', 'image'],
  documentUrlPatterns: ['http://*/*', 'https://*/*']
}));
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.mediaType === 'image') return saveImage(info.srcUrl);
  const { quality = 'best' } = await chrome.storage.local.get('quality');
  if (info.mediaType === 'audio' && isWeb(info.srcUrl)) return start({ url: info.srcUrl, referer: info.pageUrl, title: tab?.title, quality });
  start({ url: info.linkUrl || info.pageUrl, title: info.linkUrl ? '' : tab?.title, quality, ...(!info.linkUrl && { page: tab?.url, tabId: tab?.id, frameId: info.frameId }) });
});

// Запасной способ: запоминаем видео и звук, которые открыла вкладка
let queue = Promise.resolve();
const updateMedia = fn => (queue = queue.then(async () => {
  const { media = {} } = await chrome.storage.session.get('media');
  if (fn(media) !== false) await chrome.storage.session.set({ media });
}).catch(console.error));

const filter = types => ({ urls: ['http://*/*', 'https://*/*'], types });
chrome.webRequest.onBeforeRequest.addListener(d => {
  updateMedia(all => {
    if (!all[d.tabId]) return false;
    if (d.type === 'main_frame') delete all[d.tabId];
    else all[d.tabId] = all[d.tabId].filter(x => x.frameId !== d.frameId); // плеер открыл другую серию
  });
}, filter(['main_frame', 'sub_frame']));
chrome.tabs.onRemoved.addListener(id => {
  updateMedia(all => all[id] ? void delete all[id] : false);
});
chrome.webRequest.onHeadersReceived.addListener(d => {
  if (d.tabId < 0 || d.statusCode >= 400) return;
  const u = new URL(d.url);
  if (u.hostname.endsWith('.googlevideo.com')) return;
  const type = d.responseHeaders?.find(h => h.name.toLowerCase() === 'content-type')?.value || '';
  const kind = /m3u8/i.test(u.pathname) || /mpegurl/i.test(type) ? 'HLS'
    : /\.mpd$/i.test(u.pathname) || /dash\+xml/i.test(type) ? 'DASH'
    : /\.(mp4|webm|mov)$/i.test(u.pathname) || (d.type === 'media' && /^video\//i.test(type)) ? 'Видео'
    : /\.(mp3|m4a|ogg|opus|wav|flac)$/i.test(u.pathname) || (d.type === 'media' && /^audio\//i.test(type)) ? 'Звук' : '';
  if (!kind) return;
  updateMedia(all => {
    const item = { url: d.url, kind, frameId: d.frameId, referer: isWeb(d.initiator) ? `${d.initiator}/` : undefined };
    all[d.tabId] = [...(all[d.tabId] || []).filter(x => x.url !== d.url), item].slice(-15);
  });
}, filter(['xmlhttprequest', 'media', 'other']), ['responseHeaders']);
