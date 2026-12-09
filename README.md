<img src="docs/images/icon.png" width="128" align="right" alt="VibeBasic icon">

# VibeBasic

A Visual Basic 6 clone for macOS, Windows and Linux, with the authentic Windows 98 look and a built-in AI assistant that connects to OpenAI-compatible servers, including your own local model.

![VibeBasic: the Drawing App preset in the form designer, with its code window, toolbox, Project Explorer and Properties window](docs/images/ide.jpg)

Design forms, write VB6 code and run it, in the Windows 98 look you remember.

Like the project? All support helps. Thank you in advance!

<a href="https://ko-fi.com/stigern"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support me on Ko-fi" height="48"></a>

## What it does

- **Projects:** start from Standard EXE, MDI Application, Sub Main, Data Project, VB Enterprise Edition Controls or the AI Wizard, or from a ready-made Text Editor, Drawing App or Serial Terminal.
- **Form designer:** drag controls onto a form, set their properties and double-click to write event code.
- **Menus:** the VB6 Menu Editor (Ctrl+E) with access keys, submenus, shortcuts, menu arrays and popup menus.
- **MDI:** an MDI form with child windows, `Arrange`, a Window list and merged menus.
- **The VB6 language:** subs, functions, classes with events, control arrays, `On Error`, file I/O, `SaveSetting`, ADO, `Dictionary`, `FileSystemObject` and VB6's own number and date rules.
- **Graphics and printing:** `Line`, `Circle`, `PSet`, `PaintPicture` and `AutoRedraw`, and the `Printer` object with a print preview.
- **Forms at run time:** drag and drop (also files from Finder or Explorer), `Validate`, `Clipboard`, `Screen`, `Forms` and the hourglass.
- **Code window:** VB6 or Visual Studio colours, folding, and IntelliSense with a short explanation for each item.
- **Run and debug:** F5 runs the program in real windows, with breakpoints, stepping, the Immediate, Locals, Watch and Call Stack windows, and Edit and Continue.
- **Open VB6 projects:** reads `.vbp` projects with their `.frm`, `.frx`, `.bas` and `.cls` files.
- **Make app:** builds a standalone program: an `.app` on macOS, a single `.exe` on Windows, an executable on Linux.
- **Controls:** 61 control types. Turn on more under **Project > Components (Ctrl+T)**:
  - Common Controls: TreeView, ListView, Toolbar, StatusBar, ImageList, CoolBar, DTPicker, Calendar and more.
  - Media and data: MSFlexGrid, MSChart, RichTextBox, MaskedEdit and MediaPlayer.
  - Networking: WebBrowser, Inet and Winsock.
  - Serial ports: MSComm, for an Arduino or a 3D printer over USB.
  - Databases: Data, ADO Data, DataGrid, DataList and DataCombo, on SQLite files.
  - Sheridan 3D controls and Microsoft Agent, with characters of its own.
  - **GameView**, VibeBasic's own control for 2D games: sprites that move, collide and animate, solid platforms to stand and jump on, keyboard and mouse, and a camera. Sprites can be pixel art made from a short recipe such as `"sprite:alien:color=red,seed=3"` (29 presets: heroes, enemies, ships, coins, trees, tiles, explosions and more, a new variant for every seed, plus any animal or person built from parts such as `"sprite:animal:ears=pointy,snout=yes,tail=curly,color=pink"`), your own pixel grid, shapes, text or emoji, so no picture files are needed. The **sprite designer** (Tools > Sprite Designer, or Edit Sprite... on a look in the code) has variants to pick from and a pixel editor. The game's screen stretches to fill the control (Stretch, on by default), so a 640 x 480 game fills a wide window.
  - **Game3DView**, VibeBasic's own control for 3D games in the style of 1990s consoles: chunky pixels at 640 x 480 (stretched to fill the control), swimming textures, wobbling corners, dithering with 5-bit color and fog, and the PlayStation's four see-through blend modes (`o.Blend = "add"` for fire and light, `"subtract"` for shadows, `"half"`, `"quarter"`). Objects are shapes written as text (`"cube:2:red"`, `"sphere:1:yellow"`, `"capsule:0.3x1.6:tan"`, `"wedge:2x1x3:gray"`), pixel-art sprites that always face the camera (`"sprite:tree"`), with texture words such as `"grass"`, `"bricks"` or `"crate"`, so no model or picture files are needed. 25 ready-made models (`"model:soldier"`, `"model:house"`) and models of the program's own (`Game3D1.DefineModel "shop", "box 6 3 5 0 0 0 main", "pyramid 6.6 1.6 5.6 0 3 0 second"`) are one object each. Generators build a different model each time from a few settings: `"gen:tree:kind=pine"`, `"gen:house:floors=2,roof=gable"`, `"gen:creature:legs=4,horns=on"`, rocks, plants and vehicles, so a loop makes a varied forest, village or herd. The ground can be real terrain instead of a flat plane: `"terrain:150x150:kind=island"` (also hills, mountains, valley, dunes and canyon, with water and a seed), and `Game3D1.GroundAt(x, z)` says how high it is. Objects move, turn, collide, stand on the terrain or on Solid floors and walls, and can be built from parts (`o.Parent = car`). The camera follows the player with one line (`Game3D1.Follow player`), or looks through the player's eyes for a first-person game (`Game3D1.FirstPerson player`, with mouse look).
  - **SoundFX**, VibeBasic's own sound effects: `Sfx1.Play "coin"` plays a sound made on the spot from a short recipe such as `laser:slide=-24`, so no sound files are needed. 19 presets (coin, jump, laser, explosion, powerup and more), music from notes with real synthesized instruments and drums (`"notes:T120 Ipiano CEGE & Idrums L8 K+H H S+H H K+H H S+H H"`) or seven ready-made songs (`Sfx1.PlayNotes "song:rock", 40, True`), plain words such as `"gameover"` or `"score"` for presets, and a sound designer with sliders, a waveform and Export WAV.
