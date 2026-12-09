# Changelog

All notable changes to VibeBasic. Format follows Keep a Changelog.

## [Unreleased]

## [0.25.1] - 2026-12-09

**Bug fixes from the issue tracker.**

### Fixed
- RichTextBox.Find returns the right position, and selects the right text, when the text holds a letter whose lowercase is longer (such as İ). Before, the match could land one character off.
- A VB6 form whose text or list points past the end of its .frx file now gets a line in the Import Report naming the control and property. Before, the value was quietly left empty. Valid empty values import as before.
- A VB6 Font block keeps Strikethrough when it is imported.
- DateAdd gives error 5 for any result outside the years 100 to 9999, with more tests (thanks to PandaHUN777, #120).
- The test database adapter no longer fails on a 64-bit row id with some Node 22 versions.

## [0.25.0] - 2026-12-08

**Games fill their window, and 3D looks more like a PlayStation 1.** GameView and Game3DView stretch the game to the whole control, 3D objects get the PlayStation's four see-through modes, and an AI answer that only thought is no longer lost.

### Added
- **Stretch** on GameView and Game3DView, True by default: the game's screen (640 x 480, say) is stretched to fill the control, so a wide window has no black bars. Stretch = False keeps the old fit with bars. The mouse coordinates follow the stretch.
- **Blend** on 3D objects: the PlayStation's four see-through modes, `"half"`, `"add"` (fire, light, magic), `"subtract"` (shadows) and `"quarter"`, or 1 to 4. `"normal"` (0) uses Alpha as before. The AI knows them.

### Changed
- **Closer to PlayStation 1 graphics.** With Dither on, textures hold 5 bits a channel, as on the PlayStation.
- The AI Wizard's No flickering choice keeps Wobble and Dither on: they are the look of the renderer. The AI turns them off only when the request asks for a steady, smooth picture.

### Fixed
- An AI answer that ended with thinking only (Effort Maximum, a large 3D game) is now finished from the end of that thinking. Before, the automatic wrap-up started over without it and could run out of thinking budget, and the whole request was lost.
- A see-through quad (Alpha or Blend) in a Game3DView no longer shows a line along its diagonal.
- The Properties window and IntelliSense describe Stretch on the game controls, not as the Image control's.

## [0.24.0] - 2026-12-08

**Synthesized instrument sounds, project sounds and music, an easy AI start, and an AI tuned in test rounds.** Music can use synthesized instrument sounds and drums, the project's own sounds and music live in the Project Explorer like sprites and the AI uses them, Get Started with AI sets up a model, and the AI Wizard, Ask AI and Improve were run round after round against a local Qwen model: one window from start to end, games played and checked before they are kept, and a flicker check for 3D games.

### Added
- **Get Started with AI** (Help menu, and by itself at the first start without an AI model). It asks whether you have a local AI server, none yet, or want a cloud service. With a local server it looks on this computer, then searches your network and Tailscale devices with one button, tests the connection and picks Qwen 4 when the server has it. For a server on your home network it can also find the same server over Tailscale and save both as presets, so the AI works away from home. Without local AI it points to LM Studio and Ollama with a model to start with, and it explains what to change when a server is not found. It ends with what each AI command does and **Try it now**, which opens the AI Wizard with a Pong game described.
- When an AI command finds no AI set up, it offers Get Started with AI (No opens AI Settings as before).
- **Synthesized instrument sounds and drums in music.** `I` picks an instrument sound for a voice of the notes: piano, epiano, organ, guitar, distortion (a rock power chord), bass, synthbass, strings, pad, brass, lead, bell and flute, all synthesized (no sound files). `Idrums` makes a drum voice with K kick, S snare, H hi-hat, X open hi-hat, C crash, Y ride, Q clap and U and J toms, and `+` plays hits together: `"Idrums L8 K+H H S+H H"`. Music with instruments gets a light room reverb, up to 8 voices play together, and notes ring out naturally.
- **Two new songs**, `song:rock` and `song:adventure`, and the five songs use the instrument sounds and drums.
- **Project sounds and music, like project sprites.** Tools > Sound Designer now makes the project's own sounds and music. They show in the Project Explorer under Sounds and Music (double-click to edit; right-click to Play, Use in Ask AI or Remove), and code plays them as `Sfx1.Play "@boom"` or `Sfx1.PlayNotes "@theme", 40, True`, from any form. Changing one in the designer changes it everywhere. Sounds and sprites share their names, so `@name` always means one thing. The designer of a SoundFX's Sounds can copy a sound to the project.

- **Sound Designer studio** (Tools > Sound Designer): sound effects and music side by side, music as notes or a ready-made song, Stop, and Describe with AI for a sound or a piece of music, with Effort and live numbers. Ask AI and the AI Wizard can design the sounds an answer adds with the designer's own prompts (one more small request, one undo step). The Sound and Sprite Designers put Describe with AI in a column of its own, so they stay compact.
- **Music in voices.** Notes take several voices separated by `&` (melody & bass & drums), mixed without clipping.
- **Check for flickering surfaces** (Ask AI, and No flickering in the AI Wizard for a 3D game): surfaces that lie on each other in a Game3DView, such as a road on the ground, and settings that make a 3D view shimmer go back to the AI before the answer is shown. Improve does not keep an attempt that adds such surfaces.
- **Game goals in Improve the Program**: game feel, sound and music, levels, enemies, power-ups, title screen and high score, a livelier look, smoother and faster. A plan for a game asks for steps in how it plays, looks and sounds, not for labels added only to be tested.
- **Test and Fix plays a game**, holding its keys as the AI Wizard's check does, and sends what goes wrong to the AI within the same fix rounds.
- **More in the AI waiting window**: true token counts and speed over the last seconds, the conversation's time, thinking budget, prompt and context used, which answer and attempt and why, and the server's queue and cache (vLLM and llama.cpp). A form answer's code shows with its lines and quotes instead of JSON escapes.
- Common words for textures (road, tarmac, asphalt, concrete, brick, rock, plank, steel) are taken as the texture, and `terrain` takes `kind=flat`.
- VB6's other key constants (`vbKeyNumpad0`-`9`, `vbKeyF13`-`F16`, `vbKeyAdd` and the rest of KeyCodeConstants), `Screen.TwipsPerPixelX`/`Y`, `Screen.FontCount`/`Fonts`, `App.HelpFile` and `App.TaskVisible`.
- The session log shows each AI sound, piece of music and sprite (voices, length, warnings) and what each request cost; Improve notes each round's time and tokens.

### Changed
- Looped music (PlayLoop, PlayNotes with loop) is exactly the music's length, with the ringing of its last notes carried over to its start, so a loop neither stops short nor clicks. Music without `I` sounds as before.
- The AI composes with the instruments and drums when it writes music.
- **The AI uses what you made.** Every AI request gets the project's sounds and music (music as a short summary, not its notes) with the rule to use them where they fit before making new ones, and a wrong `@name` is caught and fixed in the repair round. Sprites get the same rule. A SoundFX's Sounds now reach the AI one line each, so names and recipes no longer run together.

- **The AI Wizard runs in one window from start to end**: the plan, the build, the try and its fixes, Improve's rounds and Keep or Undo All. Every AI command opens its window at once instead of a small Connecting box first, and the end of the window leaves the room to the summary.
- **The AI's games are played and checked.** The AI Wizard's build now goes through the game check and the flicker check (before, no check ran on a wizard build), a 3D game stays on a Game3DView, a platform is never made both Solid and Fixed (the hero fell through the floor), a game that ends by itself in its first seconds is a problem, and a Collision test of one object for two things is caught. For a game the wizard leaves out Enter / Esc keys and Check the input.
- **Improve keeps only rounds that did their step.** A round that leaves the code as it was, or does something else than its step, is asked again once and its step comes back; a round is judged by the lines it changed. Improve's history shows each kept round's step and lines, and its time limit also ends the request in flight.
- **Faster answers.** Form, code and review requests ask for only the procedures that change instead of the whole code (a 1046-line game resent about 11,700 tokens for a few lines). Plans and reviews think at most high, music on Maximum thinks at medium, and the checks after an answer run fast with the window in the background (a game check from 117 s to 5 s).
- **Effort Maximum (Best of N)** asks a llama.cpp server how many answers it writes at once, and a server that writes one at a time is found and remembered instead of queueing the others.
- 3D games: less mouse-look lag (collisions only against nearby walls, frames sent right after the tick, mouse moves at once).

### Fixed
- Answers: a property set to the value it already has is left out, Return without GoSub is caught before running, a texture that does not exist is caught with the closest name, a second game view or SoundFX over the first is refused, `Stop "music"` is no problem, and an answer that keeps a "body omitted" marker never replaces real code.
- `Foo (a + b) / 2, c` parses as in VB6.
- Two bug hunts across the language, controls, IDE and desktop app: Hex and Oct of negative Longs, TimeSerial and DateAdd past their range, `\` and `Mod` on Variants, StrConv, Collection indexes, RichTextBox selection, MSFlexGrid Row and Col, Printer page breaks, a Stop and Start inside Tick, docked controls, the Font dialog, saving through a symlink, and more.
- A long end message scrolls in the AI waiting window; a connect failure with no route to the host tells macOS users to check Local Network permission.

## [0.23.0] - 2026-12-07

**Faster 3D games.** Game3DView draws a busy scene three to four times as fast, and game code in Tick runs about twice as fast.

### Changed
- **3D games draw much faster.** Game3DView skips objects outside the view, lights and projects each corner once, and fills only the span of each triangle: a 640 x 480 frame of a town of about 2,000 objects went from 36 to 47 ms to about 11 ms, with the same picture. Collisions between many objects are checked about twice as fast.
- **Game code runs faster.** Plain statements, sums and If and Do conditions in a game's Tick now run without the interpreter's slower general path: the Tick of a first-person shooter went from about 35 ms to 18 ms. Errors and error handling work as before.

## [0.22.0] - 2026-12-07

**Varied 3D worlds, and an AI that sees the game.** Game3DView draws at 640 x 480 and gets PlayStation 1 style terrain, generated trees, rocks, houses, creatures and vehicles, and four new low-poly shapes. A model that sees pictures now gets pictures of the running game, Improve the Program runs in one window, and the AI gets project rules, sampling settings per preset, a fallback server and time limits that follow the output budget.

### Added
- **The AI finds its server elsewhere.** When the AI server cannot be reached (a LAN address away from home, a server that is off), VibeBasic tries the other AI presets that serve the same model, such as the same server over Tailscale, and uses the first that answers for the rest of the session, with a short note saying so. Server errors, time-outs during an answer and Test Connection are not redirected.
- **Project rules for the AI.** Project Properties has a new AI tab for rules the AI follows in every request about the project, such as "comments in Norwegian", "always WASD" or "never change Form2": Ask AI, Improve the Program, Test and Fix, the wizard's rounds and the designers all get them, so they need not be written into each request. They are saved with the project.
- **Sampling in AI Settings.** Temperature, Top P, Top K and Min P can be set per preset (Tools > Options > AI). Empty is Auto: Qwen models now get Qwen's recommended values (temperature 0.6, top P 0.95, top K 20 when thinking; 0.7 / 0.8 / 20 without), which keeps a thinking model from repeating itself; other models keep temperature 0.2 as before.
- **3D terrain.** `"terrain:120x120:kind=hills,height=12"` adds a real heightmap ground in PlayStation 1 style instead of a flat plane: hills, mountains (rock and snow), island (sea around), valley (a river), dunes and canyon (terraced red cliffs), coloured by height and steepness, with `water=` for a water level and `seed=` for the same land again. Objects rise onto it and stand on it (OnGround, gravity on slopes), and `Game3D1.GroundAt(x, z)` gives the height of the ground. The AI is told about it.
- **Generated 3D models.** `gen:tree`, `gen:rock`, `gen:plant`, `gen:house`, `gen:creature` and `gen:vehicle` build a varied low-poly model from a few settings, such as `"gen:tree:kind=pine"` or `"gen:house:floors=2,roof=gable"`, and each object comes out different unless `seed=` is given: a loop of AddObject makes a forest, a village or a herd. The AI is told about them and uses them for nature, buildings, creatures and vehicles.
- **`vary=` on any 3D model.** `"model:soldier:vary=0.3"` varies its size, height and colours a little, so twenty soldiers are not identical.
- **Four new low-poly 3D shapes.** `wedge` (ramps, roofs), `dome` (a half sphere), `capsule` (round ends: limbs, pipes) and `bevel` (a box with cut edges), as object looks and as parts of DefineModel. They keep the PlayStation 1 look.
- **The AI sees the game.** A model that sees pictures now gets pictures of the running game with VibeBasic's game reports, for GameView and Game3DView alike: Ask AI's mouse probe sends one after the game has started and one after the last click, and when the key check finds a problem its complaint carries the game before and after the keys. Improve the Program shows the running game to its reviews and lets its judge see each attempt's game. The pictures are taken from the game's own canvas in the hidden run (no screen capture), at most 800 px, and are left out for a model that cannot see pictures or with Send form picture set to Off.

### Changed
- **Long AI answers may take longer.** The limit for one whole answer grows with the output budget (the budget at 15 tokens a second, plus the wait in a busy server's queue): 20 minutes for small budgets as before, about 85 minutes at the default 65536 tokens, at most 4 hours. A server that stops sending is still caught after 90 seconds.
- **3D games draw at 640 x 480.** A new Game3DView renders at 640 x 480 instead of 320 x 240 (still with chunky pixels); saved games keep their size.
- **Improve the Program runs in one window.** The whole run now stays in the AI's own window from start to end: the goal, the run's log and the time so far sit at its top, and planning, each attempt, trying it on a copy, comparing attempts, test and fix and the game check all show below them, instead of a new dialog for each step. The summary at the end comes in the same window.

## [0.21.0] - 2026-12-07

**The AI Wizard works longer and runs straight through.** It can keep improving the new program for many rounds, from a plan as long as a 30-step roadmap, and asks only once at the end. 3D games get models the AI designs itself, AI checks of their own and a timeout fix for Effort Maximum on local servers; 2D games get solid platforms. All AI commands now sit in their own AI menu.

### Added
- **The AI Wizard keeps improving.** A new Keep improving choice (2 to 20 rounds, or until the plan is done, with a time limit) runs Improve the Program on the new program once it is made and tried, with the wizard's own request as the goal. The plan's test cases that passed go into the run's test suite, so no round may break them, and at Effort Maximum each round makes three attempts and keeps the best one that runs and passes.
- **How much the AI plans first.** Improve the Program and the wizard's Keep improving get a plan size: Short (a few steps at a time, as before), Large (up to 15 steps) or Roadmap (up to 30 steps, ordered from what is missing to features to polish), each looked at again with a picture of the form every few kept rounds. "Keep going until the plan is done" carries out the whole plan and then stops, instead of a fixed number of rounds.
- **Solid sprites for platform games.** In a GameView, `s.Solid = True` makes floors, platforms and walls that other sprites stop against or land on, `s.OnGround` says when a sprite stands on one (jump only then), and a sprite walking into a low step goes up onto it. The AI's GameView notes now show the platformer pattern.
- **The AI checks 3D games too.** Ask AI, the AI Wizard and Improve the Program now check Game3DView code the way they checked GameView code: a shape or model that does not exist (with the closest model, "model:soldiers" → "model:soldier"), an Object3D property that does not exist, and an object used but never Set. Before an answer is shown, the game is run and the keys are held (a key counts when an object or the camera moves or turns), and a request about the mouse gets a probe that clicks the crosshair and names the object ObjectAt finds there.
- **3D models of your own.** `Game3D1.DefineModel "shop", "main=#c08040", "box 6 3 5 0 0 0 main", "pyramid 6.6 1.6 5.6 0 3 0 second"` designs a model from up to 60 parts (box, sphere, cylinder, cone, pyramid; a size, where it stands, a colour, a turn, glow or a texture), and `"model:shop:color=blue,size=2"` adds it like a ready-made model: one object that moves, collides and is picked as a whole. A program's own model goes before a ready-made one of the same name. The AI checks the parts before an answer is shown, says which part is wrong, and knows the program's own model names.
- **A "3D models" choice** in the AI Wizard (ticked by itself for a 3D game, instead of Pixel-art sprites) and in Ask AI: the AI uses the ready-made models and designs its own for whatever they lack, such as a shop, a market stall or a pistol. The first-person example the AI copies now has a shop of its own.
- **The AI Wizard runs straight through.** It no longer stops on the way: the program it builds is applied without the AI Suggestion preview, the try and the Keep improving rounds say nothing until they are done, and one window at the end tells all of it (the build, the test cases, every round) and asks once: Keep, or Undo All to take back everything the wizard did.
- **Game examples in the AI Wizard:** Platform game, 3D coin hunt and First-person shooter.
- **An AI menu.** Every AI command now has its own menu between Run and Tools: Ask AI, Ask AI About This Error, Ask AI About This Run, Test and Fix the Program, Improve the Program, New Project with AI Wizard, Switch AI Model, AI Log and the new AI Settings (Options at its AI tab). File gets New Project with AI Wizard too.

### Fixed
- **Effort Maximum on a local server no longer times out.** Its three answers go out at once, and a server that runs one request at a time keeps the others silent in its queue; they were given up after 90 seconds ("error (timeout)") and asked again. A request now waits up to 12 minutes for its first bytes, and only a silence after that is held to 90 seconds.

### Changed
- The Game3DView example the AI copies stands the player on a Solid ground and jumps only when OnGround, instead of moving the player back up by hand.
- A misspelt Sprite or Object3D property is no longer matched to a one-letter one: "Yew" suggests Yaw, not Y.
- **Tools is back to the designers and Options** (Menu Editor, Sprite Designer, Options), as in VB6, and the Run menu no longer holds an AI command. Some AI commands have clearer names: Run, Test and Fix with AI is now Test and Fix the Program, Improve with AI is Improve the Program, Switch AI is Switch AI Model, and Ask AI About What Just Happened is Ask AI About This Run. Their windows have the same names.

## [0.20.0] - 2026-12-06

**First-person 3D games.** Game3DView gets 25 ready-made models, Solid objects, a first-person camera and mouse look, and the AI Wizard and Ask AI now make 3D games, first-person shooters included.

### Added
- **Ready-made 3D models** for Game3DView: `Game3D1.AddObject("e1", "model:soldier", 5, 0, 10)` adds a soldier built from parts, as one object. There are 25: soldier, person, tree, pine, bush, rock, house, barracks, tent, tower, bunker, wall, fence, barrel, crate, sandbags, lamp, flag, car, truck, tank, plane, gun, medkit and ammo. `"model:tank:color=olive,size=2"` sets the colour, a second colour (color2=) and the size, and Color recolours a model later.
- **Solid objects**: `o.Solid = True` makes walls, houses and crates block other objects, which stop against them or stand on them (OnGround), and the Collision event still fires.
- **First-person camera**: `Game3D1.FirstPerson player` puts the camera at the player's eyes, turning with its Yaw and Pitch. The player is not drawn, and ObjectAt skips it, so a shot at the crosshair finds what is in front.
- **Mouse look**: with MouseLook = True a click holds the mouse pointer in the game (Esc lets it go), and MouseDX / MouseDY say how far the mouse moved since the last tick, for turning and looking up and down.
- The Game3DView notes for the AI now teach first-person shooters, with a whole example (mouse look, WASD, enemies that walk to the player, shooting at the crosshair), and tell the model to use the ready-made models rather than building them from boxes.
- **The AI remembers a server's output limit.** When a server turns down the output budget (DeepSeek's HTTP 400 for too many max_tokens), the limit it names is kept between sessions, so the next request no longer fails first.

### Fixed
- **The AI Wizard and Ask AI can make a 3D game.** A request for a 3D game (a Game3DView by name, a first-person game or shooter, or "3D" with a game word, also in Norwegian) was planned as a 2D GameView, and the model never got the Game3DView notes, since they went only with a form that already had one. The wizard now plans a Game3DView named Game3D1 for it, and the Game3DView notes go with the request before the form has one. Pixel-art sprites asked for in a 3D game bring the sprite notes alone, no longer the 2D GameView notes, and the sprite instruction no longer points the model to them.

## [0.19.0] - 2026-12-06

**Game3DView**, a 3D game control in the style of 1990s console games, drawn by VibeBasic's own low-resolution renderer. Plus **AI presets** to switch between servers and models, and an Ask AI that plays a GameView game before it shows its answer.

### Added
- **Game3DView**, a 3D game control in the style of 1990s console games (component VBGAME3D.OCX, with no VB6 counterpart). It works like GameView, in three dimensions. `Set p = Game3D1.AddObject("player", "cube:1:red", 0, 0.5, 0)` adds an object. Shapes are written as text: boxes, spheres, cylinders, cones, pyramids and planes (`"box:4x1x2:gray"`, `"sphere:1:yellow"`, `"plane:60x60:green"`), and pixel-art sprites or pictures that always face the camera (`"sprite:tree"`, `"@name"`, `"tree.png"`). `o.Texture = "grass"` puts a texture on an object without a picture file. There are 12 texture words (checker, bricks, grass, stone, wood, water, sand, dirt, metal, tiles, lava, crate), and a colour tints them (`"bricks:gray"`). A sprite or picture file works as a texture too, and TextureSize repeats it.
  - **Movement and collisions as in GameView**: X, Y, Z, VX, VY, VZ, AX, AY, AZ, Yaw, Pitch, Roll, Spin, Speed along the heading, Move, Strafe, Turn, PointTo, MoveTo with Arrived, Touching, Overlaps and a Collision event. Objects can be built from parts: `o.Parent = car` makes a part move and turn with the car.
  - **Camera and light**: `Game3D1.Follow player` keeps the camera gliding behind the player. CameraX/Y/Z, CameraYaw, CameraPitch and LookAt place it by hand. SetLight, Ambient, FieldOfView, ViewDistance and FogStart set the light and the view, and BackColor is the sky and the fog colour. ObjectAt finds the object under the mouse. DrawText and the other screen drawing work as in GameView.
  - **The look**: the scene is drawn by VibeBasic's own renderer at 320 x 240 (ScreenWidth, ScreenHeight) and scaled up with sharp pixels. Textures are mapped without perspective correction, corners snap to whole pixels (Wobble), colours are dithered to 15 bits (Dither), lighting is per vertex, and distance fog fades into the sky.
  - Ask AI gets Game3DView notes and a whole example when a form has one.
  - A dev page, `dev/game3d.html`, has a small kart game.
- **AI presets**, to switch between AI servers and models. In Tools > Options > AI, **Save As Preset...** keeps the server, model, API key, thinking level, output budget and the other settings on the tab under a name, such as "Home PC" or "LAN server". The **Preset** box picks one and fills the fields; OK makes it the AI in use, and **Delete Preset** removes one. **Tools > Switch AI...** lists the presets with the one in use marked; Use or a double click switches at once. Presets are stored with the AI settings, so in the desktop app their API keys stay in the same file only you can read. What VibeBasic finds about a model (context size, server kind, whether it can see pictures) is kept with its preset too.
- **Ask AI plays the game before it shows the answer.** For a form with a GameView (any Effort but Quick), the answer is run in a hidden copy of the game. If the request is about keys, VibeBasic also holds them: the arrow keys, or W A S D, and only the directions the request names. The AI is asked again, within the Effort's repair rounds, when the game stops with a run-time error, shows no sprites, or a held key moves no sprite that way. It is told what happened, such as "Held Right for 0.6 s: no sprite moved right", and how to read the keys. A game that passes shows what it did in the preview. A run-time error the game already had before the answer is not counted, unless the request is about an error. These were the most common failures of small local models in the live game tests.

## [0.18.0] - 2026-12-06

**Improve with AI**, long runs that improve a program round after round toward a goal: a plan with test cases, several attempts a round with the best kept, every kept round checked against the tests of the earlier ones, and each round saved with a report. Plus **SoundFX** sound effects and music without sound files, **pixel-art sprites** made from recipes with a Sprite Designer, an Ask AI that remembers what it tried, a **Debug mode** that runs the program, plays your steps and checks the fix, and a Windows installer with the VibeBasic robot.

### Added
- **Improve with AI** (Tools menu): a run of small improvements to the open program, round after round, toward a goal in your own words, such as "more fun to play" or "a nicer look" (five goals to start from). You choose the rounds (up to 100), a time limit, the form, the Effort and how many attempts a round makes. Nothing needs a click until the run ends, and Cancel in any of its dialogs stops it.
  - **A plan with test cases.** The AI first plans the steps toward the goal, each with a test case where the result can be seen: clicks and typing, then what a Label, TextBox or MsgBox shows. Each round builds the next step. Every 4 kept rounds, and when the plan runs out, a review round looks at the program as it is now (its picture too) and plans again.
  - **Test cases that stay.** After each round the program is tried out of sight with the test cases of every kept round, as Run, Test and Fix does. The AI may make up to two fixes for run-time errors and failed tests. A round whose problems stay is undone, and the next round is told why, so a later round cannot quietly break an earlier one.
  - **Forks.** With 2 or 3 attempts a round, each attempt is tried on a copy of the project with the test cases, and the best one that passes is kept. When several pass, an AI judge picks one, looking at the pictures of their forms.
  - **Games.** For a form with a GameView, the game is also played with the mouse after each round. A round after which the game stops with an error, or shows no sprites any more, is undone.
  - **Rounds you can go back to.** Each kept round is its own step in Edit > Undo. For a saved project, the project is also saved after each kept round (`round-03.vbb`) in `Improve\<name> <time>` next to it, with a `report.html` (each round, its plan step and the form's picture) and a `log.txt`. Open any round and start a new run from it to try another way.
  - The newest 8 rounds go to the AI in full, and older ones in a few words, so a long run stays within the model's context.
- **The Windows installer shows VibeBasic**: the robot from the AI window and the VibeBasic wordmark and blocks, in the sidebar of the Welcome and Finish pages and the header of the other pages. `node scripts/installer-art.mjs` makes the pictures again.
- **Ask AI Again** on the message that says a fix did not change what the mouse does in a game. It opens Ask AI with the same request, so the try that did not work is listed under Asked before and the AI is told about it.
- **SoundFX**, sound effects without sound files (component VBSOUND.OCX, with no VB6 counterpart). Each sound is made on the spot from a one-line recipe: a preset and optional tweaks, such as `coin`, `laser:slide=-24` or `explosion:pitch=0.5,length=1.2`. There are 19 presets (coin, pickup, jump, laser, shoot, explosion, hit, hurt, powerup, powerdown, blip, click, select, step, bounce, alarm, win, lose, tone) and settings for wave, pitch, length, envelope, slide, vibrato, arpeggio, filters, bit crush and repeat. The same recipe always sounds the same. The control is invisible at run time. Its Sounds property names the sounds (`coin|coin`), and `Sfx1.Play "coin"` plays one, with an optional volume and pan. A recipe can also be played straight away (`Sfx1.Play "jump:pitch=1.2"`). It also has PlayLoop, Stop, IsPlaying, Define, which adds a sound at run time, SaveWav, Volume, Mute, MaxVoices (the oldest sound stops when too many play at once) and a Done event when a sound ends. A wrong recipe gives an error that names the fix (`Unknown sound preset "lazer". Did you mean "laser"?`).
- **The sound designer**, opened with "(Custom)..." on the Sounds property. It has a list of named sounds, a preset and wave picker, the recipe and sliders for pitch, length, slide, attack, release, vibrato, lowpass, crush and volume, kept in step both ways. It also has a waveform, Play, Randomize, Mutate and Export WAV. **Describe with AI** turns a description ("a heavy metal door slamming") into three recipes to listen to and add with Use. OK applies every change as one undo step.
- **Sound effects in the AI Wizard and Ask AI**: a Sound effects option in the wizard, ticked by itself for a game description (also in Norwegian) until you tick or untick it, and "Add sound effects (SoundFX)" in Ask AI. The AI gets the SoundFX notes only when a form has a SoundFX or sound is asked for, so other requests stay as small as before. Recipes and sound names in the AI's answer are checked, and a wrong one goes back to the AI to fix, like other problems. Programs tried by Run, Test and Fix and the wizard run without sound.
- A wizard example, **Space shooter with sound**, in pixel art: it ticks both Sound effects and Pixel-art sprites.
- **Music on the SoundFX**: `Sfx1.PlayNotes "T140 O4 L8 CDEC EFG4", 40, True` plays notes in the style of QBasic's PLAY, with a volume and an optional loop, as the sound "music". Only one song plays at a time, and `Stop "music"` stops it. The notes are A to G with # or - and a length, with dots. R is a rest, T the tempo, O the octave (< and > go down and up), L the note length, V the volume, W the wave and MS, MN and ML staccato, normal and legato. A sound written as `notes:...` works wherever a recipe does: in Sounds (`theme|notes:T120 L8 CEGE`), Play, PlayLoop, Define and SaveWav, and the sound designer shows and plays it. A wrong letter is an error that says what is allowed, and a number out of range is clamped with a warning. A song is at most 60 seconds. The AI is taught the notes, and wrong notes in its answer go back to it to fix. The `win` and `lose` presets are now real tunes in this language: a rising fanfare and a falling "wah-wah". Their recipe settings still apply: `win:pitch=1.5` plays the tune higher and `lose:length=3` slower.
- **Ready-made songs** for a SoundFX, so a model that cannot write a melody need not: `Sfx1.PlayNotes "song:arcade", 40, True` plays cheerful game music on a loop. The songs are arcade, calm, chase, spooky and victory, and the loops end on a full bar, so they repeat without a stumble. A song works wherever a sound does (`theme|song:calm` in Sounds, `Play "song:victory"`), and PlayNotes also takes a bare song name (`PlayNotes "arcade"`).
- **Pixel-art sprites without picture files**: a GameView look such as `"sprite:alien:color=green,seed=3"` is drawn as pixel art, made on the spot from a recipe: `Game1.AddSprite("enemy", "sprite:alien:color=red", x, y)`. There are 27 presets: hero, knight, robot, ghost, slime, alien, bat and fish; ship, ufo, car and rocket; coin, gem, heart, key, star and potion; tree, rock, cloud, brick, grass and crate; bullet, spark and explosion. Settings change the colour and accent colour, the size of a pixel, the outline, the shading, how full the random parts are, the flip and the animation speed. Each seed gives another variant, and the same recipe always draws the same sprite. Sprites animate by themselves (a coin spins, a bat flaps), the characters also have `s.Animate "walk"`, and a spark or explosion plays once and then removes itself. Brick and grass tile seamlessly. A look of your own is a grid of letters, `"pixels:.rr.|rrrr|.rr.:r=red,size=4"`, up to 64 x 64 pixels and 16 frames (split by `||`), with built-in letters for 12 colours. Sprites are drawn sharp, never blurred, and many sprites with the same recipe share one picture. A wrong recipe gives an error that names the fix (`Unknown sprite preset "allien". Did you mean "alien"?`). `Game1.SaveSprite look, file` writes the sprite sheet as a PNG file and `Game1.LoadSprite(look)` gives it as a Picture.
- **The sprite designer**, in Tools > Sprite Designer... and as Edit Sprite... on the code window's right-click menu, where it edits the look at the cursor or inserts a new one (one undo step). It has a large animated preview, the preset with its colours, seed, size, detail, shade, flip and speed, 16 variants by seed to pick from, and a pixel editor with a palette, pencil, fill, mirror and frames. **Convert to pixels** turns a preset into a grid to draw on. The look text is kept in step both ways, and it has Copy look and Export PNG. **Describe with AI** turns a description ("a small purple bat with big eyes") into three sprites to pick from.
- **Pixel-art sprites in the AI Wizard and Ask AI**: a Pixel-art sprites option in the wizard, ticked by itself for a game description like Sound effects, and "Pixel-art sprites (GameView)" in Ask AI. The GameView notes teach the AI the presets, settings and animations, and their example game now uses `sprite:` looks. Projects without a GameView get the same prompt as before. A wrong sprite look in the AI's answer goes back to it to fix.
- **Plain words for sound presets**: the words a model writes without reading the list now work. `Play "gameover"` is lose, "score" and "points" are coin, "fire" is shoot, "explode" is explosion, "damage" is hurt, "levelup" is powerup, "warning" is alarm, 95 words in all. Case, spaces, _ and a plural s do not matter (`"Game Over"`, `"coins"`). A name in the SoundFX's Sounds always comes first. A misspelt word is matched against these words too, so "expode" suggests explosion.
- **Sprites built from parts**, so a small AI model can make an animal or a person without drawing pixels. `"sprite:animal:ears=pointy,snout=yes,tail=curly,color=pink"` is a pig, seen from the side; the parts are body, head, ears, tail, legs, wings, horns, spikes, snout and markings. `"sprite:person:hat=pointy,beard=yes,clothes=robe,item=staff,color=purple"` is a wizard, seen from the front, with hat, hair, beard, clothes and item. Both walk. The accent colour (belly, snout) is the main colour, lighter, unless color2 is given. Words are read the way a model writes them (`wing=true`, `legs=four`, `robe=yes`, `hat=wizard`), and a wrong word names the right ones. The sprite designer has a list for each part.
- **Mirrored pixel grids**: with `mirror=x` the rows are the left half of the sprite and the right half is added, so a grid has half as many characters to count and is always symmetric (`mirror=y` mirrors the top half down). `shade=0.5` shades a grid like the presets, and `clean=true` fills one-pixel holes and drops lone pixels. Both are in the sprite designer's pixel editor too.
- Describe with AI and the AI's game notes teach the parts and the mirrored grid, with an example. A grid from Describe with AI is shaded and cleaned. Live with a local qwen model, a pig, a dragon and a wizard now come out as parts, and a chest, a snowman and a trophy as mirrored grids.
- **Ask AI remembers what it tried**. Each applied Ask AI answer leaves a short note in the project: the request, the form or module, and the procedures it changed (the last 20; undo keeps them, and a made app has none). When you ask about the same thing again, or say it "still" doesn't work ("fortsatt", "fungerer ikke" and "ikke lenger" count too), the Ask AI dialog shows the earlier requests under **Asked before** as you type. The AI is then told what was tried, that it did not work, and to find the wrong assumption instead of repeating the fix. **Rewrite this cleanly instead of patching it** asks for one simple version of the procedures those answers changed, without their leftover fixes. The AI is also told that comments in the code may be wrong, especially notes from earlier fixes, and to check them against the code.
- **More power for a problem asked about a third time**. When Asked before lists two or more earlier requests, the Ask AI dialog raises the Effort to Thorough for that request and says so. A new **Model for hard problems** in Tools > Options > AI (a stronger model on the same server, picked from the Test Connection list) is then used too, with a checkbox in AI power to turn it off. What you pick yourself wins, and the next dialog starts from your own Effort again. The AI log now shows each request's Effort.
- **Ask AI tries the game before it answers**. When you ask about a form with a GameView and the request is about the mouse (click, select, drag, right-click, also in Norwegian) or was asked before, VibeBasic first runs a copy of the game in a hidden box for a moment, inside the AI's waiting dialog: its label names each mouse action, and the report appears in its text box before the answer. It reads the camera and the sprites in view, then clicks the sprite nearest the middle, drags around a few sprites and right-clicks when the request is about that, the same way a real mouse does. The AI is told what the mouse events got, which of the form's variables changed (not those that change every Tick), any Debug.Print lines and any run-time error, so it can work from what the game does instead of what the code seems to say. After an answer is applied the game is run again with the same actions, ("Checking the fix..."), and if they still do the same, a message says so straight away, and the next request about it tells the AI. Effort Quick skips this.
- **Debug mode in Ask AI**. A new **Mode** choice in the Ask AI dialog: *Change or add something* or *Find and fix a bug*. It is picked by itself while the request reads like a bug report ("wrong", "crash", "doesn't work", "fungerer ikke", "feil" and more) until you pick one yourself, and a mode picked by itself is for that request only. In Debug mode the AI is told to work out and check the cause before it changes any code, to write the cause in up to three short lines (shown in the preview), to fix the cause rather than add a second code path, and that comments in the code may be wrong. The earlier answers about the form or module go along as in Asked before, even when the request is worded differently. An optional **Steps to reproduce** box goes with the request. For a form with a GameView, **Run the program first to see what happens** runs the game probe whatever words the request uses, at any Effort; untick it to skip the run.
- **The AI can look before it fixes** (Debug mode, code windows). With **Let the AI look first** (None, or up to 1, 2, 4 or 6 times; it follows the Effort until you pick it: 1 at Quick, 2 at Normal, 4 at Thorough, 6 at Maximum), the AI may answer a bug report with a PROBE block instead of a fix. VibeBasic then runs a copy of the program in the background, in the AI's waiting dialog, and sends back what happened, in order. A PROBE block can trace a procedure (when it starts, with its simple arguments, and at its End Sub), add Debug.Print lines at the start or end of a procedure or before a line with some code, click or double-click a control, type in a text box, press keys and use the mouse in a GameView, wait, and read any expression inside the module, private variables included. The Debug.Print lines go into the copy only; your code is never changed. A run-time error is named at the line in your code, and one caused by a probe line is said to be the probe's. After the last probe the AI is told to answer with the fix. The copy runs as Run, Test and Fix does: no files, network, serial ports or printers, and at most 15 seconds a probe.
- **Debug mode runs any form, plays your steps and checks the fix**. *Run the program first to see what happens* now works for every form and is on by default in Debug mode. VibeBasic runs a copy of the program in the background and uses it: the steps in **Steps to reproduce** when it can play them, else a click on each control the request names (else on every button but Close or Exit). Steps are written one a line or split by `;`: `click Add x2` (by name or caption), `dblclick lstNames`, `type txtName "Ola"`, `set chkAll 1`, `menu File > Open`, `key Right x3`, `hold Left 1s`, `mouse click 300,200` and `wait 2s`. Keys reach an ordinary form as real key presses, so KeyDown, KeyPress and KeyUp run. Steps written in your own words go to the AI as they are. The AI is told, for each action, which of the form's variables and which control values changed, what MsgBox said, the Debug.Print lines and any run-time error. Before the answer is shown, VibeBasic plays the same steps on a copy with the AI's change in it: if they do exactly the same as before, the AI is told its change does not fix it and asked again (as many times as the Effort allows), and the preview shows what the change does now, or that the problem is probably still there.
- **Watch values over time in Debug mode**. A value that goes wrong slowly, such as a speed that grows every Tick or a counter that never resets, is missed by a look after each action. A new **Watch over time** box in the Ask AI dialog's Debug section takes up to 8 expressions, one a line (`gSpeed`, `Player.X`, `UBound(gUnits)`). While the copy of the program runs, each is read every 0.1 seconds, private variables too, and the AI gets one short line for each: `gTotal: 0 (0.0-0.7 s) | click Add | 20 (0.8-2.1 s)`, with equal values merged and the input played between bars. The copy runs on for a second after the last action so a slow change shows. With the box empty, the form's variables that the request names are watched (`gSpeed` for "the speed grows"). The AI can add `watch` lines to a PROBE block too. An expression that cannot be read is said once. When VibeBasic runs the AI's fix, the watched values count: a value that still keeps changing, or ends where it did before, is part of "the same as before".
- **The Debug log** in Ask AI's preview (Debug mode). A **Debug log...** button opens what happened before the answer, in order: your request with its steps and Watch list, the run before the request, each probe the AI asked for and what it showed, problems VibeBasic's checks found, the cause each answer gave, and what the program did with each change. **Copy** puts it on the clipboard, for a bug report or another tool. The cause of an applied answer is also kept in the project, in one line, so the next request about the same thing tells the AI the cause found before and asks it to check that cause first.
- **A log of each session**, for troubleshooting (Tools > Options > General, Keep a log of each session; on by default). It records runs, breaks, compile and run-time errors, script errors, each Ask AI request (your words, the model, the run context from Ask AI About What Just Happened), the Debug log as it happens, and a line for each AI request (time, tokens, how it ended). It does not record the code sent or the AI's whole answers. One file per session in the app's log folder (on Windows `%LOCALAPPDATA%\no.vibebasic.ide\logs\sessions`); the newest 4 are kept and older ones are deleted. Options shows this session's file.
- Live tests of Debug mode in Ask AI: eight cases, with Debug and Change mode side by side, against a hosted and a local model. Debug mode fixed every case with both; Change mode missed 2 of 16 runs with the local model.
- **Run > Ask AI About What Just Happened...** While a program runs from the IDE, VibeBasic keeps the last 30 seconds of what you do with it, as steps it can play again: clicks, typing, list picks, check boxes, menu items, keys (held keys in a GameView too) and GameView mouse clicks and drags, with the pauses between them. It is kept in memory only, and only for runs from the IDE. The new item pauses the program and opens Ask AI in Debug mode on the form you were using, with those steps in Steps to reproduce. The form's variables and the modules' as they are now, and the last 20 Debug.Print lines, go along. VibeBasic plays the steps on a copy before it asks, and the AI's probes can play them too. OK applies the fix and the program goes on with it.
- **The sprite designer's Describe with AI shows its work and takes a View and an Effort**. While the AI works, a moving bar and live numbers show what it is doing (waiting, thinking, writing the answer), the time, the speed, the thinking and answer tokens, how far the answer has come, how much of the budget it used, the prompt size and the server with its ping; **What the AI writes** shows the thinking and the answer as they come in. When it is done the status line gives the time and tokens. **View** (Any, Side view, Top-down, Front view) tells the AI how the game is seen and which presets suit that angle; for the others it draws a grid from that angle. **Effort** (Quick, Normal, Thorough, Maximum) goes from presets only to large, shaded grids, with more thinking, a bigger budget and four ideas at Thorough and Maximum. Both choices are remembered.
- **File > Recent Projects...** opens the full list of the projects you opened or saved last (up to eight, newest first), in an Open Project dialog with the Existing and Recent tabs. Pick one and click Open, or double-click it; it opens as File > Open Project does, asking about unsaved changes first. A project whose file is gone says so and leaves the list. The last four still show at the bottom of the File menu.
- **Named sprites in the project**. The Sprite Designer has a new **Project sprite** box: give the look a name and click **Save to project**, and it is kept in the project file. Code uses it with `"@name"` as the look: `Game1.AddSprite("player", "@player", 400, 300)`. Change the sprite in the designer, and the game changes with it, without touching the code. The sprites are listed in the Project Explorer under **Sprites**: double-click one to edit it, and its right-click menu has Edit Sprite..., Copy "@name" and Remove. Saving, renaming and removing are undo steps. **Open** in the designer picks a saved sprite, and OK with a named sprite open saves it and gives the code `"@name"` (as does Edit Sprite... on an `"@name"` string in the code window). An unknown name is run-time error 5, which names Project Explorer > Sprites.
- **Ask AI knows the project's sprites**. Every request lists them, with their looks, and tells the AI to use `"@name"` rather than write the look out. A request that names one ("use @boss for the end boss") gets the GameView notes even before the form has a GameView. An `"@name"` in the AI's answer that the project has no sprite by goes back to the AI to fix. **Use in Ask AI...** in the Sprite Designer saves the sprite, closes the designer and opens Ask AI with "Use @name as the look of " to finish.

### Changed
- After a game fix is applied, Ask AI's own window stays in use. The game is run again there as one more step, "Run the game again to check the fix", and the result goes in that same window: the message, the report in its text box, and Ask AI Again and OK in place of Wrap up and Cancel. It no longer opens a separate "Running the game again" box and message.
- **The AI waiting dialog stays open for the whole answer**, with a list of its steps: run the program first, write the answer, let the AI look first, check the answer (and fix it), run the program with the change, and review it against the request. Each step is marked done, now, skipped or failed, with a short note ("2 problems, fixing (round 1 of 2)"). Before, the dialog closed and opened again for each round. Running the AI's change (Debug mode) is now a step in it, not a dialog of its own. Wrap up works once for each request, and is greyed between them.
- The AI waiting dialog opens 560 px wide and stays so: a long label, step or number ends in "..." (the label shows it all as a tooltip) instead of making the dialog wider. The size grip makes it bigger, and the text box takes the room.
- **The AI knows where the mouse is in a game**. The GameView notes now say that MouseX, MouseY and the X, Y of the mouse events are world positions with the camera and Zoom already applied, and that DrawText, DrawLine, DrawRect and DrawCircle draw in screen pixels and ignore the camera. Before, "Mouse in game px" read as screen pixels, so a model added the camera to every click, and in a scrolled game nothing was where you clicked. An AI answer that still adds the camera (`CameraX`, or a variable copied to or from it) to a mouse position, also through a helper such as `PickWorldX(X)`, goes back to the AI to fix, like other problems. Subtracting the camera to draw at a world position is not reported, and neither is a game that scrolls with its own variables and leaves the GameView's camera alone.
- **Forgiving AI recipes**, after a live test with a local qwen model. The AI's sprite and sound recipes are now read as meant, with a warning, where they were refused. Pixel rows of different lengths and smaller frames get empty pixels, so they are no longer an error. Asking a model again gives the same rows. Colours written as a row (`pixels:.rr.|rrrr|r=red`) or after `colors=` are read as the palette. `outline=true` is black. Colour words such as copper, bronze, skin, wood, fire, grass, water and stone work too. A sound written `powerdown,length=0.4` is read as `powerdown:length=0.4`.
- Describe with AI in the sprite and sound designers asks again at the server's default thinking level when the AI thinks until its budget is used up without answering. A model at Thinking "Low" can do that on a short request. Its budget is now 16K tokens, because drawing a grid can take a model 8K tokens of thinking.

### Fixed
- An event procedure declared with other parameters than its event passes, such as `Private Sub Game1_Tick()` (Tick passes `ByVal DeltaTime As Single`) or `Private Sub cmd_Click(x As Integer)`, ended the program the first time the event fired: the IDE run showed "Wrong number of arguments" without pointing at the procedure, and the hidden run of Run, Test and Fix and Ask AI's game probe saw no error at all. It is now VB6's compile error before the program starts, with what to write: "Procedure declaration does not match description of event or procedure having the same name: Game1_Tick needs (ByVal DeltaTime As Single)." The IDE run opens the code at the procedure, and the hidden runs report it as the error to fix.
- `Chr(n)` for a code above 255 now says to use `ChrW(n)`: models wrote `Chr(10084)` for a heart.
- A property a program makes up on a GameView sprite (`s.PatrolLeft = 20`, `s.Health = 3`) gave run-time error 438 when set in a program; it is now kept on the sprite, as the AI notes say. Found by a live AI platform game.

## [0.17.0] - 2026-12-05

**GameView**, a 2D game control made for local AI models, VB6 right-click menus, and an AI that works harder when asked: Effort from Quick to Maximum, a Wizard that plans and tests its program, live numbers while you wait, and Wrap up. Plus a bug hunt with 34 fixes in the language, files, ADO, the IDE and the designer.

### Added
- **An animated splash screen in 1998 style**: the three cubes drop in one after the other, the orange ball bounces and the sparkles twinkle, and a segmented navy progress bar fills under a status line ("Loading the Toolbox..."), as the start-up screens of VB6 and Office 97 did. The bar fills on a clock, fast at first and then slower, until the IDE is up. With reduced motion turned on in the system, the cubes and sparkles stand still.
- **Live AI numbers while you wait**: the AI waiting dialog shows a panel beside the animation with what the AI is doing (waiting for the first token, thinking, or writing the answer), the time so far and how long the first token took, the speed in tokens per second, the tokens used split into thinking and answer, how much of the output budget is used, and the server with whether it is on this PC, the LAN or the internet, with its ping. While the reply streams, the counts are estimates (marked ≈). The server's exact counts, with the prompt size and the cached part, replace them when the reply ends.
- **Effort in Ask AI and the AI Wizard**: one choice for how hard the AI works on a request, beside Thinking and Output budget. **Quick** thinks low. **Normal** works as before. **Thorough** thinks extra high, makes up to 3 check-and-fix rounds, then has the AI review a clean answer against your request. The review checks every wish, buttons with no code, input that could crash and the layout, and the AI answers OK or with a corrected answer. **Maximum** makes up to 5 rounds and two reviews. The rounds stop as soon as one gets no better, and the best answer so far is always kept; Cancel during a round or a review keeps it too. The preview says whether the AI reviewed its answer and whether it changed it. Thorough and Maximum raise the output budget to at least 128K and 256K tokens, keep the chosen thinking level in follow-up rounds even with Fast follow-up rounds on, and let the wizard's try-and-fix make up to 5 and 6 fixes. A thinking level or budget picked in the dialog still wins. A line under the choice says what it costs. The AI log names review requests `review`.
- **The AI Wizard plans and tests** at Effort Thorough and Maximum. Before the form is built, the AI plans the program: its controls with their names, what each event does, and 3 to 6 test cases with the results they must show ("bill 100, 2 people, click Calculate: lblEach shows 57.50"; "empty bill: a MsgBox comes up"). The build follows the plan and keeps its control names. Once the form is made and "Try the program" finds no run-time error, each test case runs in a fresh hidden run of the program: values typed in, buttons clicked, then what a Label, TextBox or ListBox shows, or the MsgBox, is checked (a number matches the same number, so 57.5 is 57.50). A failed test goes to the AI with what was expected and what showed, and its fix is applied like a run-time error fix, in the same undo step. The AI may answer that a test expects the wrong thing; that test is then left out. A test that names a control the form lacks is left out too. The final message says how many test cases passed. The AI log names plan requests `plan`.
- **Best of three at Effort Maximum**: the first request goes to the AI three times at once, and the answer the checks like best goes on to the repair and review rounds. An answer that is understood beats one that is not, then fewer syntax problems win, then fewer problems. The preview names how many answers were written and the problems found in each. If one of the three fails, the others are used. A batching server such as vLLM takes little longer than for one answer; a server that runs one request at a time takes three times as long. Questions get one answer.
- **The review sees the form** at Effort Thorough and Maximum: in form mode and the AI Wizard, the review round carries a picture of the proposed form, when the model can see and the form picture is on, so the AI can check that nothing overlaps or is cut off and that it looks as asked.
- **AI power in Ask AI**: choose how hard the AI thinks and how long it may answer, for one request at a time. Thinking offers Server default, None, Minimal, Low, Medium, High and Extra high; Output budget offers 4K to 256K tokens and **Max for this model**. Both start as in Tools > Options > AI, and the next Ask AI starts from the last choice. A line below says what the choice costs: less thinking is faster but makes more mistakes on hard tasks, more thinking is slower and needs a larger budget. A server that does not take a level gets the nearest one it does.
- The output budgets follow the model's real limit. Each Ask AI reads the context size from the server (vLLM `max_model_len`, or `context_length`), so a model started with 524,000 tokens offers every preset below that and Max at 524,000; the prompt is taken off what the answer may use. A new limit (the server restarted with another one) is saved at once, without Test Connection.
- Thinking levels **None** and **Minimal**, also in Tools > Options > AI.
- **What the AI has written so far** in the AI waiting dialog, worked out from the streamed answer with no extra request: an **Answer** row with its contents and an **At** row with where the AI is writing now. Form changes show how many operations of which kinds (`ops 4 (2 add, 1 form, 1 set)`) and the lines of the code; the AI Wizard's plan shows its sections (`summary · controls 6 · behaviour 3 · tests 1`); code shows its lines and procedures and the procedure being written (`Sub cmdCalc_Click`); other text its words. The At row follows the answer inward (`controls › item 7 › purpose`) and names an item with more than 20 keys (`(412 keys)`), so an answer that runs away shows at once.
- **Wrap up** in the AI waiting dialog: when the AI takes too long, Wrap up stops the request and asks for a short, complete answer in the same dialog, thinking low. When the answer had started, its first 8,000 characters go back with the request, so the AI can finish what it began more briefly; while the AI was still thinking, it is asked to answer at once. The rounds after it (checks, preview, Change...) go on as usual, and Cancel still stops everything. Cancel stays the focused button, so Enter never wraps up by accident. The AI log names the new request `wrapup`.
- **Tools > Run, Test and Fix with AI**: the AI Wizard's "Try the program and fix run-time errors" for any project, at any time. The program runs out of sight: a number, nothing and text go into each TextBox, and each CommandButton except Close, Exit and Cancel is clicked. A run-time error goes to the AI with the failing line's values, its fix is applied, and the program is tried again, at most three fixes in all; Edit > Undo takes all of them back at once. Files and settings go to a scratch area in memory and databases to SQLite in memory, never to your disk. At the end a message says how it went, also when the program ran without errors.

- **GameView**, a 2D game control made for local AI models (component VBGAME.OCX, with no VB6 counterpart). Everything is in pixels of a logical screen scaled to the control. The control keeps, moves and draws the sprites: Tick(DeltaTime) about 60 times a second, VX/VY/AX/AY movement, Collision(A, B) once when two sprites start to overlap, MoveTo with Arrived, polled keys (KeyDown, KeyPressed, KeyReleased), mouse events in game coordinates, a camera (Follow, Zoom, WorldWidth and WorldHeight), queries (Sprite, Sprites, Count, Touching, SpriteAt, Nearest) and drawing on the screen each frame (DrawText, DrawLine, DrawRect, DrawCircle). A sprite needs no picture file: `"rect:40x20:red"`, `"circle:16:yellow"`, `"text:Hi:24:white"`, an emoji or a colour number will do, and a picture file with SetFrames and Animate gives sprite sheets. Properties a program makes up (`s.Health = 3`) are kept on the sprite. The AI gets the GameView notes when a form has one, and the AI Wizard plans a game or animation on a GameView.
- **VB6 right-click menus** in the Toolbox, the Project Explorer, the form designer (a right-click selects the control) and the code window, built from the menu bar's own items, in place of the browser's context menu. Text fields keep their own menu.
- The AI waiting animation is a **Win98 desktop that shows what the AI does**: the robot's face follows the request (waiting for the server, thinking, writing, stalled, wrapping up), the flying files and the monitor look like what is being made (form, code, plan, text) and move at the pace of the tokens, and a taskbar names the activity.
- **A thinking budget**: a request that thinks past its budget (set by the Thinking level, at most 3/4 of the output budget) with no answer yet is asked once, thinking low, to answer from where its thinking ended. A request the server cuts off while still thinking goes on the same way, and a request that ends with thinking and no answer is wrapped up once by itself. The AI log names these `thinking budget`.
- A model that got stuck repeating itself with the form picture or structured output is remembered in the settings, per server and model. Its later requests go without both from the start, also after a restart, and the preview says why the picture was left out.

### Changed
- Check-and-fix rounds and review corrections in form mode ask the AI for only the changes and join them to the answer, instead of having the whole answer written again. In a live layout fix that took 311 of 418 seconds. Rounds whose history grows past 24,000 characters are sent in a shorter form.
- Form reviews run only after VibeBasic's layout checks have passed, so the AI is no longer asked to work out positions and sizes again.
- Tauri 2.13, which moves Linux to GTK 0.19 and GLib 0.22. Building VibeBasic now needs Rust 1.94.

### Fixed
- An AI answer or thinking that got stuck counting (`"purpose heath1": "", "purpose heath2": "", ...`, the same item with one number going up by 1) ran on until the output budget was used up, since only exact repeats were caught. A block that repeats 100 times in a row with a number that goes up by 1 is now stopped and retried like any other loop. Real code with a short count (60 AddItem lines) or numbers that change in other ways (a column of labels whose Top grows) is never stopped.
- Cloud AI services such as DeepSeek, OpenAI and Groq refused requests whose output budget was above their output limit (DeepSeek takes at most 8K tokens, while VibeBasic sends 64K, and Thorough and Maximum more). When the server names its limit in the error, the request is sent again at once with that limit, and later requests to that server and model use it from the start, for the rest of the session.
- A running program's form that closed while an IDE dialog was open could cancel that dialog: closing the form sent an Escape key to its inputs that the dialog took as Cancel. The AI Wizard's progress dialog was hit by this when it went on after a try.
- At a display scale of 125 % or 150 % the pixel font (MS Sans Serif) had uneven, blurry strokes. At such scales VibeBasic now uses smooth Tahoma in its place, in the IDE and in the running program's forms. At 100 % and 200 % the crisp pixel font stays.
- The first start after an install could leave the splash screen on top of the IDE for up to 20 seconds. The splash now never shows once the IDE is up, and the IDE window opens centered on the screen.
- A long AI Suggestion preview no longer runs off the bottom of the window. The list of changes and the warnings scroll in their own boxes, and the preview is never taller than the window.
- `Str(True)` is `"True"`, as `CStr` gives, instead of `-1`. `CLng("&HFFFF")` is 65535 and `CLng("&HFFFFFFFF")` is -1, as in VB6: a string converted to a Long reads hex and octal digits at 32 bits.
- BASIC: date functions read fractional dates before 30 December 1899 correctly. `Like` handles an empty `[]` and a descending range such as `[z-a]` without an internal error. InStrRev, Replace, Split and Filter honour `vbUseCompareOption`. ReDim of an array in a Variant takes a new element type. Named arguments in another order are accepted for typed ByRef parameters. Adding keyed items to a large Collection no longer slows down with every item.
- Files: FileDateTime and the FileSystemObject's dates before 1970 are right, and DateCreated and DateLastAccessed are no longer the modified date. FileCopy of a file onto a hard link of itself gives the right error. Reading TextStream.Line on every row no longer makes reading a file slow, and TextStream.Column is right when the file starts with a blank line. Sequential text files are read faster.
- Winsock UDP bound to an IPv6 address sends to IPv6.
- ADO on SQLite: Update could change the wrong row when its ID was past JavaScript's safe integer range, or several rows when a real column was named `rowid`.
- Edit and Continue notices a changed named argument in a running procedure, and a one-line change in a long module no longer takes a long time.
- IDE: Open Project could lose edits made while the new project was loading. Cut in the code window could delete the selection, or another one, when copying to the clipboard failed or was slow. Closing the active code window left commands aimed at the closed window. Add File could put a module in another project after a project switch. Save, Open and Run waited for a pending control rename to be checked. Recent Projects kept Linux paths that differ only in case apart. Breakpoints and symbol information stay right as the code changes.
- Form designer: Make Same Size no longer collapses controls when the primary selection is a vertical Line. Pasting a group of controls keeps their tab order. Moving or undoing a large selection and moving between code lines are faster.
- Project Explorer rows can be selected and opened with the keyboard.
- Importing a VB6 project no longer reports syntax errors in inactive `#If` branches.
- MSChart no longer redraws every point when one point is selected.
- AI Wizard: a test that expects a number no longer passes on a different number or label, a test with two pieces of text in one label is kept, ListBox checks look past the first 50 items, and a test that expects one control to show two texts (which can never pass, since the checks run after the last step) is sent back to the planner. Tries on Windows can save and load files under App.Path; before, every such call failed with error 76 and the AI "fixed" working code. The planner is told that every test starts with no saved files.
- The form prompt gives the client area for each border style; it gave a sizable border's numbers for every form. The AI is told what CheckBox.Value (0, 1, 2) and OptionButton.Value (True, False) hold.
- The AI waiting dialog keeps one size while its numbers fill in.
- After the splash screen the IDE comes to the front; on Windows it could stay behind the previous app, only on the taskbar.

## [0.16.0] - 2026-12-02

**IntelliSense**, as in VB6 and written for people learning to program: lists of members, constants and types, Parameter Info and Quick Info, each with a one-line explanation. Plus the VB6 constants VibeBasic lacked, a VB Enterprise Edition Controls project type, Select All in Project > Components, and text in bigger fonts that is no longer cut off.

### Added
- **IntelliSense with explanations**, as in VB6, written for people learning to program. List Members after a dot (controls, forms, your classes and Types, Collection, the FileSystemObject and ADO objects, App, Screen, Printer, Debug and more), List Constants after `=` and at arguments that take constants (`MsgBox "Hi", vbYesNo`), the types after `As`, and Complete Word (Ctrl+Space; Alt+Esc on a Mac). Each option shows a one-line explanation beside the list. Parameter Info shows a call's signature above the line with the current parameter in bold and what the call does below it, for built-ins, statements, control methods and your own Subs and Functions. Quick Info (hover, or Ctrl+Shift+I outside a call) tells what a name is: a variable's type and the line it is declared on, a procedure's parameters, a built-in's explanation, a constant's value. In break mode the data tip with the value wins. Edit menu: List Members (Ctrl+J), Quick Info and Parameter Info (Ctrl+Shift+I), Complete Word; Tools > Options > Editor: Auto List Members and Auto Quick Info. Ctrl+I stays Ask AI.
- The VB6 constants for many control properties that VibeBasic lacked, such as `vbMaximized`, `vbBSNone`, `vbCenter`, `vbStartUpScreen`, `vbTransparent` and `vbOpaque`, so code copied from VB6 runs unchanged.
- New Project: **VB Enterprise Edition Controls**, as in VB6 Pro and Enterprise: a project with one form and the common ActiveX controls already in the Toolbox (Common Controls 1 to 3, Common Dialog, Rich Textbox, FlexGrid, the Tabbed Dialog, Internet Transfer, Winsock, MSComm, SysInfo, Chart, Masked Edit, Multimedia, and the ADO Data, DataGrid and DataList controls), so you need not find them in Project > Components first.
- Project > Components has a **Select All** button: every component at once, so all their controls come into the Toolbox. Edit > Undo takes it back.

### Fixed
- Text in a bigger font gets a taller line, so it is no longer cut off at the top and bottom. A Label with an 18 point title kept the 13 px line of MS Sans Serif 8, and its text looked too big and out of place in its box. This applies to labels, text fields, list rows and a Frame's caption.

## [0.15.0] - 2026-12-02

**Edit and Continue**, as in VB6: fix the code while the program is stopped and carry on. The AI Wizard now tries the program it made and fixes run-time errors. Plus a bug hunt in the AI assistant against a new local model (a vision model on vLLM), with ideas taken from VisualVibe.

### Added
- **Edit and Continue.** In break mode the code can be edited; F5 or a Step carries on at the same place in the edited code with every variable kept, as in VB6. Edits that cannot continue (the module's declarations, a running block's header, a running procedure renamed or given other parameters) ask to restart or undo the edit. Ask AI on a run-time error now applies its fix and carries on.
- AI Wizard: **Try the program and fix run-time errors** (on by default). Once the form is made, the program runs out of sight: a number, nothing and nonsense go into each TextBox, and each CommandButton except Close, Exit and Cancel is clicked. A run-time error goes to the AI the way Ask AI on an error does, with the failing line's values, and the fix is applied without a preview. Then the program is tried again, at most three fixes in all, and Edit > Undo takes all of them back at once. A progress dialog with Cancel shows each step. Files and SaveSetting go to a scratch area in memory and databases to SQLite in memory, never to your disk; MsgBox and InputBox are answered at once, and a program that needs the network, a serial port or the printer is not tried further. The progress dialog now names the AI model and thinking level, shows what the try does at the moment ("Typing \"abc\" into 3 text boxes, then clicking Calculate"), keeps a timed log of the errors found and the fixes applied, and shows the time so far. The AI's waiting dialog says which error it is fixing ("Fix 1 of 3: asking <model> about run-time error 11 in cmdCalc_Click..."), and the final message lists what happened.

### Fixed
- Form mode and the AI Wizard make a control taller (or wider) when its text is bigger than the control, as with a title in a large font: the text was cut off at the top. The layout check reports text that is too tall for its control, and the form prompt says how much Height a bigger font needs.
- Form mode and the AI Wizard can set a control's font at design time (`FontSize`, `FontBold`, `FontName`, `FontItalic`, or a whole `Font`), as VB6 does in the Properties window. Before, every bold title was dropped as "run time only" and cost a second, slow AI round.
- An MDI Window menu built from an empty item named like `mnuWindowList` (or with WindowList on a sub-item) puts WindowList on the top-level menu instead of adding an empty item.
- The form prompt says that a TextBox's or Label's Alignment 1 is Right and 2 is Center, unlike a StatusBar panel's; "right-aligned" displays came out centred.
- Form mode takes a colour as `"RGB(43, 43, 43)"` or `"#2B2B2B"` text too. Asked for a dark look, the model worked out the BGR number of a dark grey wrongly and coloured the form red.
- A TabStrip answer that puts Frames inside the TabStrip is told the VB6 way (Frames on the form over the TabStrip, switched in its Click by `SelectedItem.Index`), instead of being sent to an SSTab. Code using `TabStrip1.Tab` is pointed to `SelectedItem.Index`.
- The AI's language card says that `Load chk(n)` needs an index not loaded yet (`chk.UBound + 1`). A generated to-do list loaded element 0, which already existed, and stopped with error 360.
- The AI code check catches `Chr(n)` of a number past 255, which raises error 5, and suggests `ChrW`. A generated to-do list marked done tasks with `Chr(271)` and failed on its first Add.
- Replies whose thinking was opened by the chat template (only a closing `</think>`, as Ollama and LM Studio send for Qwen) no longer show the thinking as the answer. A `<think>` inside the answer, for example in a string, is kept.
- Server errors are read in more shapes: vLLM's error object inside a stream (it showed as "interrupted"), a top-level `message` and FastAPI's `detail` lists. A model name the server does not have and a 503 while the model loads get a hint.

### Changed
- Form mode lines up a control that is 1 to 60 twips out of line with a similar neighbour itself, instead of asking the AI for another round. A move that would cause any new layout problem is left to the AI.
- A colour or look property that a control type does not have (ForeColor on a CommandButton, GridLines on a DataGrid) is a note in the preview, not a reason for another AI round. So are uneven gaps on their own: a title or a section break makes them uneven on purpose.
- Form mode and the AI Wizard ask the AI again when a button they add has no Click procedure, or a button or menu item has an empty one.
- Form mode reads a "place" put inside props or written as text (`"place":"below txtName"`). A new control the answer gives no position at all goes below the control added before it, not on top of the others at the form's corner.
- A plural property name for a list (`TabCaptions`) is read as the property (`TabCaption`), and an SSTab given only its captions gets as many tabs. The control list shows TabStrip Tabs and StatusBar Panels as JSON lists, one item per tab or panel.
- `tests-live/`: five AI Wizard tasks. Each builds a whole program from the wizard's own request, starts it, types numbers, nothing and nonsense into every box, and clicks every button.

## [0.14.1] - 2026-11-30

### Fixed
- `Open` and `Close` keep a file number and path reserved until the backend has finished, so an `Open` from another event can no longer truncate a file that is still opening or flushing.
- `CDec` keeps every digit of text with grouping, a currency sign, parentheses or a trailing sign (`CDec("$12,345,678,901,234,567,890.25")`). A huge exponent raises overflow (error 6) instead of an internal error, and a tiny one rounds to zero.
- AI answers no longer break when a provider ends lines with CR alone, when CRLF is split between chunks, or when the native stream starts with a split UTF-8 BOM. After a provider error, the browser releases the response stream.
- Saving a project works for any filename the filesystem accepts, including names near its length limit.
- A native SQLite write still waiting for its connection when the database is closed or the program restarts fails with error 3420 instead of running afterwards.
- An `ADODB.Recordset` follows its row after an update changes the row's `INTEGER PRIMARY KEY`.
- A DataGrid no longer edits or deletes the wrong row when `WillMove` cancels the move to the row the user clicked.
- Overlapping IDE saves finish in order and apply to the project and revision that started them, so a newer edit stays unsaved and a late save no longer changes another project's path.

### Changed
- Built apps no longer load the IDE and AI settings code at startup, which roughly halves the JavaScript they load.
- Faster `Dir()` on large folders, DataGrid cursor moves, Designer Select All on large forms, and native folder listings.
- Native dependencies updated past published RustSec advisories (rusqlite 0.41 with SQLite from libsqlite3-sys 0.39, cookie, url, rustix). The Rust HTTP test mocks no longer pull in the unmaintained async-std.

## [0.14.0] - 2026-11-02

### Added
- A real Decimal type: `CDec` gives a Variant of subtype Decimal (14), a 96-bit integer with a scale of 0-28 as in VB6, instead of a Double that lost digits past about 15. Arithmetic with a Decimal stays Decimal, and comparison, `Int`/`Fix`/`Abs`/`Sgn`/`Round`, `Str`/`CStr`/`Print`, `Format`, `FormatNumber`, `Write #`, binary `Put`/`Get` and Dictionary keys keep all its digits.

### Changed
- VibeBasic is released under the MIT License.

### Fixed
- `DatePart` and `Format` honour `firstdayofweek` and `firstweekofyear` in week numbers (`vbFirstFourDays`, `vbFirstFullWeek`; days before week 1 count as the last week of the year before), and `Format` honours `firstdayofweek` for `w`.
- `AscW` returns a signed Integer, like VB6 (`AscW(ChrW(65535))` is -1).
- `Time$` and `Date$` return VB6's fixed-format strings (`hh:mm:ss` and `mm-dd-yyyy`) instead of a Date.
- `CDate("3 PM")` and `IsDate("3pm")` accept a time with AM/PM and no minutes. `DateValue(Null)` and `TimeValue(Null)` return Null instead of raising error 94.
- `Format` uses the positive section when the negative or zero section is empty (`Format(-5, "0;;zero")` is "-5"), and keeps the sign of a negative number that rounds to zero (`Format(-0.4, "0")` is "-0").
- A database's `RecordsAffected` is 0 after SQL that changes no rows, instead of the count of the last INSERT, UPDATE or DELETE.
- Made macOS apps whose names have no Latin spelling get distinct bundle identifiers, so `App.PrevInstance` no longer mistakes one such app for another. A Make target ending in `.APP` no longer becomes `Name.APP.app`.

## [0.13.1] - 2026-10-27

### Fixed
- Ask AI on an error raised before any statement of an event ran (an event procedure whose parameters do not match the event: "Argument not optional") no longer just ends the program: it ends, then asks the AI about the procedure.
- Ask AI on an error brings the IDE window in front of the program's form windows and shows a dialog at once, so the request is never running unseen.

## [0.13.0] - 2026-10-27

### Added
- New Project offers runnable Text Editor, Drawing and Serial presets.
- The `@` (Currency) type suffix on names and number literals.

### Changed
- Running programs draw faster on forms with many controls (the menu bar is no longer looked up per graphics operation), and loading many control-array elements in a loop no longer slows down quadratically.
- The designer finds, selects and outlines controls without scanning the whole form per control; commands no longer clone every control, re-render the Project Explorer or re-read every code window.
- Winsock and MSComm data reach the program at the pace the window can take; Inet answers travel as raw bytes, without a base64 copy.
- The Ask AI stream log appends only new text, and the AI request id is reported once per request instead of once per streamed chunk.

### Fixed
- Saving no longer marks edits made while the file was being written as saved, and overlapping saves of one project no longer share a temp file (each is synced to disk before it replaces the file).
- `Open ... For Output` refused with "Too many files" no longer empties the file first.
- A Timer kept in a variable no longer keeps firing after its form is unloaded; an MMControl Open still loading when the form unloads or the program ends no longer leaks a timer and its media.
- An MDI child is shown again by AutoShowChildren when it is loaded again after Unload. A newly loaded OptionButton array element starts unselected.
- Closing a Winsock listener closes connections nobody accepted (after a short grace period, so `Close: Accept requestID` still works), and a listener keeps listening through transient accept errors. `PortOpen = False` stops an Output stuck on the device, so the port can be reopened at once.
- Double arithmetic past its range raises Overflow (6) where it happens. Singles of 1E+07 or more print in 7-digit E notation. `Format` uses the Null section and understands `ttttt` and `c`. `Val("&HFFFF&")` is 65535.
- Ask AI finds the JSON in a reply despite brackets in the surrounding prose, lowers the output budget to fit a smaller server context, keeps the code it sends within the context, and bounds and retries the picture-support probe.
- Pasted controls follow a pasted ImageList or Data control that gets a new name. Decimal user-scale values can be typed in the Properties window. A case-only rename of a control-array member keeps its index. Cmd+Y redoes in the code window on a Mac.
- Very large batches of drawing operations no longer overflow the stack. Disposing an Agent no longer silences other Agents.

## [0.12.0] - 2026-10-26

### Added
- Ask AI now lets you choose selected code, the current procedure or the whole code file, with optional instructions to make a minimal change, preserve the layout or explain the changes.
- Include a schematic of the current form from either the designer or its code window. Attach up to two PNG, JPEG or WebP reference images (5 MiB each), review their thumbnails and remove them before sending. Per-request choices keep the global AI preferences unchanged.
- A larger request field, side-by-side image cards with enlarged previews, a compact context summary with expandable details, visible model/image support and an explicit Ask AI button. Keyboard shortcuts and small-window scrolling remain available.
- Requested explanations appear separately in code and form proposal previews. Image omissions caused by model or server limits are disclosed before accepting a proposal.

### Changed
- Automatic repair keeps the better validated proposal: fewer syntax errors first, then fewer other problems. Ties retain the original answer, and Change continues from the proposal actually displayed.
- Form requests ask for fixed fonts, colors and captions as design-time properties, so the designer and running form agree.

### Fixed
- An empty Ask AI request no longer discards attached images and scope choices.
- Resizing WebP references preserves transparency instead of converting them to JPEG. Invalid and oversized attachments report errors without discarding the draft.
- Unfenced VB responses are not duplicated in the explanation panel.
- Closing an image preview restores keyboard focus even if a pending attachment rebuilt its original thumbnail. Context details can be opened with Enter without sending the request.
- Omitted image warnings identify the correct attachment role even when reference and form pictures contain identical image data.

## [0.11.2] - 2026-10-26

### Changed
- AI reasoning effort defaults to Medium, adds an explicit XHigh choice, and has an adjustable output budget (initially 65536 tokens shared by reasoning and final answer). Fast follow-up effort reduction is opt-in. The server's reported context size is preserved.
- AI Log now contains metadata only: request IDs, model, effort, output cap, usage, HTTP status, finish reason and outcome. Prompts, images, reasoning, answers, tool arguments and raw server errors are excluded.

### Fixed
- Reasoning-only, empty, interrupted and tool-call responses cannot be shown or applied as successful final answers. Reasoning and text remain separate, including servers that return JSON instead of SSE.
- Length termination explicitly identifies the output limit and never retries automatically, even if a timeout or stream error follows. Budget errors never trigger an uncapped retry; other recovery paths have a shared four-attempt ceiling.
- HTTP errors, timeouts, cancellation, incomplete streams and refused connections remain distinct. Removed misleading Ollama advice from generic connection failures.
- Added native/browser parity tests for text, reasoning, tools, structured JSON, metadata, usage, completion status and privacy.

## [0.11.1] - 2026-10-26

### Added
- AI server discovery over Tailscale: Search LAN > Include Tailscale peers reads the local client's known online IPv4 devices and lets you choose which to check. Only listed peer addresses are probed; the Tailscale address range is never swept. Peer connections have longer timeouts for relayed links, and Tailscale URLs remain available in Recent.
- A bounded, read-only Tailscale CLI lookup on macOS, Windows and Linux, including the bundled macOS client. Missing, disconnected or unresponsive clients show a useful message while keeping LAN discovery available.
- Includes the LAN discovery feature below (networks/ports, results, Use, cancellation, key opt-in and remembered servers). Version 0.11.0 was superseded before its downloads were published.

## [0.11.0] - 2026-10-26

### Added
- Search LAN in Tools > Options > AI finds Ollama, LM Studio, vLLM and other OpenAI-compatible servers, as in VisualVibe. Review the local networks and ports, then press Start; results show the URL, server kind, models and response time. Use fills the AI server and model fields.
- Search only this computer or selected private IPv4 networks, capped to /24 and 1,024 hosts. Ports are editable (defaults: 11434, 1234, 8000 and 8080); link-local networks are optional. Stop, Close and Escape cancel pending connections and requests. API keys are sent during discovery only when explicitly selected.
- Discovery remembers the port list and the last five selected servers. It is available in the desktop app on macOS, Windows and Linux; the browser preview explains its desktop-only availability.

## [0.10.3] - 2026-10-26

### Fixed
- About lists macOS, Windows and Linux as supported systems, and shows the system this copy is running on separately.
- The DoEvents performance test allows for shared CI runners while still checking that timers fire and the loop finishes promptly.

### Changed
- The README has a current AI Wizard screenshot, explains the New and Recent project chooser, and covers the wizard's setup and creation flow.
- Includes the wizard and recent-project fixes below; 0.10.2 was superseded before its downloads were published.

## [0.10.2] - 2026-10-26

### Fixed
- The AI Wizard is available directly under Tools, even when the startup project chooser is disabled. It opens before AI setup; after saving the server settings, creation continues with the request you wrote.
- Selecting "(none)" in the wizard's examples no longer replaces your description with the tip calculator example.
- Recent projects opened while settings load are kept, removed entries stay removed, and slow settings writes cannot overwrite newer history. Changes made during startup are saved together.

### Changed
- GitHub is the source of truth for releases: all downloads come from the tagged source built and tested by GitHub Actions, including macOS. Release builds run both TypeScript and Rust tests before publishing.

### Added
- The New Project dialog, as in VB6: when VibeBasic starts it offers New (Standard EXE, MDI Application, Sub Main, Data Project and an AI Wizard that has the AI build the form from your description), Existing (open a .vbb or .vbp) and Recent. File > New Project shows the New tab. "Don't show this dialog in the future" turns it off; Tools > Options > General, Prompt for project at startup, turns it on again.
- The projects you open or save last: the Recent tab, and the last four at the end of the File menu.
- The AI Wizard has its own dialog: start from an example or describe the program yourself; choose the look (colours, the language of its texts, the form size); tick improvements (clear names, Enter and Esc keys, input checks, a menu bar, a status line, error handling, remembered settings, a resizable layout, asking before closing); and set how much with sliders (features, help for the user, code comments). The request the AI gets is shown as you go, and Copy puts it on the clipboard. The choices are kept for the next time.
- A splash window when VibeBasic starts, in the spirit of the VB6 one: it shows while the IDE loads (about two seconds), then the IDE comes up. The version on it comes from the app. Programs made with Make have none.

## [0.10.1] - 2026-10-24

A bug hunt in the AI assistant, measured against a real local model (Qwen 27B on vLLM). Tasks solved at Thinking Low rose from 82% to 96%: form layouts from 64% to 91%, Ask AI on run-time errors from 80% to 100%.

### Changed
- The Ask AI waiting window can be made bigger with the grip in its lower right corner; the box with the thinking and the answer grows with it. It keeps its place and size for the next request (until VibeBasic is closed).
- Every dialog can be moved by its title bar, as in Windows 98.

### Fixed
- AI code merges never break your code: declarations no longer land inside a Type, Enum or #If block or in the middle of a continued line, multi-line procedure headers and Attribute lines are kept, End Sub is not doubled, a changed Dim replaces the old one, and #If blocks stay whole. A merge that would add syntax errors is refused and explained instead of applied.
- Thinking High failed on servers that only take low, medium and xhigh. A rejected level is now retried with the nearest one the server accepts, and Test Connection shows the levels the server takes (and picks Low for a new setup).
- Form mode no longer drops values silently: a value it cannot use goes back to the model with the valid ones (StartUpPosition, SSTab tabs, Boolean values, form-level changes), and clear intent is accepted as is.
- Syntax complaints quote the statement and show the expected form (Scale, Line, Circle, PSet, ListItems.Add). Code that still has syntax errors after the retry is marked in red and Cancel is the default.
- Ask AI on a run-time error now sees the values on the failing line and is told to handle them, not to hide the error.
- There was a gap of up to 3 seconds between the prompt and the waiting dialog in which you could start the program or a second Ask AI; a "Connecting..." dialog now covers it, and only one AI request runs at a time.
- The code check knows ListItem, ADODB.Recordset and ADODB.Connection members, read-only properties (WindowList, MDIChild) and Implements methods; the MDI event-name fix renames to MDIForm_.
- Placement and the layout check follow docked containers (a docked PictureBox on an MDI form).
- Small overflows (up to 240 twips) grow the form instead of costing another round; truncated answers are rejected.
- The preview diff uses bounded memory on big modules. The AI Log no longer shows a user name and password from the server address. Error texts say "this computer" on Windows and Linux.
- Windows: a running program's form could not be moved by its title bar. Windows resizes a new window to its scaled size, which rebuilt the title bar without its drag mark; the title bar now carries it each time it is built.
- Windows: F5, Ctrl+R and Shift+F5 in a running program reloaded its window, which went blank (WebView2's browser shortcuts). Those keys, and Ctrl+P, Ctrl+F, Ctrl+G, F3, F7 and Alt+Left/Right, no longer reach the browser in any window. The program still gets KeyDown for them, and F5 in the IDE still runs.
- Windows: a double click on a DirListBox folder did nothing, and so did DblClick on a TreeView or ListView. WebView2 fires no dblclick when the first click repainted the list.
- Windows: characters typed with AltGr (Norwegian @ £ $ { [ ] } €) raised no KeyPress, got past a MaskedEdit's mask, and did not start an edit in a DataGrid or the Properties window.
- DriveListBox.Drive read in Form_Load was "/" on Windows; the drives had not come yet. Reads now wait for them. DriveListBox also has List, ListCount and ListIndex, as in VB6.
- Kill of a read-only file deleted it on Windows; it is error 75, as in VB6. FileSystemObject.DeleteFile and File.Delete honour Force.
- `Name "a.txt" As "A.TXT"` (a new case only) was error 58 on Windows and macOS.
- GetAttr on Windows reports vbSystem and vbArchive, so it matches SetAttr. `Dir(..., vbDirectory)` leaves out hidden folders ($Recycle.Bin, System Volume Information) unless vbHidden is given; on Windows a folder named ".git" is not hidden.
- `CurDir("D")` gave the current drive's folder instead of drive D's.
- Make on Windows turns a device name (CON, NUL, COM1...) into "CON_", which Explorer can open and delete.

### Added
- `tests-live/`: a live evaluation of the AI assistant against an OpenAI-compatible server (33 tasks, behaviour checks in the real run time), with a report.

## [0.10.0] - 2026-10-24

### Added
- Windows and Linux support. VibeBasic runs on Windows 10/11 (WebView2) and Linux (WebKitGTK 4.1) as well as macOS.
  - Windows: real drive letters and backslash paths as in VB6, DriveListBox with "c: [label]", ChDrive, COM ports for MSComm (CommPort 3 is COM3), the Windows printer list, power status for SysInfo, and Ctrl as Ctrl.
  - Linux: /dev/ttyUSB* and /dev/ttyACM* serial ports, CUPS printers, battery status from /sys, and mounted drives under /media and /mnt.
- Make app on Windows produces a single <Name>.exe with the project inside, the project icon and the version information (Properties > Details). On Linux it produces an executable plus a .desktop launcher and icon.
- Downloads for every platform are built by GitHub Actions on each release: a Windows installer and portable zip, a Linux .deb and AppImage, and a macOS zip. Every push is tested on macOS, Windows and Linux.

### Changed
- The clipboard uses a cross-platform library off macOS; macOS behaves as before.

## [0.9.0] - 2026-10-24

### Added
- Menus: the Menu Editor (Tools > Menu Editor, Ctrl+E), a Win98 menu bar in every form (designer and run time) with submenus, checkmarks, separators, shortcuts and Alt/F10 keyboard, menu control arrays (Load/Unload), and PopupMenu.
- Graphics on forms and PictureBoxes: Print, Cls, PSet, Line (B/BF, Step), Circle (arcs, pies, ellipses), Point, PaintPicture, TextWidth/TextHeight, CurrentX/Y, DrawWidth/DrawStyle/DrawMode, FillStyle/FillColor, FontTransparent, AutoRedraw with Image, the Paint event, ScaleMode/ScaleLeft/ScaleTop/ScaleWidth/ScaleHeight, Scale, ScaleX/ScaleY and SavePicture.
- Class modules: Property Get/Let/Set, New, Class_Initialize/Terminate, Event/RaiseEvent/WithEvents, Implements, Friend, default members and For Each (NewEnum).
- The Locals, Watch and Call Stack windows, Add/Edit/Quick Watch with break conditions, data tips in break mode, and Set/Show Next Statement.
- The Printer object and Printers collection (NewPage, EndDoc, KillDoc, Orientation, A4/Letter), a print preview with the macOS print dialog, Form.PrintForm and CommonDialog.ShowPrinter.
- Opening VB6 projects (.vbp, .frm, .frx, .bas, .cls) with an import report, and Project > Add File (Ctrl+D).
- Language: TypeOf…Is, named arguments (x:=1), Option Base and Option Compare, GoSub/Return, On…GoTo/GoSub, Global, #If/#Const, the financial functions (Pmt, FV, NPV, IRR, Rate, …), byte functions (LenB, LeftB, …), Partition and Debug.Assert.
- MousePointer and MouseIcon on forms and controls, Screen.MousePointer, the Validate event with CausesValidation, and Alt+letter accelerators.
- Sub Main as startup, Command$ and Environ, version information, file types and command-line arguments in Project Properties; made apps get their version, copyright and file associations; App.PrevInstance and App.LogEvent.
- MDI forms with child windows, Arrange, the WindowList menu, merged menus, and several instances of a form with New.
- Drag and drop: DragMode/DragDrop/DragOver, OLE drag and drop with DataObject, and files dropped from Finder.
- ADO in code (New ADODB.Connection/Recordset/Command, transactions, Filter, Sort), CreateObject, Scripting.Dictionary and Scripting.FileSystemObject.
- RichTextBox TextRTF/SelRTF, LoadFile/SaveFile, Find and paragraph formats; CommonDialog Flags (multiselect, DefaultExt, colour init).

### Fixed
- A thorough review of all of the above fixed 48 more issues, among them: objects in Collections and arrays are released, each ADO Connection has its own transaction, data tips never run code, crafted pictures in .frx files cannot hang an import, controls follow their container's ScaleMode, docked PictureBoxes know their size, Font* properties work everywhere, menu shortcuts follow the typed letter, and New form instances are freed after Unload.

## [0.8.3] - 2026-10-23

### Fixed
- An Ask AI answer that loops could loop again on the retry, in the same place ("The AI got stuck repeating itself" every time). The retry after a loop now goes without the form picture and without the structured output (the JSON grammar); the layout map and the nudge are still sent.
- Dropdown arrows in dialogs (Tools > Options > AI: Model, Thinking, Send form picture) did nothing; only a click on the text opened the list. The row around the box is a label, which passed the arrow's click on to the text box, and that second click closed the list again.

## [0.8.2] - 2026-10-23

### Added
- A new app icon: a classic VB form window on a glossy rounded tile.

### Fixed
- Ask AI answers that repeat themselves forever (seen in form mode with the form picture: the same `{"op":"form",...}` over and over until Cancel or the token cap). The streamed answer and the thinking are watched for one block repeated at the end; such a request is stopped at once, shown as "loop" in the AI Log, and tried once more with a short reminder and a mild presence_penalty (0.3, on vLLM and OpenAI-style servers; dropped if the server refuses it). No frequency_penalty: on a thinking model it turned the retry into word salad. If the retry loops too, "The AI got stuck repeating itself" is shown and nothing is applied.
- Form mode drops exact duplicate ops (the first one counts), and the structured output schema allows at most 300 ops.

## [0.8.1] - 2026-10-23

### Fixed
- Large form requests (a whole program with its code) were cut off at 12,288 tokens and failed with "The AI answer was cut off". The answer room is now 16,384 tokens, or 32,768 when the server reports a large context, plus the thinking room.

## [0.8.0] - 2026-10-23

### Added
- File I/O in the language: Open, Close, Print #, Write #, Input #, Line Input, Get/Put, Seek, EOF, LOF, Loc, FreeFile, Dir, Kill, Name, MkDir, RmDir, ChDir, FileCopy, FileLen, FileDateTime, GetAttr/SetAttr, CurDir, with VB6 error numbers. SaveSetting, GetSetting, DeleteSetting and GetAllSettings.
- Databases on SQLite: the Data control and ADO Data Control, Recordset (navigation, AddNew/Edit/Update/Delete, Find, `rs!Field`), data binding (DataSource/DataField), DataGrid, DataList and DataCombo.
- Sheridan 3D controls: SSPanel (with flood bar), SSCommand, SSCheck, SSOption, SSFrame and SSRibbon.
- MSComm (serial port) and SysInfo.
- Animation, ImageCombo, CoolBar, FlatScrollBar and Calendar (MSCAL).
- Code window: folding with an outlining margin (Edit > Outlining, Ctrl+M chords), a Visual Studio colour palette (or Classic VB6) and font size under Tools > Options > Editor Format, indentation guides, procedure separators, matching block keywords, highlighted identifiers, and automatic End lines on Enter.
- The AI sees the form: a picture of the form for vision models, a layout check (overlaps, out of bounds, cut captions, alignment) and relative placement (below, right of, arrange as row/column/grid, autosize). An ASCII layout map for servers without vision.
- Ask AI answers questions in plain text (Ask more...), Tools > AI Log shows every exchange, and transient network errors are retried once.
- Language: IsMissing, Mid/LSet/RSet statements, FormatNumber/FormatCurrency/FormatPercent, Filter, CDec, IsError, CVErr, the Error statement and Erl, New Collection, typed array returns, ParamArray, Single as its own type, StrConv, Beep.

### Changed
- The AI code check also catches wrong event signatures, calls to missing procedures, wrong argument counts and duplicate procedures.
- Form mode uses structured output (vLLM structured_outputs, else response_format, with automatic fallback); follow-up rounds can use low thinking for speed; answers have a token cap.
- The AI settings and API key live in a private file on the Rust side, out of reach of the program's form windows.
- Builds read the signing identity from a local .env.local (npm run build:app).

### Fixed
- Integer overflow (error 6), parenthesised arguments passed by value, CDate/CDbl/IsNumeric formats, Input #/Write # round trips and other VB6 differences.
- Lost work in the IDE: undo of Add Module/Form, the multi-line Properties editor, values typed before Exit/New/Open. Modules can be renamed; paste into containers; breakpoints follow deleted lines; TabIndex and pictures.
- Run time: programs end when their forms are closed, TextBox selection, ADO blank records, MultiSelect lists, ItemData, CRLF in multi-line text, KeyPress for Escape/Ctrl, Activate/Deactivate, Cmd+Q in made apps.
- Robustness: FileCopy onto itself, runaway queries, blocking file work, size caps, leaked handles, Winsock sends, the settings store.

## [0.7.5] - 2026-10-23

### Changed
- The AI knows the language: a compact reference card, generated from VibeBasic's own built-in functions, statements and constants, is part of the fixed system prompt.
- The AI knows the project: public procedures, variables and other forms' controls are sent with each request, so it can call your own code.
- The size limit for code sent to the AI follows the server's real context (read from the model list on Test Connection); servers that do not report it keep the 400-line rule.
- With code selected in the code window, Ask AI works on the selection, and a body-only answer replaces just the selection.

## [0.7.0] - 2026-10-23

### Added
- Project > Components (Ctrl+T): pick ActiveX components like in VB6; new projects show only the intrinsic controls.
- New components: SSTab, ImageList, Toolbar, DTPicker, MonthView, MaskedEdit, WebBrowser, Inet, Winsock (TCP/UDP), MSChart, MMControl, MediaPlayer and Agent (original Robby and Wizard characters). TreeView, ListView and TabStrip show ImageList pictures.
- Debug menu: breakpoints (F9), Step Into (F8), Step Over, Step Out, Run To Cursor and Clear All Breakpoints.
- Properties window: working dropdowns everywhere, VB6 colour Palette/System picker, multi-line list editor, double-click cycles values, object box, Categorized tab, description pane and keyboard navigation.
- Toolbar: Add Form, Add Module, Find and Immediate buttons, and VB6 position/size readouts.
- Language: Controls, Forms, Clipboard, Screen.ActiveForm/ActiveControl, and Load/Unload of control array elements.
- Ask AI on errors: the run-time and compile error dialogs have an Ask AI button (also Tools > Ask AI about this error in break mode). The AI gets the error, the line, the code and the variable values, and proposes a fix in the preview; OK ends the program and applies the fix as one undo step. Made apps never show the button.
- Change... in the AI previews continues the conversation with a new wish; nothing is applied before OK.
- A 1998-style animation in the AI waiting dialog (thinking and writing).
- The AI waiting dialog and preview show prompt tokens (cached) and the time taken.

### Changed
- A fixed AI system prompt with short VB6 examples, so the server can reuse its prefix cache; large modules send only the relevant procedures in full.
- Cut, Copy, Paste, Delete and Select All work in the code window from the menu and the toolbar; buttons are only enabled when they can act.
- A break moves the focus to the code window; stepping through For loops stops on Next as in VB6.
- Large controls placed by a Toolbox double-click shrink to fit the form.
- Smarter AI code check: unknown properties and methods (with a suggestion), unknown names, undeclared variables under Option Explicit and statements VibeBasic does not support; form mode retries once on invalid JSON.

### Fixed
- Properties dropdown lists were clipped and invisible.
- A typed but uncommitted Properties value is kept on Run and Save.
- DirListBox lists symlinked folders and gives error 76 for a missing folder; CommonDialog keeps "All files".

### Security
- Form windows can no longer call the app's commands, and a Content Security Policy keeps WebBrowser pages away from the app.

## [0.6.0] - 2026-10-23 (released together with 0.7.0)

### Added
- Movable and resizable toolbox.
- New controls: Shape, Line, Slider, UpDown, StatusBar, TabStrip, TreeView, ListView, MSFlexGrid, RichTextBox, CommonDialog, DriveListBox, DirListBox and FileListBox.
- Ask AI streams the model's thinking and answer live; Cancel stops the server.
- AI check-and-fix loop and a Thinking level setting.
- Version number in the window title and an About dialog with this changelog.

### Changed
- AI requests time out after 90 s of silence instead of 180 s in total.
- Signed builds keep the Local Network permission.
- Clearer network errors when the AI server cannot be reached.

### Fixed
- No OS autocapitalisation in text fields.

## [0.5.0]

### Added
- VB6-dialect language core with break mode and the Immediate window.
- Win98-style IDE: form designer, Properties, code window, IntelliSense, Project Explorer and file operations.
- F5 runs the project in real windows with MsgBox, InputBox and a runtime error dialog.
- Make app: build a standalone .app.
- AI assistant (OpenAI-compatible, Ollama/vLLM) with code and form modes, preview and one-step undo.
