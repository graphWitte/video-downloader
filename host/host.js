// Мост между расширением и yt-dlp (Chrome native messaging).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));


// ffmpeg мог переехать после обновления: тогда ищем его в PATH
if (!fs.existsSync(config.ffmpeg)) {
  config.ffmpeg = (process.env.PATH || '').split(';').filter(Boolean)
    .map(d => path.join(d.replace(/"/g, ''), 'ffmpeg.exe')).find(f => fs.existsSync(f)) || '';
}

// Проверяем папку настоящей записью: диск может быть отключён, а Защитник Windows может запрещать запись
function folderError(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.video-downloader-${process.pid}.tmp`);
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
  } catch (e) {
    return `Не получается сохранить в папку ${dir} (${e.code}). Выберите другую в окне расширения.`;
  }
}

let child;
let cookieDir; // временная папка с cookies, живёт только во время загрузки
const COOKIE_PREFIX = 'video-downloader-';
function removeCookies() {
  if (cookieDir) fs.rmSync(cookieDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  cookieDir = null;
}
process.on('exit', () => { try { removeCookies(); } catch {} });

// Остатки после аварийного завершения
function sweepCookies() {
  for (const name of fs.readdirSync(os.tmpdir()).filter(n => n.startsWith(COOKIE_PREFIX))) {
    const dir = path.join(os.tmpdir(), name);
    try { if (Date.now() - fs.statSync(dir).mtimeMs > 864e5) fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

function writeCookies(cookies) {
  const flag = v => v ? 'TRUE' : 'FALSE';
  const lines = cookies
    .map(c => [(c.httpOnly ? '#HttpOnly_' : '') + c.domain, flag(!c.hostOnly), c.path, flag(c.secure), c.expires, c.name, c.value].map(String))
    .filter(fields => !fields.some(f => /[\t\r\n]/.test(f)))
    .map(fields => fields.join('\t'));
  cookieDir = fs.mkdtempSync(path.join(os.tmpdir(), COOKIE_PREFIX));
  const file = path.join(cookieDir, 'cookies.txt');
  fs.writeFileSync(file, ['# Netscape HTTP Cookie File', ...lines, ''].join('\n'), { mode: 0o600 });
  return file;
}
function send(message, done) {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]), done);
}
const end = message => send(message, () => process.exit(0));

const formats = {
  best: ['-S', 'res,fps,vcodec:h264,acodec:aac'],
  1080: ['-S', 'res:1080,fps,vcodec:h264,acodec:aac'],
  720: ['-S', 'res:720,fps,vcodec:h264,acodec:aac'],
  480: ['-S', 'res:480,fps,vcodec:h264,acodec:aac'],
  mp3: ['-x', '--audio-format', 'mp3', '--audio-quality', '0']
};

function run(args, onLine, onClose) {
  child = spawn(config.ytdlp, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  let errors = '';
  let rest = '';
  child.stdout.setEncoding('utf8').on('data', d => {
    const lines = (rest + d).split(/\r?\n/);
    rest = lines.pop();
    lines.forEach(onLine);
  });
  child.stderr.setEncoding('utf8').on('data', d => { errors = (errors + d).slice(-8000); });
  child.on('error', e => end({ type: 'error', text: `Не удалось запустить yt-dlp: ${e.message}` }));
  child.on('close', code => { child = null; if (rest) onLine(rest); onClose(code, errors); });
}

const NEEDS_LOGIN = /not a bot|sign in|log ?in|logged|cookies|private|members/i;
const lastError = errors => errors.split(/\r?\n/).filter(l => l.startsWith('ERROR:')).pop() || '';

function explain(errors, usedLogin) {
  const line = lastError(errors).slice(7).trim() || 'yt-dlp завершился с ошибкой';
  if (/DRM/i.test(line)) return 'Видео защищено DRM, скачать его нельзя.';
  if (/Unsupported URL/i.test(line)) return 'На этой странице видео не найдено. Включите его, подождите пару секунд и нажмите «Скачать» ещё раз.';
  if (/not a bot/i.test(line)) return 'YouTube временно не отдаёт это видео: подозревает бота. Отключите VPN, если он включён, или попробуйте позже.';
  if (NEEDS_LOGIN.test(line)) return usedLogin
    ? 'Не помог и вход в аккаунт. Проверьте, что вы вошли на сайт в этом браузере и видео открывается.'
    : 'Сайт требует вход. Войдите на него в этом браузере и включите «использовать мой аккаунт».';
  if (/timed out|timeout/i.test(line)) return 'Сервер с видео не ответил. Попробуйте позже.';
  if (/getaddrinfo|Failed to resolve|establish a new connection|WinError 100\d\d|Connection (refused|reset|aborted)/i.test(line)) return 'Не удалось связаться с сайтом. Проверьте интернет.';
  if (/HTTP Error 403/i.test(line)) return 'Сервер отказал в доступе к этому видео.';
  if (/HTTP Error 404|unavailable|has been removed/i.test(line)) return 'Видео недоступно: его удалили, закрыли или не показывают в вашей стране.';
  return line.slice(0, 300);
}

// Имя для потоков: в их адресах обычно только «manifest» или «index»
function outputName(name) {
  const clean = String(name).replace(/[<>:"/\\|?*%\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[. ]+$/, '');
  return `${clean || 'Видео'} [${Date.now().toString(36)}].%(ext)s`;
}

function download({ url, quality, referer, cookies, name, userAgent }) {
  sweepCookies();
  const web = u => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
  if (!web(url)) return end({ type: 'error', text: 'Неверная ссылка' });
  const problem = config.ffmpeg ? folderError(config.downloads) : 'Не найден ffmpeg. Запустите установщик ещё раз.';
  if (problem) return end({ type: 'error', text: problem });
  const args = [
    '--ignore-config', '--no-playlist', '--newline', '--progress', '--no-mtime', '--windows-filenames',
    '--encoding', 'utf-8', '--js-runtimes', `node:${process.execPath}`, '--ffmpeg-location', config.ffmpeg,
    '--merge-output-format', 'mp4', '-P', config.downloads, '-o', name ? outputName(name) : '%(title).120B [%(id).40B].%(ext)s',
    '--progress-template', 'download:VDL|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
    '--progress-template', 'postprocess:VDLPOST',
    '--print', 'before_dl:VDLTITLE|%(title)s', '--print', 'after_move:VDLFILE|%(filepath)s',
    ...(Object.hasOwn(formats, quality) ? formats[quality] : formats.best)
  ];
  if (web(referer)) args.push('--referer', referer);
  if (userAgent) args.push('--user-agent', String(userAgent), ...(web(referer) ? ['--add-headers', `Origin:${new URL(referer).origin}`] : []));
  let file;
  let last = 0;
  const attempt = extra => run([...args, ...extra, '--', url], line => {
    if (line.startsWith('VDLTITLE|')) name || send({ type: 'title', title: line.slice(9) });
    else if (line.startsWith('VDLFILE|')) file = line.slice(8);
    else if (line.startsWith('VDLPOST')) send({ type: 'processing' });
    else if (line.startsWith('VDL|')) {
      const [, percent, speed, eta] = line.split('|').map(s => s.trim());
      if (Date.now() - last < 300 && !percent.startsWith('100')) return;
      last = Date.now();
      const known = s => s && !/unknown|^N\/?A$/i.test(s);
      send({
        type: 'progress', percent: parseFloat(percent) || 0,
        text: [percent, known(speed) && speed.replace(/([KMG])iB\/s/, (_, k) => ` ${{ K: 'КБ', M: 'МБ', G: 'ГБ' }[k]}/с`), known(eta) && `осталось ${eta}`].filter(Boolean).join(' · ')
      });
    }
  }, (code, errors) => {
    if (code === 0 && file) return end({ type: 'done', file });
    const usedLogin = extra.length > 0;
    if (!usedLogin && cookies?.length && NEEDS_LOGIN.test(lastError(errors))) {
      send({ type: 'progress', percent: 0, text: 'Пробую с вашим аккаунтом…' });
      return attempt(['--cookies', writeCookies(cookies)]);
    }
    end({ type: 'error', text: explain(errors, usedLogin) });
  });
  attempt([]);
}

function reveal({ file }) {
  const full = path.resolve(String(file));
  if (!fs.existsSync(full)) return end({ type: 'error', text: 'Файл перемещён или удалён' });
  spawn('explorer.exe', [`/select,"${full}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref();
  end({ type: 'ok' });
}

const folder = () => end({ type: 'ok', folder: config.downloads });

function pickFolder() {
  let picked = '';
  child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'pick-folder.ps1'), '-Current', config.downloads], { windowsHide: true });
  child.stdout.setEncoding('utf8').on('data', d => { picked += d; });
  child.on('error', e => end({ type: 'error', text: `Не удалось открыть выбор папки: ${e.message}` }));
  child.on('close', () => { child = null; setFolder({ dir: picked.trim() || config.downloads }); });
}