- **AI assistant** (all of it in the **AI** menu): works with any OpenAI-compatible server: local ones such as Ollama, LM Studio or vLLM, or cloud services such as DeepSeek, OpenRouter or OpenAI:
  - **AI Wizard** builds a whole program from your description, and can keep improving it afterwards.
  - **Ask AI** (Ctrl+I) writes code or lays out controls, and suggests a fix when the program stops on an error.
  - **Test and Fix the Program** tries your program and fixes run-time errors.
  - **Improve the Program** makes a long run of small improvements toward a goal you give: it plans the steps with test cases, tries several attempts a round and keeps the best, checks every round against the tests of the earlier ones, and saves each kept round with a report.
  - **Sound effects:** tick it in the Wizard or Ask AI and the AI adds a SoundFX with sounds for your program. In the sound designer, **Describe with AI** turns "a heavy metal door slamming" into sounds to listen to.
  - **3D games:** describe one ("a first-person shooter in a town") and the AI Wizard builds it with a Game3DView. Tick **3D models** and the AI uses the ready-made models and designs its own for what they lack, such as a shop or a pistol. Before you see an answer, the AI checks the game code, runs the game, holds the keys and clicks the crosshair, and a model that sees pictures gets pictures of the running game.
  - **Pixel-art sprites:** tick it in the Wizard or Ask AI and the AI gives the player, the enemies and the items pixel-art looks. In the sprite designer, **Describe with AI** turns "a small purple bat with big eyes" into sprites to pick from.
  - **Project rules** (the AI tab of Project > Project Properties) are standing instructions for one project, such as "comments in Norwegian" or "never change Form2", sent with every request.
  - **Effort** sets how hard the AI works: from Quick to Maximum, where it plans, tests and reviews its own answer.
  - With a vision model the AI sees your form. Every change from Ask AI is shown as a preview first and can be undone in one step; the AI Wizard runs straight through and asks once at the end whether to keep what it made.

![The AI Wizard: a program description, look, improvements, Effort and the request the AI gets](docs/images/ai-wizard.jpg)

The **AI Wizard** turns a description into a new program; the request it will send updates as you choose.

![Ask AI in a code window: the request, what to work on, images, instructions, AI power and the context to send](docs/images/ask-ai.jpg)

**Ask AI** changes the code or form you are working on, and shows exactly what it will send. **Effort** sets how hard the AI works on it.

<img src="docs/images/gameview.png" width="684" alt="A small game made with GameView: a pixel-art spaceship dodging falling rocks above a strip of grass, with a score, in a game window in the Windows 98 look">

**GameView** runs 2D games in your program. This one is about 50 lines of VB code, with pixel-art sprites from recipes and no picture files.

<img src="docs/images/fps-game.gif" width="480" alt="A first-person shooter made with Game3DView and the AI Wizard: walking over green hills toward brick buildings and trees, firing yellow tracer bullets at the crosshair, with the number of enemies left at the top">

**Game3DView** runs 3D games. This first-person shooter, Operation Sandstorm, is one VB form: a hilly map, twelve buildings you can walk into, soldiers who patrol and shoot back, ammo and medkits, mouse look and WASD. No model or picture files.

<img src="docs/images/worlds.gif" width="480" alt="Four generated 3D worlds, one after another, seen from a camera circling above: an island with palms, oaks and houses in the sea, a valley with pine forest, houses and a river between grey mountains, a red canyon with cacti and a buggy, and green hills with lakes, birches and a village">

