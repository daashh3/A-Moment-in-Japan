# A Moment in Japan

A 3D Japanese culture exhibition for desktop browsers and Meta Quest 3S. Walk through a spring courtyard, meet three anime characters, and explore a kimono atelier. Complete the three activities to stamp your Culture Passport and reveal a digital keepsake.

**Exhibition © 2026 [daashh3](https://github.com/daashh3)**

![Start menu in a lantern-lit Japanese hall, with the game title and Start game button](docs/screenshots/start-menu.jpg)

[Play in a browser](#play-in-a-browser) · [Install on Quest 3S](#install-on-quest-3s) · [Controls](#controls) · [Build the APK](#build-the-apk)

## Explore the exhibition

### Sakura garden

Sweep the brass handle to send petals drifting through a courtyard with stone paths, lanterns, and a samurai display. Select the tree to learn about *hanami*, the tradition of viewing cherry blossoms.

![Cherry blossoms over a garden with a samurai, Japanese lanterns, stepping stones, and the hanami information card](docs/screenshots/sakura-garden.jpg)

### Anime gallery

Select Luffy, Tanjiro, and Mikasa to read each character’s story and learn which series they come from. Visit all three to earn the anime stamp.

![Luffy, Tanjiro, and Mikasa on individual display stands in a lantern-lit gallery](docs/screenshots/anime-gallery.jpg)

### Kimono atelier

Turn the mannequin and use the fitting mirror to see the kimono from behind. Select the garment’s markers to learn about its construction and motifs.

![A patterned kimono on a mannequin beside a mirror, with interactive markers over the fabric](docs/screenshots/kimono-atelier.jpg)

## Play in a browser

From the project root, run:

```powershell
node server.cjs
```

Open [the local exhibit](http://127.0.0.1:8001/) and choose **Start game**. The browser version uses Three.js 0.187.0 from a CDN and reads the models from `models/`.

The Windows launcher opens the exhibit and prints its address:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-A-Moment-in-Japan.ps1
```

The launcher prefers your Wi-Fi IPv4 address on port 8001. Add `-ListenAddress 127.0.0.1` for local-only use.

## Install on Quest 3S

Use the `A-Moment-in-Japan.apk` release file or [build it locally](#build-the-apk). Install it with the [SideQuest desktop app](https://sidequestvr.com/setup-howto/), then open **A Moment in Japan** in the headset’s app library under **Unknown Sources**. This build bundles the models, JavaScript, and audio and opens directly in immersive VR.

The browser version also supports **Enter VR** from a secure origin. To test it over USB, add `-QuestUsb` to the Windows launcher with Developer Mode and USB debugging enabled. Then open `http://localhost:8001/` in Quest Browser. The USB setup uses Android Platform Tools or Meta VR Developer Hub. [Meta’s USB browser debugging guide](https://developers.meta.com/vr/documentation/web/browser-remote-debugging/)

## Controls

| Action | Desktop | Meta Quest |
| --- | --- | --- |
| Look around | Drag in **Orbit 360°** | Turn your head or push the right stick sideways for a 30° turn |
| Move | **WASD** or arrow keys | Left stick to walk. Hold the right stick forward to aim a teleport, then release on a landing ring |
| Select and drag | Switch to **Interact** with **O**, then click or drag | Aim and pull the trigger or pinch. Hold the trigger or pinch while moving a brass handle |
| Bring the reading board into reach | **R** recenters the view | Press **B** or **Y**, or choose **Board** |
| Move with hand tracking | — | Choose **Move**, look at the floor, then pinch on a landing ring |

The **Assist sweep** and **Turn the mannequin** buttons can perform the exhibit gestures for you. Scene shortcuts **1–6** and the testing panel on the **backtick** key are available on desktop. Reloading starts a new passport.

## Build the APK

With Node.js 24 and npm, run from the project root:

```powershell
cd apk
npm install
npm run build
```

The build writes `apk/A-Moment-in-Japan.apk` with package ID `com.daashh3.amomentinjapan`. It bundles the project with esbuild, renders the music and effects to WAV, and packages the result with [IWER Native](https://meta-quest.github.io/immersive-web-emulation-runtime/native.html). Use the same signing key when updating an existing installation.

The APK was installed on a Quest 3S and checked in the start menu and kimono atelier. The application targets 72 Hz, with a rendering detail toggle in its VR guide.

## Asset credits and references

- Garden props came from `Japan_Lanter1BLENDER.rar`, `Japan_Lantern2BLENDER.rar`, and `2001999fbx.rar`. The samurai uses `Samurai.blend` and the matching maps from `texturen.rar`.
- Character models use `Big_Luffy.rar`, `Scene_1(1).blend`, and `mikasa.rar`. The kimono uses the crane-and-turtle fabric from `FreeKimono7.zip`.
- Exhibit research used the [Japan National Tourism Organization’s sakura guide](https://www.japan.travel/en/ca/sakura-cherry-blossom/), the [Japanese government’s guide to kimono motifs](https://www.gov-online.go.jp/eng/publicity/book/hlj/html/202312/202312_03_en.html), and the official profiles for [Luffy](https://one-piece.com/character/luffy/index.html), [Tanjiro](https://demonslayer-anime.com/risshihen/character/?chara=tanjiro), and [Mikasa](https://www.shingeki.tv/season1/character/).
