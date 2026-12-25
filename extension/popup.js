const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m);
const host = message => send({ action: 'host', message });
const isWeb = u => /^https?:\/\//i.test(u || '');
const QUALITY = { best: 'лучшее качество', 1080: 'до 1080p', 720: 'до 720p', 480: 'до 480p', mp3: 'только звук, MP3' };

let tab;
let page = {};        // что видно на вкладке: { title, image, thumb, length, video }
let jobs = [];
let streams = 0;      // сколько потоков открыл плеер страницы
let linkMode = false; // человек вставляет другую ссылку
let fresh = '';       // id готовой загрузки, после которой нажали «ещё раз»

function el(tag, className, text) {
  const e = document.createElement(tag);
  e.className = className;
  if (text) e.textContent = text;
  return e;
}
const put = (e, text) => { if (e.textContent !== text) e.textContent = text; };
const note = text => { $('note').textContent = text || ''; };
const quality = () => document.querySelector('#quality :checked')?.value || 'best';
const clock = s => {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(Math.floor(s % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const reveal = async job => {
  const r = await host({ cmd: 'reveal', file: job.file });
  if (r?.type === 'error') note(r.text);
};

// Загрузка с этой самой страницы показывается прямо на кадре, остальные списком ниже
const mainJob = () => {
  const job = linkMode ? undefined : jobs.find(j => j.page && j.page === tab?.url);
  return job?.id === fresh ? undefined : job;
};

let act = () => {};
function render() {
  const job = mainJob();
  const running = job?.state === 'running';
  const web = isWeb(tab?.url);
  const image = !linkMode && page.image;

  $('frame').hidden = !image;
  if (image && $('gray').src !== image) $('gray').src = $('color').src = image;
  $('frame').style.setProperty('--done', running ? `${job.percent}%` : '100%');
  $('edge').hidden = $('percent').hidden = !running;
  if (running) put($('percent'), `${Math.floor(job.percent)}%`);
  $('length').hidden = running || !page.length;
  if (page.length) put($('length'), clock(page.length));

  put($('title'), linkMode ? 'Вставьте ссылку на видео или звук' : job?.title && !isWeb(job.title) ? job.title : page.title || tab?.title || '');
  $('url').hidden = !linkMode;
  $('site').className = job?.state === 'error' ? 'bad' : '';
  put($('site'), linkMode ? '' : job ? job.text : new URL(tab.url).hostname.replace(/^www\./, '') + (page.video === false ? ', видео пока не видно' : ''));

  const [text, extra, calm, run] = running ? ['Отменить', '', true, () => send({ action: 'cancel', id: job.id })]
    : job?.state === 'done' ? ['Показать в папке', '', true, () => reveal(job)]
    : [job ? 'Попробовать ещё раз' : 'Скачать', QUALITY[quality()], false, () => download(linkMode ? $('url').value.trim() : tab.url)];
  put($('go').firstChild, text);
  put($('go').lastChild, extra);
  $('go').className = calm ? 'calm' : '';
  act = run;
  $('quality').hidden = running || job?.state === 'done';
  $('again').hidden = job?.state !== 'done';
  $('link').hidden = !web;
  $('streams').hidden = linkMode || !streams;
  put($('link'), linkMode ? 'К видео на странице' : 'Другая ссылка');

  const rest = jobs.filter(j => j !== job);
  $('clear').hidden = !rest.some(j => j.state !== 'running');
  $('jobs').replaceChildren(...rest.map(row));
}

function row(job) {
  const box = el('div', `job ${job.state}`);
  const thumb = el('div', 'thumb');
  thumb.style.setProperty('--done', job.state === 'running' ? `${job.percent}%` : '100%');
  if (job.image) for (let i = 0; i < 2; i++) { const img = el('img', ''); img.src = job.image; img.alt = ''; thumb.append(img); }
  else if (job.state === 'running') thumb.append(el('i', ''));
  const text = el('div', '');
  const title = el('p', '', job.title);
  title.title = job.title;
  text.append(title, el('p', '', job.text));
  box.append(thumb, text);
  const button = (label, onclick) => { const b = el('button', 'text', label); b.onclick = onclick; box.append(b); };
  if (job.state === 'running') button('Отменить', () => send({ action: 'cancel', id: job.id }));
  if (job.state === 'done') button('В папке', () => reveal(job));
  return box;
}

function download(url, stream) {
  note('');
  if (!isWeb(url)) return note('Ссылка должна начинаться с http:// или https://');
  const here = url === tab?.url;
  const own = here || stream;
  fresh = '';
  send({
    action: 'start', url, stream, title: own ? page.title || tab?.title : '', quality: quality(),
    referer: stream && tab?.url, tabId: here ? tab.id : undefined,
    page: own ? tab?.url : undefined, image: own ? page.thumb : undefined
  });
  if (linkMode && isWeb(tab?.url)) { $('url').value = ''; linkMode = false; }
}

$('go').onclick = () => act();
$('again').onclick = () => { fresh = mainJob()?.id; render(); };
$('url').onkeydown = e => { if (e.key === 'Enter') act(); };
$('quality').onchange = () => { chrome.storage.local.set({ quality: quality() }); render(); };
$('link').onclick = () => { linkMode = !linkMode; note(''); render(); if (linkMode) $('url').focus(); };
$('clear').onclick = () => send({ action: 'clear' });

const view = settings => { $('settings').hidden = !settings; $('home').hidden = settings; note(''); };
$('opensettings').onclick = () => { view(true); $('back').focus(); };
$('back').onclick = () => { view(false); $('opensettings').focus(); };
$('login').onchange = () => chrome.storage.local.set({ useLogin: $('login').checked });
$('buttons').onchange = () => { chrome.storage.local.set({ buttons: $('buttons').checked }); showSite(); };
// Кнопка на видео для отдельного сайта
const site = () => isWeb(tab?.url) ? new URL(tab.url).hostname.replace(/^www\./, '') : '';
function showSite() {
  $('siterow').hidden = !site() || !$('buttons').checked;
  put($('siterow').querySelector('span'), `Кнопка на ${site()}`);
}
$('siteon').onchange = async () => {
  const { hiddenSites = [] } = await chrome.storage.local.get('hiddenSites');
  const rest = hiddenSites.filter(s => s !== site());
  chrome.storage.local.set({ hiddenSites: $('siteon').checked ? rest : [...rest, site()] });
};
function showFolder(r) {
  if (r?.folder) put($('folder'), r.folder);
  if (r?.type === 'error') note(r.text);
}
$('pick').onclick = async () => {
  $('pick').disabled = true;
  showFolder(await send({ action: 'pickFolder' }));
  $('pick').disabled = false;
};
$('update').onclick = async () => {
  $('update').disabled = true;
  note('Обновляю…');
  const r = await host({ cmd: 'update' });
  note(r?.text || 'Нет ответа от загрузчика');
  $('update').disabled = false;
};
// Новая версия: раз в неделю спрашиваем у GitHub её номер.
const REPO = 'graphWitte/video-downloader';
const DAY = 864e5;
const longAgo = (time, days) => Math.abs(Date.now() - (time || 0)) > days * DAY;
function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
async function showNews() {
  const s = await chrome.storage.local.get(['tellNew', 'newVersion', 'newCheckedAt', 'newClosedAt']);
  if (s.tellNew === false) { $('news').hidden = true; return; }
  if (longAgo(s.newCheckedAt, 7)) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { credentials: 'omit', signal: AbortSignal.timeout(8000) });
      const version = (await r.json()).tag_name?.match(/^v(\d+\.\d+\.\d+)$/)?.[1];
      if (!version) throw new Error('no version');
      s.newVersion = version;
      await chrome.storage.local.set({ newVersion: version, newCheckedAt: Date.now() });
    } catch {
      await chrome.storage.local.set({ newCheckedAt: Date.now() - 6 * DAY }); // не вышло, попробуем завтра
    }
  }
  const show = s.newVersion && isNewer(s.newVersion, chrome.runtime.getManifest().version) && longAgo(s.newClosedAt, 7);
  if (show) put($('news').querySelector('span'), `Вышла версия ${s.newVersion}`);
  $('news').hidden = !show || !$('tellnew').checked;
}
$('getnew').onclick = () => chrome.tabs.create({ url: `https://github.com/${REPO}/releases/latest` });
$('nonews').onclick = () => { $('news').hidden = true; chrome.storage.local.set({ newClosedAt: Date.now() }); };
$('tellnew').onchange = async () => { await chrome.storage.local.set({ tellNew: $('tellnew').checked }); showNews(); };