Worlds are generated too: terrain of six kinds and trees, houses, rocks, plants, creatures and vehicles that differ each time. These four come from one short program of about 70 lines.

<img src="docs/images/sound-designer.png" width="522" alt="The sound designer: a list of named sounds, a preset and wave, the recipe, sliders for pitch, length and more, a waveform, and Describe with AI">

The **sound designer** (Tools > Sound Designer) makes the project's own sounds and music: they show in the Project Explorer under Sounds and Music and play in code as `Sfx1.Play "@boom"`, and the AI is told about them and uses them. It also opens from the Sounds property of a SoundFX. Every sound is a one-line recipe that the AI can write too.

<img src="docs/images/sprite-designer.png" width="594" alt="The sprite designer: a large animated preview of a purple alien, the preset, colours, seed, size, detail and shade, a grid of variants, the look text, Copy look, Export PNG and Describe with AI">

The **sprite designer** makes a sprite's look. Every sprite is a one-line recipe too, such as `"sprite:alien:color=mediumpurple,seed=6"`, drawn as sharp pixel art. A small local model cannot draw a pixel grid, but it can name parts: a pig is `"sprite:animal:ears=pointy,snout=yes,tail=curly,color=pink"` and a wizard `"sprite:person:hat=pointy,beard=yes,clothes=robe,item=staff,color=purple"`. When it must draw, it writes only the left half (`mirror=x`) and the grid is shaded and cleaned up.

## Download

