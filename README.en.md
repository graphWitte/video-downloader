# Video Downloader

[Русский](README.md) | English

A browser extension for Chrome, Edge and Opera on Windows. It saves video, audio and images from YouTube, VK and other sites supported by [yt-dlp](https://github.com/yt-dlp/yt-dlp).

<img src="docs/demo.gif" width="380" alt="The video frame turns black and white, then fills with color from left to right as the download runs">

The interface is in Russian for now.

## Features

- A small button on the video. It appears on hover, and you can drag it anywhere or close it on one site or everywhere
- The video frame itself shows the download progress
- Quality: best, 1080p, 720p, 480p or audio only as MP3
- Download by link or from the right-click menu
- Can use your account on a site that requires signing in (you can turn this off)
- Choose where files are saved
- Tells you about a new version once a week. You can close the notice or turn it off

DRM-protected videos can't be downloaded.

## Install

1. Download the `VideoDownloader` archive from [Releases](../../releases) and unpack it.
2. Double-click `install.cmd`. Windows may ask whether you want to run a file from the internet.
3. Open `chrome://extensions` (`edge://extensions` in Edge, `opera://extensions` in Opera) and turn on Developer mode.
4. Click "Load unpacked" and choose the `VideoDownloader\extension` folder in your user folder.

The script looks for Node.js and ffmpeg on your computer. Whatever is missing is downloaded from the official sites together with yt-dlp, and the checksums are verified. You don't need administrator rights.

It's plain text: [`install.cmd`](install.cmd) runs [`install.ps1`](install.ps1). You can read both in Notepad before running them.

## Update

Download the new archive, run `install.cmd` again, then click the reload arrow on the extension card and refresh your open tabs. Your settings and download folder are kept.

## Uninstall

Run this in PowerShell, then remove the extension in the browser:

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\VideoDownloader\uninstall.ps1"
```

## How it works

| Folder | Contents |
|---|---|
| `extension` | The extension: on-page buttons, popup and download list |
| `host` | A Node.js program started by the browser. It runs yt-dlp |
| `setup` | A windowed installer in C#, which you can build yourself |

The extension sends the link to `host.js` through [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), and `host.js` runs yt-dlp. Cookies are taken only from the site you are downloading from and are deleted right after the download.

Once a week the extension asks GitHub for the latest version number. It sends no data of its own, but GitHub sees your IP address, as any website does.

## Please note

Download only what you have the right to: your own videos, openly licensed ones, or with the author's permission.

Frames in the GIF: Big Buck Bunny, © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## License

Code: [MIT](LICENSE).