chrome.storage.session.onChanged.addListener(c => { if (c.jobs) { jobs = c.jobs.newValue || []; render(); } });

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  linkMode = !isWeb(tab?.url);
  const { quality: q = 'best', useLogin = true, buttons = true, hiddenSites = [], tellNew = true } = await chrome.storage.local.get(['quality', 'useLogin', 'buttons', 'hiddenSites', 'tellNew']);
  (document.querySelector(`#quality [value="${q}"]`) || document.querySelector('#quality input')).checked = true;
  $('login').checked = useLogin;
  $('buttons').checked = buttons;
  $('siteon').checked = !hiddenSites.includes(site());
  showSite();
  $('tellnew').checked = tellNew;
  showNews();
  const saved = await chrome.storage.session.get(['jobs', 'media']);
  jobs = saved.jobs || [];
  render();
  if (linkMode) $('url').focus();
  host({ cmd: 'folder' }).then(showFolder);

  const list = saved.media?.[tab?.id] || [];
  if (list.length) {
    streams = list.length;
    put($('streams').querySelector('summary'), `Найдено на странице: ${list.length}`);
    $('streams').querySelector('div').append(...list.map(m => {
      const u = new URL(m.url);
      const b = el('button', 'stream', `${m.kind}: ${u.pathname.split('/').pop() || u.hostname}`);
      b.title = m.url;
      b.onclick = () => download(m.url, m);
      return b;
    }));
  }
  // Кадр и название спрашиваем у страницы. На старых вкладках ответа не будет, обойдёмся без кадра
  if (!linkMode) page = await chrome.tabs.sendMessage(tab.id, { describe: true }, { frameId: 0 }).catch(() => null) || {};
  if (page.video === false && list.length) page.video = true;
  render();
})();