Get the files from the [latest release](https://github.com/Stigern/VibeBasic/releases/latest) (X.Y.Z is the version):

| System | File | |
|---|---|---|
| macOS 12 or later, Apple Silicon | `VibeBasic-X.Y.Z-macos-arm64.zip` | Unzip and move VibeBasic.app to Applications. |
| Windows 10 or 11 (x64) | `VibeBasic-X.Y.Z-windows-x64-setup.exe` | The installer: Start menu entry and uninstaller. |
| | `VibeBasic-X.Y.Z-windows-x64.zip` | Portable: `VibeBasic.exe` alone, nothing installed. |
| Linux x64 (Debian, Ubuntu…) | `VibeBasic-X.Y.Z-linux-x64.deb` | `sudo apt install ./VibeBasic-X.Y.Z-linux-x64.deb` installs it with its dependencies. |
| Linux x64 (other distributions) | `VibeBasic-X.Y.Z-linux-x64.AppImage` | `chmod +x` it and run it. |

The apps are not signed by Apple or Microsoft, so the first start needs one extra step:

- **macOS:** right-click VibeBasic.app and choose **Open**, then **Open** again (on macOS 15 or later: try to open it once, then click **Open Anyway** under System Settings > Privacy & Security).
- **Windows:** if SmartScreen says "Windows protected your PC", click **More info**, then **Run anyway**. VibeBasic uses the Microsoft Edge WebView2 runtime, which Windows 10 and 11 have; the installer fetches it when it is missing.
- **Linux:** VibeBasic needs WebKitGTK 4.1 (the .deb pulls it in). The AppImage brings its own, but the programs you make with it use the system's: `sudo apt install libwebkit2gtk-4.1-0` on Debian and Ubuntu, `sudo dnf install webkit2gtk4.1` on Fedora. Debian 12, Ubuntu 22.04 or newer.

## Build

Requires Node.js, Rust and the Tauri 2 prerequisites.

```bash
npm install
npm run tauri dev      # run the IDE
npm run build:app      # build VibeBasic.app (scripts/build-app.sh runs tauri build)
npm test               # run the tests
npm run ci             # run CI locally: type check, tests, frontend build, Rust tests
```

On Windows and Linux, build with `npx tauri build --bundles nsis` or `npx tauri build --bundles deb,appimage` (tauri.conf.json lists only the macOS bundle). The release files are built without GitHub Actions: Windows and Linux with `npm run release:local` (`scripts/release-local.mjs`), macOS on a Mac with `scripts/release-macos.sh`; CI (`ci.yml`) runs the type check and the tests on all three systems for every push, but `main` does not require it: run `npm run ci` (`scripts/ci.mjs`, the same steps) locally before pushing to `main`.

GitHub holds the source and the releases: `main` holds the current source, and version tags identify released source. Publish a release by pushing its version tag after the version files and changelog are committed to `main`, then build the downloads from that tag:

- **Windows and Linux**, on a Windows PC: `npm run release:local`. It checks out the tag in a temporary worktree, runs the tests and builds the Windows installer and portable zip on the PC, and at the same time the Linux .deb and AppImage over SSH on a Linux machine with Docker, in an Ubuntu 22.04 container so they run on older systems too. Name that machine in `.env.local`: `LINUX_BUILD_HOST=user@host`. When both have built, it creates the GitHub release with the tag's changelog section as its notes, if there is none yet, and uploads the files. `--only windows` or `--only linux` builds one, `--no-upload` keeps the files in `release-files/<version>`, and `--tag v1.2.3` builds another tag.
- **macOS**, on a Mac: `git checkout vX.Y.Z && npm ci && scripts/release-macos.sh` runs the tests, builds and signs the app (see Code signing below) and uploads its zip to the release.

Running a script again replaces that platform's files. Other local builds are for development and testing. As a backup, the Release workflow on GitHub (`.github/workflows/release.yml`, run by hand with an existing tag) builds Windows and Linux; choose `linux` to rebuild only the Linux downloads.

### Code signing (macOS)

The signing identity is not in the repository. To sign your builds, create a file `.env.local` next to `package.json` (it is git-ignored) with your own identity:

```bash
APPLE_SIGNING_IDENTITY="Apple Development: Your Name (TEAMID)"
```

`security find-identity -v -p codesigning` lists the identities on your Mac. `npm run build:app` loads `.env.local`, and the Tauri bundler reads `APPLE_SIGNING_IDENTITY` from the environment. Sign every build with the same identity, or macOS asks again for permissions such as Local Network access (Winsock). Without an identity the app is built unsigned.

## AI setup

The easiest way: **Help > Get Started with AI** walks you through it, and opens by itself the first time VibeBasic starts. It finds a local server on this computer, your network or Tailscale, tells you what to install if you have none (LM Studio or Ollama, and Qwen 4 when your computer has the memory for it), or sets up a cloud service.

To set it up by hand:

1. Open **AI > AI Settings** (the AI tab of Tools > Options).
2. Enter the server's base URL, such as `http://<host>:11434/v1` for Ollama or `http://<host>:8000/v1` for vLLM. Or press **Search LAN...** to find servers on this computer, your network or Tailscale.
3. Press **Test Connection**. It picks the model and finds out whether it can see pictures.

### Cloud AI services

Any service with an OpenAI-compatible API works too. Enter its base URL and your API key, then press Test Connection:

| Service | Base URL |
|---|---|
| DeepSeek | `https://api.deepseek.com/v1` |
| OpenRouter (Claude, Gemini, DeepSeek, Qwen and more) | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |

Cloud services charge per token. Effort Thorough and Maximum send several requests per answer, so they cost more. When a service has a lower output limit than VibeBasic asks for, VibeBasic uses the service's limit.

Good to know:

- **Search LAN** checks the usual ports (Ollama 11434, LM Studio 1234, vLLM 8000, llama.cpp 8080) only when you press Start, and sends your API key only if you tick that. For Tailscale, tick **Include Tailscale peers** and choose the devices.
- A **vision model** (such as Qwen3-VL) lets the AI see your forms.
- **Presets** keep several servers and models. When the server cannot be reached (your LAN server while you are away), VibeBasic tries the other presets with the same model, such as the same server over Tailscale.
- **Sampling** (temperature, top P, top K, min P) can be set per preset; Auto uses Qwen's recommended values for Qwen models and temperature 0.2 for others.
- **Thinking** and **Output budget** are set in Options and can be changed for each request in Ask AI. **Effort** (Quick, Normal, Thorough, Maximum) trades speed for better answers.
- **AI > AI Log** shows the model, token counts, timing and outcome of each request, never your prompts or answers.
- You can explore the AI Wizard before setting up a server. It asks for the setup when you press Create.

## Status

VibeBasic is a hobby project and a work in progress by [Stig Moen](https://stigern.net/). See [CHANGELOG.md](CHANGELOG.md) for what is new in each version.

Not supported yet: `Declare` (calling DLLs and system APIs), UserControls, Property Pages and other ActiveX designers, the OLE container, DDE, and some rarely used members of the bigger controls. VibeBasic runs VB6-style code in its own interpreter; it does not run VB6 `.exe` files or real ActiveX `.ocx` files.

The look is inspired by Visual Basic 6 and Windows 98. The UI uses [98.css](https://github.com/jdan/98.css). All icons and Agent characters are original artwork.

## Support the project

If you like VibeBasic and want to support its development, you can buy me a coffee on Ko-fi. All support helps. Thank you in advance!

<a href="https://ko-fi.com/stigern"><img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support me on Ko-fi" height="48"></a>

## License

VibeBasic is released under the [MIT License](LICENSE). The bundled 98.css and fonts in `src/ui98/vendor/` keep their own licenses, which are next to them in that folder.

## More nostalgia

Looking for more 90s nostalgia? Check out [Bevel95](https://github.com/madkmedia/Bevel95) by madkmedia.

[![Bevel95 by madkmedia](docs/images/bevel95.png)](https://github.com/madkmedia/Bevel95)