function setFolder({ dir }) {
  const problem = folderError(dir);
  if (problem) return end({ type: 'error', text: problem });
  config.downloads = dir;
  fs.writeFileSync(path.join(__dirname, 'config.json'), JSON.stringify(config, null, 2));
  folder();
}

// Картинки скачивает сам браузер, потом переносим их в выбранную папку
function move({ file }) {
  const from = path.parse(path.resolve(String(file)));
  if (from.dir.toLowerCase() === path.resolve(config.downloads).toLowerCase()) return end({ type: 'ok' });
  const problem = folderError(config.downloads);
  if (problem) return end({ type: 'error', text: problem });
  let to = path.join(config.downloads, from.base);
  for (let i = 1; fs.existsSync(to); i++) to = path.join(config.downloads, `${from.name} (${i})${from.ext}`);
  const source = path.join(from.dir, from.base);
  try {
    fs.copyFileSync(source, to, fs.constants.COPYFILE_EXCL);
    fs.unlinkSync(source);
    end({ type: 'ok', file: to });
  } catch (e) { end({ type: 'error', text: `Картинка осталась в ${from.dir}: ${e.message}` }); }
}

function update() {
  let last = '';
  run(['--ignore-config', '-U'], line => { if (line.trim()) last = line.trim(); }, (code, errors) =>
    end(code === 0 ? { type: 'ok', text: last || 'Готово' } : { type: 'error', text: explain(errors) }));
}

let input = Buffer.alloc(0);
process.stdin.on('data', d => {
  input = Buffer.concat([input, d]);
  if (input.length < 4) return;
  const size = input.readUInt32LE(0);
  if (input.length < 4 + size) return;
  const message = JSON.parse(input.subarray(4, 4 + size).toString('utf8'));
  input = input.subarray(4 + size);
  const command = { download, reveal, update, folder, pickFolder, move }[message.cmd];
  if (command) command(message);
  else end({ type: 'error', text: 'Неизвестная команда' });
});
process.stdin.on('end', () => { // отмена или закрытие браузера
  if (child) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  process.exit(0);
});
