# A Moment in Japan

A six-scene Japanese culture exhibition with timber halls, paper lanterns, a spring courtyard, and a cultural passport. Three.js 0.187.0 loads from the CDN and the exhibit models are local GLBs.

Exhibition © 2026 [daashh3](https://github.com/daashh3).

## Quest APK

Build the Quest APK using the steps below, or download A-Moment-in-Japan.apk from a published GitHub Release. Install it with SideQuest and open **A Moment in Japan** from the headset app library.

To rebuild, use Node.js 24 in the `apk/` folder and run `npm install` followed by `npm run build`. The build bundles the shared scene code with esbuild, bakes the audio into WAV files, and packs the APK using [Meta’s experimental IWER Native runtime](https://meta-quest.github.io/immersive-web-emulation-runtime/native.html). Updates on an existing installation need the same app identifier and signing key.

## Run

On Windows, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-A-Moment-in-Japan.ps1` from this folder. It opens the exhibit in your default browser and prints the address. It prefers the computer’s Wi-Fi IPv4 address and falls back to loopback when no local network address is found. Use `-ListenAddress 127.0.0.1` to keep it on this computer.

Run `node server.cjs` and open `http://127.0.0.1:8001/`. The server uses Node.js built-ins.

To share the exhibit on your local network, run `node server.cjs 192.168.1.14`, replacing the example with the computer’s Wi-Fi IPv4 address from `ipconfig`. Open the address printed by the server from a device on the same network. The server listens on TCP port 8001 at the selected IPv4 address. Press Ctrl+C to stop it.

For HTTPS hosting, serve `index.html`, `main.js`, `styles.css`, and the exhibit GLBs under `models/`. Preserve the relative paths. The lobby starts loading the exhibits, and the garden loads its lanterns, stepping stones, and samurai when you enter.

On Quest 3S, open the HTTPS URL in Meta Quest Browser and select **Enter VR**. A computer's plain HTTP LAN address is not a secure WebXR context. The button appears when the browser reports immersive VR support. [Meta documents in-browser WebXR emulation](https://developers.meta.com/vr/documentation/web/) separately from its [standalone OpenXR simulator](https://developers.meta.com/vr/documentation/native/xrsim-intro/).

For Quest development over USB, connect the headset with Developer Mode and USB debugging enabled, then run `powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-A-Moment-in-Japan.ps1 -QuestUsb`. It uses Android Platform Tools or Meta VR Developer Hub to forward TCP port 8001 to this computer. In Meta Quest Browser, open `http://localhost:8001/` and select **Enter VR**. [Meta documents USB browser debugging](https://developers.meta.com/vr/documentation/web/browser-remote-debugging/) and [WebXR on localhost](https://developers.meta.com/vr/documentation/web/port-vr-xr/).

## Desktop testing

- Drag to orbit and scroll to zoom. Press O or use the mode button to switch between Orbit and Interact. In Interact, drag the brass handles with the left button or one finger. Right-drag still orbits. On touchscreens, two fingers turn or zoom the view. R recenters. WASD or arrows move.
- Escape goes to the lobby. M toggles mute. Keys 1–6 jump to the scenes for testing.
- Backtick or uppercase D (Shift+D) opens the testing panel. Lowercase d continues to move right. The panel offers scene selection, gaze dwell, simulated pinch/select, and FPS with the most recent draw count.
- Hover a target for 1.4 seconds. Selection fires once until you leave that target. After a scene change, move your aim to start a new dwell. Mouse, gaze, pinch, and controller selection share a raycast path.
- Sweep the Sakura handle to release petals, select all three anime designs, and turn the kimono mannequin to earn the three stamps. The Assist buttons move the same handles. Open the Passport, then reveal the keepsake. Reloading resets progress.
- Select Luffy, Tanjiro, and Mikasa in the Anime gallery to read about their stories and series. Select the Sakura tree for hanami or the kimono markers for customs and motifs. The fitting mirror shows the garment from behind.
- The tall and paper garden lanterns come from `Japan_Lanter1BLENDER.rar` and `Japan_Lantern2BLENDER.rar`. The stone lantern and eight stepping stones preserve the arrangement from `2001999fbx.rar` and share one placement in the garden.
- The samurai uses the posed model from `Samurai.blend` and the matching material maps from `texturen.rar`.
- The reading card sits over the desktop view. In VR, the card and controls sit on a fixed reading board.

## XR input

- Move with the left stick. Push the right stick sideways for a 30° turn. Hold it forward to aim a teleport and release when the landing ring appears.
- With hand tracking, choose **Move** on the board, look at the floor, and pinch to step to the marked spot. Virtual movement respects walls and exhibit stands.
- Aim and pinch, use a trigger, touch nearby controls, or hold the reticle over a button. Hold the pinch or trigger and move sideways to operate a brass handle. Release to let go.
- Use **Board** or the **B** or **Y** button to bring the reading board back into reach. **Guide** shows the controls and the rendering detail toggle.

## Sound

An original 79-second instrumental loop uses quiet, widely spaced plucked and breath-like tones inspired by koto and shakuhachi. Web Audio also synthesizes the click, transition, petal, fabric, and passport cues. Audio starts after the first interaction and the music continues between rooms. **Mute music** silences the score. **Mute all** silences music, ambience, and effects. Exhibit information is provided as text.

## Performance and limitations

The target is 72 FPS on Quest 3S. Immersive sessions request 72 Hz where available, use a 0.9 framebuffer scale, and default to 0.5 foveation. The scenery uses batched geometry, painted contact shadows, and instanced petals capped at 184. The fitting mirror renders at 448 × 656 when its display changes. See [Meta's WebXR performance guidance](https://developers.meta.com/vr/documentation/web/webxr-perf/).

Headset session entry, controller bindings, hand tracking, comfort, and sustained FPS require a physical Quest 3S test. The display date uses the visitor's local browser date. A visit is self-paced.

Luffy uses the geometry and texture maps from `Big_Luffy.rar`. Tanjiro comes from `Scene_1(1).blend`. The display uses the supplied pose and character geometry with web-compatible materials. The kimono comes from `FreeKimono7.zip` and retains its crane-and-turtle fabric texture.

Anime card references are the official character profiles for [Luffy](https://one-piece.com/character/luffy/index.html), [Tanjiro](https://demonslayer-anime.com/risshihen/character/?chara=tanjiro), and [Mikasa](https://www.shingeki.tv/season1/character/). Cultural references include the Japan National Tourism Organization’s [sakura guide](https://www.japan.travel/en/ca/sakura-cherry-blossom/) and the Japanese government’s [guide to kimono motifs](https://www.gov-online.go.jp/eng/publicity/book/hlj/html/202312/202312_03_en.html).
