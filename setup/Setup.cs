// Установщик «Скачать видео»: распаковывает расширение и докачивает yt-dlp, Node.js и ffmpeg.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Скачать видео: установка")]
[assembly: AssemblyProduct("Скачать видео")]
[assembly: AssemblyVersion("1.1.0.0")]

class Tool
{
    public string Title, File, Url, SumsUrl, SumsName;
    public int Size; // МБ
}

class Setup : Form
{
    const string HostName = "com.local.video_downloader";
#if TEST
    static readonly string Dir = Environment.GetEnvironmentVariable("VD_TEST_DIR");
    static readonly string Source = Environment.GetEnvironmentVariable("VD_TEST_URL");
    static readonly string[] Roots = { @"Software\VideoDownloaderTest" };
#else
    static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "VideoDownloader");
    static readonly string[] Roots = { @"Software\Google\Chrome", @"Software\Microsoft\Edge" }; // Opera читает ветку Chrome
#endif
    static readonly string Host = Path.Combine(Dir, "host");
    static readonly string Ext = Path.Combine(Dir, "extension");

    static readonly Tool[] Tools = {
        new Tool { Title = "yt-dlp", File = "yt-dlp.exe", Size = 23, SumsName = "yt-dlp.exe",
            Url = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
            SumsUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS" },
        new Tool { Title = "Node.js", File = "node.exe", Size = 83, SumsName = "win-x64/node.exe",
            Url = "https://nodejs.org/dist/latest-v22.x/win-x64/node.exe",
            SumsUrl = "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt" },
        new Tool { Title = "ffmpeg", File = "ffmpeg.exe", Size = 114, SumsName = "ffmpeg-release-essentials.zip",
            Url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
            SumsUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256" }
    };

    // Где искать готовые программы, если их нет в нашей папке
    static IEnumerable<string> SearchDirs()
    {
#if TEST
        return Environment.GetEnvironmentVariable("VD_TEST_PATH").Split(';');
#else
        Func<Environment.SpecialFolder, string> known = Environment.GetFolderPath;
        var dirs = new List<string> { // постоянные места раньше PATH: путь с номером версии исчезнет при обновлении
            Path.Combine(known(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\WinGet\Links"),
            Path.Combine(known(Environment.SpecialFolder.ProgramFiles), "nodejs"),
            Path.Combine(known(Environment.SpecialFolder.ProgramFiles), @"ffmpeg\bin"),
            @"C:\ffmpeg\bin"
        };
        foreach (var target in new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.User, EnvironmentVariableTarget.Machine })
            dirs.AddRange((Environment.GetEnvironmentVariable("PATH", target) ?? "").Split(';'));
        return dirs;
#endif
    }

    static string FindTool(Tool tool)
    {
        var own = Path.Combine(Host, tool.File);
        if (File.Exists(own)) return own;
        if (tool.File == "yt-dlp.exe") return null; // своя копия, чтобы работала кнопка «Обновить»
        foreach (var raw in SearchDirs().Select(d => d.Trim().Trim('"')).Where(d => d != "").Distinct(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                var dir = Environment.ExpandEnvironmentVariables(raw);
                var file = Path.Combine(dir, tool.File);
                if (!Path.IsPathRooted(dir) || !File.Exists(file)) continue;
                if (tool.File == "node.exe")
                {
                    if (file.Any(c => c > 126 || c == '%')) continue; // такой путь ненадёжен в host.bat
                    var m = Regex.Match(Output(file, "--version"), @"^v(\d+)\.");
                    if (m.Success && int.Parse(m.Groups[1].Value) >= 22) return file;
                }
                else
                {
                    var probe = Path.Combine(dir, "ffprobe.exe");
                    if (!File.Exists(probe) || !Output(probe, "-version").StartsWith("ffprobe version")) continue;
                    var m = Regex.Match(Output(file, "-version"), @"^ffmpeg version (n?(\d+)\.|N-|\d{4}-)");
                    if (m.Success && (!m.Groups[2].Success || int.Parse(m.Groups[2].Value) >= 5)) return file;
                }
            }
            catch (Exception) { } // битая запись в PATH или незапускаемый файл
        }
        return null;
    }

    static string Output(string file, string args)
    {
        var info = new ProcessStartInfo(file, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
        using (var p = Process.Start(info))
        {
            var output = p.StandardOutput.ReadToEndAsync();
            if (!p.WaitForExit(5000)) { p.Kill(); return ""; }
            return output.Wait(1000) ? output.Result : "";
        }
    }

    readonly Label text = new Label { AutoSize = false, Location = new Point(20, 58), Size = new Size(440, 190) };
    readonly Label folderTitle = new Label { Text = "Куда сохранять скачанное:", AutoSize = true, Location = new Point(20, 196) };
    readonly TextBox folder = new TextBox { Location = new Point(20, 220), Size = new Size(334, 25), ReadOnly = true, Text = SavedFolder() };
    readonly Button browse = new Button { Text = "Выбрать…", Location = new Point(362, 218), Size = new Size(98, 29) };
    readonly ProgressBar bar = new ProgressBar { Location = new Point(20, 256), Size = new Size(440, 10), Visible = false };
    readonly Button main = new Button { Size = new Size(170, 34), Location = new Point(290, 280) };
    readonly Button second = new Button { Size = new Size(120, 34), Location = new Point(160, 280) };
    bool busy, started;

    Setup()
    {
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI", 9.75f);
        Text = "Скачать видео";
        ClientSize = new Size(480, 332);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var title = new Label {
            Text = "Скачать видео", AutoSize = true, Location = new Point(16, 16), Font = new Font("Segoe UI Semibold", 15f)
        };
        Controls.AddRange(new Control[] { title, folderTitle, folder, browse, text, bar, main, second });
        AcceptButton = main;
        browse.Click += (s, e) =>
        {
            using (var d = new FolderBrowserDialog { Description = "Куда сохранять скачанное?", SelectedPath = folder.Text })
                if (d.ShowDialog(this) == DialogResult.OK) folder.Text = d.SelectedPath;
        };
        FormClosing += (s, e) => { if (busy) e.Cancel = true; };
        ShowStart();
    }

    void SetButtons(string mainText, EventHandler onMain, string secondText, EventHandler onSecond)
    {
        mainClick = onMain;
        secondClick = onSecond;
        main.Text = mainText;
        second.Text = secondText ?? "";
        second.Visible = secondText != null;
    }
    EventHandler mainClick, secondClick;

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        ActiveControl = main;
        main.Click += (s, a) => mainClick(s, a);
        second.Click += (s, a) => secondClick(s, a);
    }

    void ShowFolder(bool visible)
    {
        folderTitle.Visible = folder.Visible = browse.Visible = visible;
        text.Height = (visible ? folderTitle.Top - 4 : bar.Top - 6) - text.Top;
    }

    static string SavedFolder()
    {
        try // при переустановке сохраняем прежний выбор
        {
            var config = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(File.ReadAllText(Path.Combine(Host, "config.json")));
            return config["downloads"];
        }
        catch { return DefaultFolder(); }
    }

    static string DefaultFolder()
    {
#if TEST
        return Path.Combine(Dir, "dl");
#else
        return Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
            "{374DE290-123F-4565-9164-39C4925E467B}", null) as string
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
#endif
    }

    static void CheckFolder(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            var probe = Path.Combine(dir, ".video-downloader.tmp");
            File.WriteAllText(probe, "");
            File.Delete(probe);
        }
        catch (Exception e) { throw new Exception("В папку " + dir + " нельзя сохранять файлы. Выберите другую.\n\n" + e.Message); }
    }

    void ShowStart()
    {
        bool installed = Directory.Exists(Host);
        const string intro = "Расширение для Chrome, Edge и Opera. Скачивает видео, звук и картинки с YouTube и других сайтов. Права администратора не нужны.\n\n";
        text.Text = intro + "Проверяю, что уже есть на компьютере…";
        ShowFolder(true);
        Shown += async (s, e) =>
        {
            var found = await Task.Run(() => Tools.Select(FindTool).ToArray());
            if (busy || started) return;
            var have = Tools.Where((t, i) => found[i] != null).Select(t => t.Title).ToArray();
            var need = Tools.Where((t, i) => found[i] == null).ToArray();
            text.Text = intro + (have.Length > 0 ? "Уже есть: " + string.Join(", ", have) + ".\n" : "")
                + (need.Length > 0 ? "Скачаю с официальных сайтов: " + string.Join(", ", need.Select(t => t.Title))
                    + ", примерно " + need.Sum(t => t.Size) + " МБ." : "Ничего докачивать не нужно.");
        };
        SetButtons(installed ? "Переустановить" : "Установить", async (s, e) => await Install(),
            installed ? "Удалить" : null, (s, e) => Uninstall());
    }

    async Task Install()
    {
        busy = started = true;
        ShowFolder(false);
        main.Enabled = second.Enabled = false;
        bar.Visible = true;
        try
        {
            if (!Environment.Is64BitOperatingSystem) throw new Exception("Нужна 64-разрядная Windows.");
            CheckFolder(folder.Text);
            Directory.CreateDirectory(Host);
            Directory.CreateDirectory(Ext);
            text.Text = "Проверяю, что уже есть на компьютере…";
            var paths = new Dictionary<string, string>();
            foreach (var tool in Tools)
            {
                var found = await Task.Run(() => FindTool(tool));
                if (found == null) { await Fetch(tool); found = Path.Combine(Host, tool.File); }
                paths[tool.File] = found;
            }
            Unpack();
            Configure(folder.Text, paths["node.exe"], paths["ffmpeg.exe"]);
            ShowDone();
        }
        catch (Exception e)
        {
            var hint = e is WebException ? "\n\nПроверьте интернет и попробуйте ещё раз."
                : e is IOException || e is UnauthorizedAccessException ? "\n\nЗакройте браузер и попробуйте ещё раз." : "";
            text.Text = "Не получилось установить.\n\n" + e.Message + hint;
            ShowFolder(true);
            SetButtons("Повторить", async (s, a) => await Install(), null, null);
        }
        bar.Visible = false;
        main.Enabled = second.Enabled = true;
        busy = false;
    }

    async Task Fetch(Tool tool)
    {
        var target = Path.Combine(Host, tool.File);
        var tmp = target + ".download";
        text.Text = "Скачиваю " + tool.Title + "…";
        bar.Value = 0;
        try
        {
            using (var web = new WebClient())
            {
                web.Headers[HttpRequestHeader.UserAgent] = "VideoDownloaderSetup";
                var sums = await web.DownloadStringTaskAsync(Address(tool.SumsUrl));
                var expected = FindSum(sums, tool.SumsName);
                web.Headers[HttpRequestHeader.UserAgent] = "VideoDownloaderSetup";
                web.DownloadProgressChanged += (s, e) =>
                {
                    if (!busy || e.ProgressPercentage < bar.Value) return;
                    bar.Value = e.ProgressPercentage;
                    text.Text = string.Format("Скачиваю {0}: {1} из {2} МБ", tool.Title,
                        e.BytesReceived >> 20, Math.Max(e.TotalBytesToReceive, 0) >> 20);
                };
                await web.DownloadFileTaskAsync(Address(tool.Url), tmp);
                var actual = await Task.Run(() => Hash(tmp));
                if (expected == null || !actual.Equals(expected, StringComparison.OrdinalIgnoreCase))
                    throw new Exception("Контрольная сумма " + tool.Title + " не совпала. Файл удалён, установка остановлена.");
            }
            if (tool.Url.EndsWith(".zip")) await Task.Run(() => UnzipFfmpeg(tmp));
            else { File.Delete(target); File.Move(tmp, target); }
        }
        finally { File.Delete(tmp); }
    }

    static Uri Address(string url)
    {
#if TEST
        return new Uri(Source + Path.GetFileName(url));
#else
        return new Uri(url);
#endif
    }

    static string FindSum(string sums, string name)
    {
        if (Regex.IsMatch(sums.Trim(), "^[0-9a-fA-F]{64}$")) return sums.Trim();
        var m = Regex.Match(sums, @"^([0-9a-fA-F]{64})\s+\*?" + Regex.Escape(name) + @"\s*$", RegexOptions.Multiline);
        return m.Success ? m.Groups[1].Value : null;
    }

    static string Hash(string file)
    {
        using (var sha = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
    }

    static void UnzipFfmpeg(string zip)
    {
        using (var archive = ZipFile.OpenRead(zip))
            foreach (var name in new[] { "ffprobe.exe", "ffmpeg.exe" }) // ffmpeg последним: по нему видно, что всё распаковано
                archive.Entries.First(e => e.FullName.EndsWith("bin/" + name)).ExtractToFile(Path.Combine(Host, name), true);
    }

    static void Unpack()
    {
        var self = Assembly.GetExecutingAssembly();
        foreach (var name in self.GetManifestResourceNames().Where(n => n.StartsWith("extension/") || n.StartsWith("host/")))
            using (var from = self.GetManifestResourceStream(name))
            using (var to = File.Create(Path.Combine(Dir, name.Replace('/', '\\'))))
                from.CopyTo(to);
    }

    static void Configure(string downloads, string node, string ffmpeg)
    {
        var utf8 = new UTF8Encoding(false);
        var json = new JavaScriptSerializer();
        File.WriteAllText(Path.Combine(Host, "config.json"), json.Serialize(new Dictionary<string, string> {
            { "ytdlp", Path.Combine(Host, "yt-dlp.exe") }, { "ffmpeg", ffmpeg }, { "downloads", downloads }
        }), utf8);
        // Пути через %~dp0: имя пользователя может быть на кириллице
        if (node == Path.Combine(Host, "node.exe")) node = "%~dp0node.exe";
        File.WriteAllText(Path.Combine(Host, "host.bat"), "@echo off\r\nset \"NODE=" + node + "\"\r\n"
            + "if not exist \"%NODE%\" set \"NODE=node.exe\"\r\n\"%NODE%\" \"%~dp0host.js\"\r\n", utf8);
        var manifest = Path.Combine(Host, HostName + ".json");
        var id = File.ReadAllText(Path.Combine(Host, "extension-id.txt")).Trim();
        File.WriteAllText(manifest, json.Serialize(new Dictionary<string, object> {
            { "name", HostName }, { "description", "Video downloader" }, { "path", Path.Combine(Host, "host.bat") },
            { "type", "stdio" }, { "allowed_origins", new[] { "chrome-extension://" + id + "/" } }
        }), utf8);
        foreach (var root in Roots)
            using (var key = Registry.CurrentUser.CreateSubKey(root + @"\NativeMessagingHosts\" + HostName))
                key.SetValue("", manifest);
    }

    void ShowDone()
    {
        text.Text = "Почти готово. Добавьте расширение в браузер:\n\n"
            + "1. Откройте в адресной строке chrome://extensions\n    (в Edge edge://extensions, в Opera opera://extensions)\n"
            + "2. Включите «Режим разработчика»\n"
            + "3. Нажмите «Загрузить распакованное» и вставьте путь к папке. Кнопка ниже его скопирует.\n\n"
            + "Не удаляйте папку VideoDownloader. Если сайт требует вход, расширение использует ваш аккаунт на нём; "
            + "это отключается галочкой.";
        SetButtons("Скопировать путь", (s, e) => { Clipboard.SetText(Ext); main.Text = "Скопировано"; },
            "Закрыть", (s, e) => Close());
    }

    void Uninstall()
    {
#if !TEST
        if (MessageBox.Show(this, "Удалить загрузчик и папку " + Dir + "?\nСкачанные видео останутся.", Text,
            MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
#endif
        try
        {
            foreach (var sub in new[] { Host, Ext }) if (Directory.Exists(sub)) Directory.Delete(sub, true);
            foreach (var root in Roots)
                Registry.CurrentUser.DeleteSubKeyTree(root + @"\NativeMessagingHosts\" + HostName, false);
            // Саму папку убираем, только если в ней нет чужих файлов
            var old = Path.Combine(Dir, "uninstall.ps1");
            if (File.Exists(old)) File.Delete(old);
            if (!Directory.EnumerateFileSystemEntries(Dir).Any()) Directory.Delete(Dir);
            started = true;
            ShowFolder(false);
            text.Text = "Загрузчик удалён.\n\nОсталось убрать расширение «Скачать видео» на странице расширений браузера.";
            SetButtons("Закрыть", (s, e) => Close(), null, null);
        }
        catch (Exception e)
        {
            text.Text = "Не удалось удалить всё.\n\n" + e.Message + "\n\nЗакройте браузер и попробуйте ещё раз.";
        }
    }

#if TEST
    void Shot(string name)
    {
        Refresh();
        using (var b = new Bitmap(Width, Height)) { DrawToBitmap(b, new Rectangle(0, 0, Width, Height)); b.Save(name + ".png"); }
        File.AppendAllText("log.txt", name + ": " + text.Text.Replace("\n", " / ") + "\r\n");
    }
#endif

    [STAThread]
    static void Main(string[] args)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var form = new Setup();
#if TEST
        form.Shown += async (s, e) =>
        {
            if (args[0] == "install") { form.Shot("start"); await form.Install(); form.Shot("done"); }
            else { form.Shot("again"); form.Uninstall(); form.Shot("removed"); }
            form.Close();
        };
#endif
        Application.Run(form);
    }
}
