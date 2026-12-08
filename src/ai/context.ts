// Builds the text the AI sees: control type reference, form descriptions and chat messages.
import { SPRITE_NOTES } from './spriteNotes';
import { namedLook, projectSprites } from '../sprite/library';
import { projectEffects, projectMusic } from '../audio/library';
import { parseNotes } from '../audio/notes';
import { projectHasSound, SOUND_NOTES, soundsLikeGame } from './soundNotes';
import { MODEL_NOTE } from './modelNotes';
import type { Expr, ModuleAst, Param, ProcDecl, VarDecl, VBTypeName } from '../lang/ast';
import { fileManagerName, isMac, osName, winPaths } from '../platform';
import { parseModuleLenient } from '../lang/parser';
import { CONTROL_TYPES, FONT_ALIASES, type PropDef } from '../model/controls';
import { absoluteRect, shownInDesign } from '../ide/designerLogic';
import { gameScreen } from '../model/game';
import { MODEL_NAMES } from '../model/models3d';
import { GEN_NOTE, LIBRARY_NOTE, TERRAIN_NOTE } from './modelNotes';
import { formClientTwips, isLine } from '../model/geometry';
import { twipsToPx } from '../model/twips';
import { hasMenuBar, isMenu, shortcutText } from '../model/menus';
import { formObjectName, isMdiChild } from '../model/mdi';
import { listProcedures } from '../model/procedures';
import type { ControlDef, ControlType, FormDef, FontValue, ModuleDef, Project, PropValue } from '../model/types';
import type { TextMessage } from './types';
import { LANGUAGE_REFERENCE } from './langReference';
import { BODY_OMITTED } from './omitted';
import { CODE_SYSTEM_PROMPT, FORM_SYSTEM_PROMPT } from './prompts';

const COMMON = new Set(['left', 'top', 'width', 'height', 'visible', 'enabled', 'tabindex', 'tabstop', 'tag', 'tooltiptext', 'mousepointer', 'mouseicon', 'causesvalidation',
  'dragmode', 'dragicon', 'oledragmode', 'oledropmode']);
const BASE_METHODS = new Set(['move', 'setfocus', 'refresh', 'zorder', 'drag', 'oledrag']);
/** Drag and drop events: one note for all controls (below), not on every line. */
const DRAG_EVENTS = new Set(['Validate', 'DragDrop', 'DragOver', 'OLEDragDrop', 'OLEDragOver', 'OLEStartDrag', 'OLECompleteDrag', 'OLESetData']);

/** The labels of an enum property: the registry's "0 - " numbering and "Justify" dropped, and a library prefix all of them share (ccOrientation, tvw, sld) cut off. */
function enumLabels(values: { value: number; label: string }[]): string[] {
  const labels = values.map(v => v.label.replace(/^-?\d+ - /, '').replace(/ Justify$/, ''));
  if (labels.length < 2 || labels.some(l => /\s/.test(l))) return labels;
  let n = 0;
  while (n < labels[0].length && labels.every(l => l[n] === labels[0][n])) n++;
  while (n > 0 && !labels.every(l => /[A-Z0-9]/.test(l[n] ?? ''))) n--;
  return n >= 2 && !/^\d/.test(labels[0].slice(n)) ? labels.map(l => l.slice(n)) : labels;
}

/** Enum properties of looks and layout written by name only, to keep the system prompt within its budget with the 0.8 controls:
 *  a wrong guess there only changes how a control looks. Alignment, ScrollBars, Style, MultiSelect, Value, the data and
 *  protocol enums ... keep their values (they change what a program does, and Alignment was misread without them). */
const NAME_ONLY_ENUMS = new Set(['align', 'appearance', 'arrows', 'autosize', 'backstyle', 'bevelinner', 'bevelouter', 'borderstyle', 'daylength',
  'drawmode', 'drawstyle', 'scalemode', 'fillstyle', 'floodtype', 'font3d', 'gridcelleffect', 'gridlines', 'linestyle', 'monthlength',
  'negotiateposition', 'orientation', 'scrolling', 'shadowstyle', 'shape', 'shortcut', 'tickstyle']);   // Shortcut: written as text ("Ctrl+O")
/** The Form's BorderStyle keeps its values (a fixed dialog is asked for often; the model guessed numbers without them). */
const FORM_VALUED = new Set(['borderstyle']);

/** "Alignment(0 Left,1 Right,2 Center)": an enum property with its values; other properties by name. */
const propText = (p: PropDef, type: ControlType): string =>
  p.enumValues?.length && (!NAME_ONLY_ENUMS.has(p.name.toLowerCase()) || (type === 'Form' && FORM_VALUED.has(p.name.toLowerCase())))
    ? `${p.name}(${enumLabels(p.enumValues).map((l, i) => `${p.enumValues![i].value} ${l}`).join(',')})` : p.name;

/** The standard events, written as one word each in the control list (the note at the end spells them out). */
const EVENT_GROUPS: [string, string[]][] = [
  ['+focus', ['GotFocus', 'LostFocus']], ['+keys', ['KeyPress', 'KeyDown', 'KeyUp']], ['+mouse', ['MouseDown', 'MouseMove', 'MouseUp']],
];
function eventText(names: string[]): string[] {
  let out = [...names];
  for (const [word, group] of EVENT_GROUPS) {
    if (!group.every(g => out.includes(g))) continue;
    const at = out.indexOf(group[0]);
    out = out.flatMap((n, i) => (i === at ? [word] : group.includes(n) ? [] : [n]));
  }
  return out;
}

/** A whole small GameView program, the shape a model should copy (a test runs it). Not one of the live tasks' games. */
export const GAME_EXAMPLE = `Option Explicit
Dim player As Sprite
Dim score As Long, coinWait As Single, gameOver As Boolean

Private Sub Form_Load()
    Game1.ScreenWidth = 800
    Game1.ScreenHeight = 600
    Set player = Game1.AddSprite("player", "sprite:hero", 400, 300)
    player.Tag = "player"
    coinWait = 1
End Sub

Private Sub Game1_Tick(ByVal DeltaTime As Single)
    Dim c As Sprite
    If gameOver Then Exit Sub
    player.VX = 0
    player.VY = 0
    If Game1.KeyDown(vbKeyLeft) Then player.VX = -250
    If Game1.KeyDown(vbKeyRight) Then player.VX = 250
    If Game1.KeyDown(vbKeyUp) Then player.VY = -250
    If Game1.KeyDown(vbKeyDown) Then player.VY = 250
    If player.VX <> 0 Or player.VY <> 0 Then player.Animate "walk" Else player.Animate "idle"
    If player.Left < 0 Then player.Left = 0
    If player.Right > 800 Then player.Right = 800
    If player.Top < 0 Then player.Top = 0
    If player.Bottom > 600 Then player.Bottom = 600
    coinWait = coinWait - DeltaTime
    If coinWait <= 0 Then
        Set c = Game1.AddSprite("coin", "sprite:coin", 20 + Rnd * 760, 20 + Rnd * 560)
        c.Tag = "coin"
        coinWait = 1
    End If
    For Each c In Game1.Sprites("coin")
        c.Alpha = c.Alpha - DeltaTime / 5
        If c.Alpha <= 0 Then c.Remove
    Next
    Game1.DrawText 10, 10, "Score: " & score, "white", 20
    If Game1.Time > 30 Then
        gameOver = True
        Game1.Stop
        Game1.DrawText 300, 280, "Time is up! Score: " & score, "red", 32
    End If
End Sub

Private Sub Game1_Collision(ByVal A As Object, ByVal B As Object)
    Dim coin As Object
    If A.Tag = "coin" And B.Tag = "player" Then Set coin = A
    If B.Tag = "coin" And A.Tag = "player" Then Set coin = B
    If Not coin Is Nothing Then
        Game1.AddSprite "sparkle", "sprite:spark", coin.X, coin.Y
        coin.Remove
        score = score + 1
    End If
End Sub`;

/** How to program a GameView: sent with the project context when a form has one (not in the system prompt: its budget). Short lines
 *  and one whole example: small local models follow those better than one long paragraph. */
export const GAME_NOTES = [
  'A GameView is VibeBasic\'s 2D game control, the best choice for any game or animation.',
  '- Everything is in pixels: x to the right, y down, angles in degrees clockwise from 3 o\'clock. Never twips: Game1.Width and Height are twips, the game is not.'
    + ' The form description gives the game screen in px. ScreenWidth / ScreenHeight (such as 800 x 600; 0 = that size) choose your own coordinates and the control scales them.',
  '- The control keeps the sprites, moves them by VX, VY, AX, AY and draws them. Never use Cls, Line, PSet, a Timer or a loop for the game,'
    + ' and never add VX or VY to X or Y yourself (gravity is just AY = 900).',
  '- It raises Game1_Tick(ByVal DeltaTime As Single) about 60 times a second from the start (Game1.Start is needed only after Game1.Stop).',
  '- Form_Load creates every sprite that the other procedures use (Set player = Game1.AddSprite(...)) and gives every module-level variable its starting value.',
  '- Game1.Sprites("tag") is the list of those sprites: use it, not arrays or Collections of your own.',
  'Sprites:',
  '- Set s = Game1.AddSprite("name", look, x, y) returns a Sprite (Dim s As Sprite). The look is pixel art such as "sprite:hero" (see Pixel art below: the best'
    + ' choice for players, enemies and items), "rect:40x20:red", "box:32:#ff8800", "circle:16:yellow" (radius 16),'
    + ' "ellipse:40x20:blue", "text:Hi:24:white", an emoji such as "🚀", or a picture file "ship.png" (a sprite sheet: s.SetFrames 32, 32, then s.Animate "0-3", 8).'
    + ' Many sprites may share a name; s.Tag groups them.',
  '- Properties: X, Y (the centre), Left, Top, Right, Bottom, Width, Height, VX, VY (px per second), AX, AY (px per second per second), Speed, Direction, Angle,'
    + ' Spin (degrees per second), Scale, Alpha (0-1), Visible, FlipX, FlipY, Layer (higher in front), Color, Text, Size, Fixed (True: a screen position that ignores the camera, for a score),'
    + ' Name, Tag, Value. Any other property you assign is kept on the sprite (s.Health = 3); assign it before you read it.',
  '- s.Solid = True: other sprites cannot move into it; they stop against it or land on it (floors, platforms, walls). A sprite without VX or VY stays where it is: never make a platform Fixed (Fixed is for a score on the screen and leaves the sprite out of Solid).'
    + ' s.OnGround is True while s stands on a Solid sprite: jump only then. Collision is still raised once when they meet.',
  '- A platformer: the floor and platforms are Solid, the player has AY = 900, Tick sets player.VX = 0 and then -220 or 220 while Left or Right is held,'
    + ' and If Game1.KeyPressed(vbKeySpace) And player.OnGround Then player.VY = -480. Never move the player out of platforms yourself.',
  '- Methods: s.Remove, s.MoveTo x, y, [speed] (then Game1_Arrived(ByVal S As Object)), s.Stop, s.PointTo x, y (or a sprite), s.DistanceTo(x, y), s.AngleTo(x, y),'
    + ' s.Overlaps(other), s.Touching("nameOrTag") (the sprite it touches, or Nothing).',
  'Game1:',
  '- Sprite("name") (the first, or Nothing), Sprites("nameOrTag") (For Each s In Game1.Sprites("rock")), Count("nameOrTag"), Remove "nameOrTag", Clear,'
    + ' Touching(s, "nameOrTag"), SpriteAt(x, y), Nearest("nameOrTag", x, y).',
  '- Keys: KeyDown(vbKeyLeft) (held now), KeyPressed(vbKeySpace) (pressed since the last Tick), KeyReleased. Mouse: MouseX, MouseY, MouseButton,'
    + ' Game1_Click, Game1_MouseDown / MouseUp / MouseMove(Button As Integer, Shift As Integer, X As Single, Y As Single).',
  '- MouseX, MouseY and the X, Y of the mouse events are world positions: the camera (CameraX, CameraY) and Zoom are already applied, so compare them'
    + ' directly with sprite X, Y, SpriteAt or Nearest. Never add CameraX or CameraY to them.',
  '- Drawing on the screen lasts one frame, so call it in Tick every time: DrawText x, y, text, [color], [size], DrawLine x1, y1, x2, y2, [color], [width],'
    + ' DrawRect x, y, w, h, [color], [filled], DrawCircle x, y, radius, [color], [filled]. What is drawn after Game1.Stop stays.'
    + ' Drawing is in screen px and ignores the camera: to draw at a world position use ((x - Game1.CameraX) * Game1.Zoom, (y - Game1.CameraY) * Game1.Zoom).',
  '- Camera: Follow s, CameraX, CameraY (the world position at the left and top edge of the view; setting them scrolls), Zoom, WorldWidth, WorldHeight'
    + ' (camera limits). With no camera code the world is the screen. Also Start, Stop, Running, FPS, Time (seconds), Distance(x1, y1, x2, y2).',
  '- Game1_Collision(ByVal A As Object, ByVal B As Object) is raised once when two sprites start to overlap. A is the older one, so check both, as the example does.',
  '- Colours: "red", "#rrggbb" or RGB(...).',
  SPRITE_NOTES,
  'Example (collect coins for 30 seconds; keep its shape):',
  GAME_EXAMPLE,
].join('\n');

/** A request for a 3D game, in English or Norwegian: a Game3DView by name, a first-person game or shooter, or "3D" with a game word.
 *  Its notes then go along before any form has a Game3DView, and the wizard plans one. */
export const asks3dGame = (text: string): boolean =>
  /\bgame3dview\b|\bfps\b|\bfirst[- ]person\b|\bførsteperson/i.test(text)
  || (/\b(3-?d|three[- ]dimensional|tredimensjonal\w*)\b/i.test(text) && soundsLikeGame(text));

/** A whole small Game3DView program, the shape a model should copy (a test runs it). */
export const GAME3D_EXAMPLE = `Option Explicit
Dim player As Object3D
Dim score As Long, coinWait As Single

Private Sub Form_Load()
    Dim i As Integer, t As Object3D
    Set t = Game3D1.AddObject("ground", "plane:60x60:white", 0, 0, 0)
    t.Texture = "grass"
    t.TextureSize = 4
    t.Solid = True
    For i = 1 To 12
        Set t = Game3D1.AddObject("tree", "cone:1x3:darkgreen", Rnd * 50 - 25, 1.5, Rnd * 50 - 25)
        t.Tag = "wall"
    Next
    Set player = Game3D1.AddObject("player", "cube:1:red", 0, 0.5, 0)
    player.Texture = "crate"
    player.AY = -15
    Game3D1.Follow player, 6, 3
    coinWait = 1
End Sub

Private Sub Game3D1_Tick(ByVal DeltaTime As Single)
    Dim c As Object3D
    player.Speed = 0
    If Game3D1.KeyDown(vbKeyLeft) Then player.Turn -120 * DeltaTime
    If Game3D1.KeyDown(vbKeyRight) Then player.Turn 120 * DeltaTime
    If Game3D1.KeyDown(vbKeyUp) Then player.Speed = 8
    If Game3D1.KeyDown(vbKeyDown) Then player.Speed = -4
    If Game3D1.KeyPressed(vbKeySpace) And player.OnGround Then player.VY = 6
    coinWait = coinWait - DeltaTime
    If coinWait <= 0 Then
        Set c = Game3D1.AddObject("coin", "sprite:coin", Rnd * 40 - 20, 1, Rnd * 40 - 20)
        c.Tag = "coin"
        coinWait = 2
    End If
    Game3D1.DrawText 8, 8, "Score: " & score, "white", 14
End Sub

Private Sub Game3D1_Collision(ByVal A As Object, ByVal B As Object)
    Dim coin As Object
    If A.Tag = "coin" And B = "player" Then Set coin = A
    If B.Tag = "coin" And A = "player" Then Set coin = B
    If Not coin Is Nothing Then
        coin.Remove
        score = score + 1
    End If
End Sub`;

/** A whole small first-person shooter for Game3DView (a test runs it): mouse look, WASD, solid walls, ready-made models, shooting at
 *  the crosshair with ObjectAt. */
export const GAME3D_FPS_EXAMPLE = `Option Explicit
Dim player As Object3D, score As Long, health As Integer

Private Sub Form_Load()
    Dim i As Integer, o As Object3D
    Randomize
    Game3D1.MouseLook = True
    Set o = Game3D1.AddObject("ground", "plane:80x80:white", 0, 0, 0)
    o.Texture = "sand": o.TextureSize = 4
    For i = 1 To 6
        Set o = Game3D1.AddObject("wall", "model:wall", Rnd * 50 - 25, , Rnd * 30)
        o.Yaw = Int(Rnd * 2) * 90
        o.Solid = True
    Next
    Set o = Game3D1.AddObject("barracks", "model:barracks", 15, , 25)
    o.Solid = True
    Game3D1.DefineModel "shop", "main=#c08040; second=#a03020", "box 6 3 5 0 0 0 main", "pyramid 6.6 1.6 5.6 0 3 0 second", _
        "box 1.2 2 0.1 0 0 2.55 #3a2a1a", "box 1.4 1 0.1 -2 1.2 2.55 #9ec7e0", "box 4 0.5 0.1 0 2.5 2.6 white"
    Set o = Game3D1.AddObject("shop", "model:shop", -15, , 25)
    o.Solid = True
    For i = 1 To 5
        Set o = Game3D1.AddObject("enemy" & i, "model:soldier:color=gray", Rnd * 50 - 25, , 20 + Rnd * 15)
        o.Tag = "enemy"
    Next
    Set player = Game3D1.AddObject("player", "box:0.6x1.8x0.6:blue", 0, , -20)
    Game3D1.FirstPerson player
    health = 100
End Sub

Private Sub Game3D1_Tick(ByVal DeltaTime As Single)
    Dim e As Object3D, w As Single, h As Single
    player.Turn Game3D1.MouseDX * 0.2
    player.Pitch = player.Pitch - Game3D1.MouseDY * 0.2
    If player.Pitch > 60 Then player.Pitch = 60
    If player.Pitch < -60 Then player.Pitch = -60
    If Game3D1.KeyDown(vbKeyLeft) Then player.Turn -120 * DeltaTime
    If Game3D1.KeyDown(vbKeyRight) Then player.Turn 120 * DeltaTime
    If Game3D1.KeyDown(vbKeyW) Or Game3D1.KeyDown(vbKeyUp) Then player.Move 6 * DeltaTime
    If Game3D1.KeyDown(vbKeyS) Or Game3D1.KeyDown(vbKeyDown) Then player.Move -4 * DeltaTime
    If Game3D1.KeyDown(vbKeyA) Then player.Strafe -5 * DeltaTime
    If Game3D1.KeyDown(vbKeyD) Then player.Strafe 5 * DeltaTime
    For Each e In Game3D1.Objects("enemy")
        e.PointTo player
        If e.DistanceTo(player) > 3 Then e.Speed = 2 Else e.Speed = 0
    Next
    w = Game3D1.ScreenWidth: h = Game3D1.ScreenHeight
    Game3D1.DrawLine w / 2 - 6, h / 2, w / 2 + 6, h / 2, "white"
    Game3D1.DrawLine w / 2, h / 2 - 6, w / 2, h / 2 + 6, "white"
    Game3D1.DrawText 8, 8, "Score: " & score & "   Health: " & health, "white", 14
End Sub

Private Sub Game3D1_MouseDown(Button As Integer, Shift As Integer, X As Single, Y As Single)
    Dim hit As Object3D
    Set hit = Game3D1.ObjectAt(Game3D1.ScreenWidth / 2, Game3D1.ScreenHeight / 2)
    If Not hit Is Nothing Then
        If hit.Tag = "enemy" Then hit.Remove: score = score + 100
    End If
End Sub

Private Sub Game3D1_Collision(ByVal A As Object, ByVal B As Object)
    If (A.Tag = "enemy" And B = "player") Or (A = "player" And B.Tag = "enemy") Then health = health - 10
End Sub`;

/** How to program a Game3DView: sent with the project context when a form has one (not in the system prompt: its budget). */
export const GAME3D_NOTES = [
  'A Game3DView is VibeBasic\'s 3D game control, drawn like a 1990s console game (low resolution, chunky pixels, fog). Use it for any 3D game.',
  '- Space is in world units (think metres): X to the right, Y up, Z forward. Angles are degrees: Yaw turns right (0 faces +Z, 90 faces +X), Pitch looks up, Roll banks.'
    + ' Never twips. ScreenWidth x ScreenHeight (640 x 480) is the drawing resolution; DrawText and the mouse use those px.',
  '- The control keeps the objects, moves them by VX, VY, VZ, AX, AY, AZ and draws them. Never use Cls, Line, PSet, a Timer or a loop for the game.',
  '- It raises Game3D1_Tick(ByVal DeltaTime As Single) about 60 times a second from the start. Form_Load creates the objects the other procedures use.',
  'Objects:',
  '- Set o = Game3D1.AddObject("name", shape, x, y, z) returns an Object3D (Dim o As Object3D). X, Y, Z is the centre; without Y it stands on the ground (Y = 0).'
    + ' Shapes: "cube:2:red", "box:4x1x2:gray" (W x H x D), "sphere:1:yellow" (radius), "cylinder:0.5x2:blue" (radius x height), "cone:1x3:green",'
    + ' "pyramid:2:orange", "wedge:2x1x3:gray" (slopes down to the front: ramps, roofs), "dome:1:white" (half sphere), "capsule:0.3x1.6:tan" (round ends: limbs, pipes),'
    + ' "bevel:2x1x2:gray" (a box with cut edges), "plane:40x40:green" (flat: the ground, a floor, water), and pictures that always face the camera: "sprite:tree", "sprite:coin" (pixel art, see the sprite notes if given), "@name", "tree.png".',
  `- Ready-made models, one object each (it moves, collides and is picked as one; they stand on the ground and face +Z): ${MODEL_NAMES.map(n => `"model:${n}"`).join(', ')}.`
    + ' Settings: "model:soldier:color=gray", "model:barrel:color=red,size=1.5" (color2= is the second colour). Use them for people, enemies, buildings, vehicles and props:'
    + ' never build those out of many boxes yourself.',
  GEN_NOTE,
  LIBRARY_NOTE,
  TERRAIN_NOTE,
  MODEL_NOTE,
  '- o.Solid = True: other objects cannot move into it; they stop against it or stand on it (walls, buildings, floors, platforms; a Solid ground plane holds objects with gravity).'
    + ' o.OnGround is True while o stands on a Solid object (jump only then). Collision is still raised once when they meet.',
  '- o.Texture = "grass" (also "checker", "bricks", "stone", "wood", "water", "sand", "dirt", "metal", "tiles", "lava", "crate", "asphalt", "concrete"; no other words; "bricks:gray" tints it; or "sprite:..." or a picture file).'
    + ' o.TextureSize = 4 repeats it every 4 units (0: once per face).',
  '- Properties: X, Y, Z, VX, VY, VZ, AX, AY, AZ (gravity: AY = -15), Speed (forward along Yaw), Yaw, Pitch, Roll, Spin (degrees per second of Yaw), Scale,'
    + ' Width, Height, Depth, Bottom, Top, Color, Alpha (0-1), Blend ("half", "add" for fire, light and magic, "subtract" for shadows, "quarter": the see-through modes of the PlayStation), Visible, Glow (not shaded), FlipX, Parent (o.Parent = car: it moves and turns with car; X, Y, Z are then on car),'
    + ' Name, Tag, Value. Any other property you assign is kept (o.Health = 3).',
  '- Methods: o.Remove, o.Move 2 (forward), o.Strafe 1 (right), o.Turn 90, o.PointTo x, y, z (or an object), o.MoveTo x, y, z, [speed] (then Game3D1_Arrived(ByVal O As Object)),'
    + ' o.Stop, o.DistanceTo(x, y, z) (or an object), o.Overlaps(other), o.Touching("nameOrTag"), o.Animate "walk" (a sprite).',
  'Game3D1:',
  '- Object("name"), Objects("nameOrTag") (For Each o In Game3D1.Objects("coin")), Count, Remove "nameOrTag", Clear, Touching(o, "tag"), Nearest("tag", x, y, z), ObjectAt(mouseX, mouseY).',
  '- Camera: Follow o, [distance], [height] (behind o, looking at it: a third-person game), FirstPerson o, [eyeHeight] (a first-person game or shooter: the camera at'
    + ' o\'s eyes, turning with o.Yaw and looking up with o.Pitch; o is not drawn and ObjectAt skips it), or CameraX, CameraY, CameraZ, CameraYaw, CameraPitch, LookAt x, y, z.'
    + ' FieldOfView, ViewDistance, FogStart; BackColor is the sky and fog. SetLight x, y, z, [color], [ambient] (where the light comes from).',
  '- Keys: KeyDown(vbKeyLeft), KeyPressed(vbKeySpace), KeyReleased (WASD: vbKeyW, vbKeyA, vbKeyS, vbKeyD). Mouse: MouseX, MouseY (screen px), Click, MouseDown(Button, Shift, X, Y).',
  '- Looking with the mouse: Game3D1.MouseLook = True (a click holds the pointer, Esc lets it go); MouseDX, MouseDY are the px it moved since the last Tick:'
    + ' player.Turn Game3D1.MouseDX * 0.2, and player.Pitch = player.Pitch - Game3D1.MouseDY * 0.2 (keep Pitch within -60 to 60).',
  '- Shooting at the crosshair: Set hit = Game3D1.ObjectAt(Game3D1.ScreenWidth / 2, Game3D1.ScreenHeight / 2) is the nearest object there (a wall in front stops the shot);'
    + ' check If Not hit Is Nothing, then hit.Tag. Draw the crosshair with two DrawLine calls in Tick.',
  '- Drawing on the screen lasts one frame, so call it in Tick: DrawText x, y, text, [color], [size], DrawRect, DrawLine, DrawCircle (screen px).',
  '- Game3D1_Collision(ByVal A As Object, ByVal B As Object) is raised once when two objects start to overlap (boxes; rotation other than Yaw is ignored). Check both orders.',
  'Example (drive a crate, collect coins; keep its shape):',
  GAME3D_EXAMPLE,
  'Example of a first-person shooter (mouse look, WASD, solid walls, models; keep its shape for any first-person game):',
  GAME3D_FPS_EXAMPLE,
].join('\n');

/** Control types left out of the system prompt (its budget): their members come with their notes, sent only with a project
 *  or request that uses them (SoundFX: the sound notes). */
const NOTES_ONLY: ReadonlySet<ControlType> = new Set<ControlType>(['SoundFX', 'Game3DView']);

/** One line per control type, e.g. "CommandButton: Caption, Default, … | events: Click, … | methods: …". */
export function describeControlTypes(): string {
  const lines: string[] = [];
  for (const td of Object.values(CONTROL_TYPES)) {
    if (NOTES_ONLY.has(td.type)) continue;
    const props = td.props.filter(p => !COMMON.has(p.name.toLowerCase()) && (p.designTime || p.runtime !== 'none') && !(p.name in FONT_ALIASES && !p.designTime)).map(p => propText(p, td.type));
    const methods = td.methods.filter(m => !BASE_METHODS.has(m.name.toLowerCase())).map(m => m.name);
    let line = `${td.type}: ${props.join(', ')}`;
    if (td.events.length) line += ` | events: ${eventText(td.events.map(e => e.name).filter(n => !DRAG_EVENTS.has(n))).join(', ')}`;
    if (methods.length) line += ` | methods: ${methods.join(', ')}`;
    lines.push(line);
  }
  lines.push('All controls also have: Left, Top, Width, Height, Visible, Enabled, TabIndex, Tag and the methods Move, SetFocus, Refresh, ZOrder.'
    + ' Visible controls and the Form have MousePointer (and MouseIcon), Screen.MousePointer too. Those with Font also have FontName, FontSize, FontBold, FontItalic, FontUnderline, FontStrikethru.'
    + ' In code, a control\'s Left, Top, Width, Height and its mouse X, Y are in the ScaleMode of its Form or PictureBox.'
    + ' +focus controls have CausesValidation and Validate(Cancel As Boolean). A & in a Caption: Alt+letter.'
    + ` Drag: DragMode (vbAutomatic, or Ctl.Drag), DragDrop(Source As Control, X, Y), DragOver(Source, X, Y, State); OLEDropMode 1: OLEDragDrop(Data As DataObject, Effect, Button, Shift, X, Y), also ${fileManagerName()} files (Data.Files(1)).`
    + ' In the events, +focus is GotFocus and LostFocus, +keys KeyPress, KeyDown and KeyUp, +mouse MouseDown, MouseMove and MouseUp (VB6 parameters).'
    + ' Exceptions: Shape has no Enabled, TabIndex or SetFocus; Line has X1, Y1, X2, Y2 (twips) instead of Left, Top, Width, Height, and no Enabled, TabIndex, Move or SetFocus.'
    + ' A StatusBar always sits at the bottom of the form, full width (only its Height matters). Its Panels and a TabStrip\'s Tabs are one item per line,'
    + ' fields separated by | : Panels "Text|Key|Width|Alignment(0 left, 1 center, 2 right)", Tabs "Caption|Key". In form-mode props give them as a list, one item per panel or tab: "Tabs":["General","Advanced"].'
    + ' A ListView\'s ColumnHeaders are lines "Text|Key|Width|Alignment(0 left, 1 right, 2 center)"; Nodes, ListItems and the cells of an MSFlexGrid (TextMatrix) are filled by code at run time.'
    + ' A CommonDialog is invisible at run time and has only Left and Top (no Width, Height, Enabled, TabIndex) and no Move, SetFocus, Refresh or ZOrder; code opens it with ShowOpen, ShowSave, ShowColor, ShowFont or ShowPrinter (ShowHelp does not work).'
    + ' Its Filter looks like "Text (*.txt)|*.txt|All (*.*)|*.*".'
    + ' With Flags = cdlOFNAllowMultiselect Or cdlOFNExplorer, FileName is the folder, Chr(0), then the names separated by Chr(0); DefaultExt is added to a ShowSave name.'
    + ' A RichTextBox formats with SelBold, SelColor, SelAlignment ... and reads or writes RTF with TextRTF and SelRTF; LoadFile path[, rtfText] and SaveFile path[, rtfText] use a file; Find(text, [start], [end], [options]) selects the match and returns its position (-1 if none).'
    + (winPaths()
      ? ' DriveListBox, DirListBox and FileListBox show the drives, folders and files: Drive1.Drive is a drive as "c: [label]", Dir1.Path a folder ("C:\\Temp"), File1.Pattern "*.txt;*.bas".'
      : ` DriveListBox, DirListBox and FileListBox show the ${isMac() ? 'Mac\'s ' : ''}volumes, folders and files: Drive1.Drive is the path of a volume ("/" is the ${isMac() ? 'startup disk' : 'root'}), Dir1.Path a folder, File1.Pattern "*.txt;*.bas".`)
    + ' The usual link is Drive1_Change: Dir1.Path = Drive1.Drive, and Dir1_Change: File1.Path = Dir1.Path; File1.FileName is the selected file. The lists are filled asynchronously, so a read of ListCount or List(i) waits for the folder.'
    + ' An SSTab is a container with Tabs tabs (Tab is the current one, 0-based); TabCaption is one caption per line. A control added with "container" set to an SSTab goes on the tab given by "tab" (0-based, default the current tab); Top must leave room for the tabs (TabHeight, 520).'
    + ' A Toolbar sits at the top of the form, full width (Align = 1; only its Height matters); its Buttons are one per line "Caption|Key|Style|Image|ToolTipText"'
    + ' (Style 0 default, 1 check, 2 button group, 3 separator, 4 placeholder, 5 dropdown; Image is an index or key into its ImageList).'
    + ' An ImageList is invisible at run time; its pictures (ListImages) are added by the user in the Properties window or by code (ListImages.Add , "key", LoadPicture(path)),'
    + ' so leave ListImages alone. A Toolbar, TreeView, TabStrip (ImageList) and ListView (Icons, SmallIcons) name an ImageList control by its Name; a TabStrip tab\'s line is "Caption|Key|Image".'
    + ' The dates of a DTPicker and a MonthView (Value, MinDate, MaxDate) are written as text like "2026-10-22" in the form description and in "props"; a Custom Format uses CustomFormat "dd.MM.yyyy" (d M y h H m s t tokens).'
    + ' A MaskedEdit\'s Mask uses # digit, ? letter, A letter or digit, & any character, 9 / C / a optional, \\ escapes, other characters are literals; its Text is the whole display string ("__.__.____"), ClipText has the entries only.'
    + ' Inet and Winsock are invisible at run time (Left, Top, Tag only). Inet: s = Inet1.OpenURL(url) waits and returns the page; Inet1.Execute url, "GET" returns at once and raises StateChanged(State) with icResponseCompleted (then GetChunk(1024, icString) in a loop) or icError.'
    + ' Winsock: a client sets RemoteHost/RemotePort and calls Connect (Connect event, then SendData); a server sets LocalPort, calls Listen and in ConnectionRequest(requestID) calls Close and Accept requestID (or Load a new element of a Winsock control array and Accept there);'
    + ' in DataArrival(bytesTotal) Winsock1.GetData strData reads the text into a variable. Protocol sckUDPProtocol uses Bind and SendData with RemoteHost/RemotePort.'
    + ` MSComm and SysInfo are invisible at run time. MSComm: set CommPort (${winPaths() ? 'n = COMn' : isMac() ? 'n = the n-th /dev/cu.* serial device' : 'n = the n-th serial device'}) or PortName = "${winPaths() ? 'COM3' : isMac() ? '/dev/cu.usbmodem1101' : '/dev/ttyUSB0'}", Settings = "9600,n,8,1", RThreshold = 1, then PortOpen = True;`
    + ' MSComm1.Output = "text" sends; in MSComm1_OnComm check CommEvent = comEvReceive and read s = MSComm1.Input (InputLen 0 = all); PortOpen = False closes. SysInfo1.WorkAreaWidth ... are twips.'
    + ' An ImageCombo lists ComboItems "Text|Key|Image|SelImage|Indentation" (Image is an index or key into the ImageList named by its ImageList property); code: ImageCombo1.ComboItems.Add , "k", "Text", "imgkey".'
    + ' A CoolBar docks at the top (Align = 1) and its Bands are lines "Caption|Key|Image|NewRow(1)|Style|Child|MinWidth|Width"'
    + ' where Child is the Name of a control of the form (its Align must be 0) that the band hosts; its Height follows the rows of bands (HeightChanged(NewHeight)). A FlatScrollBar is like a scroll bar (Orientation 1 is horizontal).'
    + ' An Animation plays a GIF, APNG, WebP or MP4 (no AVI: error 35752): Animation1.Open App.Path & "\\spin.gif", Play [Repeat], [Start], [End] (Repeat -1 = for ever), Stop, Close; events Start, Stop; AutoPlay plays after Open.'
    + ' A Calendar (MSCAL) shows the month of its Value (a date); BeforeUpdate(Cancel).'
    + ' A WebBrowser shows a page with Navigate "https://..."; many sites refuse to be shown inside another page.'
    + ' An MSChart draws a table of RowCount rows x ColumnCount columns (a column is a series, a row a data point; the sample data at first).'
    + ' Code fills it with MSChart1.ChartData = a 2-D array (strings in the first row and column are the labels) or with Row, Column, Data, RowLabel and ColumnLabel (counts from 1); MSChart1.Plot.Axis(VtChAxisIdX).AxisTitle.Text sets an axis title.'
    + ' An MMControl plays a file: FileName = App.Path & "\\x.wav", Command = "Open", then Command = "Play" (Mode mciModePlay 526, mciModeStop 525; Position and Length in ms;'
    + ' Notify = True before a command raises Done(NotifyCode) when it finishes). A MediaPlayer plays FileName; PlayStateChange(OldState, NewState); CurrentPosition and Duration are seconds.'
    + ' An Agent is invisible: Agent1.Characters.Load "Robby" (or "Wizard"), then Set c = Agent1.Characters("Robby"): c.Show, c.Speak "Hi", c.Play "Wave" (Greet, Think, Explain, Congratulate, Surprised, Idle),'
    + ' c.MoveTo x, y and c.GestureAt x, y queue one after the other (pixels in the form); each returns a Request and raises Agent1_RequestComplete(Request).'
    + ' A GameView (VBGAME.OCX) is VibeBasic\'s 2D game control: use it for games or animations (sprites in pixels, a Tick event; its notes come with a project that has one); a Game3DView (VBGAME3D.OCX) is the retro 3D one.'
    + ' A SoundFX (VBSOUND.OCX, invisible) makes sound effects without files, e.g. Sfx1.Play "coin" (its notes come when it is used).'
    + ' CheckBox.Value: 0/1/2, not True; OptionButton.Value: True/False.'
    + ' A Data control (DAO) or an Adodc (ADO) opens a SQLite database file (relative to App.Path, made when missing; no .mdb): Data1.DatabaseName = "people.db",'
    + ' Adodc1.ConnectionString = "Provider=SQLite;Data Source=people.db"; RecordSource is a table name or a SELECT. The recordset opens after Form_Load.'
    + ' TextBox, Label, CheckBox, ComboBox, ListBox, DTPicker and MaskedEdit bind with DataSource (the data control\'s Name) and DataField; their edits are saved when the record changes.'
    + ' Data1.Recordset: MoveFirst/MoveNext/MovePrevious/MoveLast, BOF, EOF, RecordCount, Fields("Name") or rs!Name, AddNew/Edit/Update (ADO: no Edit)/CancelUpdate/Delete, FindFirst "Name = \'x\'" (ADO: Find), Requery;'
    + ' events Data1_Validate(Action, Save) and Data1_Reposition, Adodc1_WillMove and Adodc1_MoveComplete. SQL from code: Data1.Database.Execute "CREATE TABLE IF NOT EXISTS ..."'
    + ' (Data1.Database.OpenRecordset("SELECT ...")) or Adodc1.Recordset.ActiveConnection.Execute sql, or Dim cn As New ADODB.Connection: cn.Open "Data Source=x.db".'
    + ' A DataGrid shows the DataSource\'s records (Columns(0) is the first column: Caption, Width, Value).'
    + ' DataList and DataCombo list the ListField of the RowSource\'s records; BoundText is the BoundColumn of the chosen one, bound to DataSource / DataField.'
    + ' The Sheridan 3D controls: an SSPanel (or SSFrame) is a container like a Frame (BevelOuter 0 none, 1 inset, 2 raised, BevelWidth, Font3D 0-4; FloodType 1 left to right ... 5 circle with FloodPercent makes a progress bar);'
    + ' SSCheck and SSOption have a Boolean Value and Click(Value As Integer); SSRibbon is a toggle button (Value, PictureUp, PictureDn) and ribbons of one container with the same GroupNumber release each other.'
    + ' An MDIForm (events MDIForm_Load ...; AutoShowChildren, ScrollBars) holds only Align controls and invisible ones; forms with MDIChild = True show inside it.'
    + ' MDIForm1.ActiveForm is the active child, MDIForm1.Arrange vbCascade (vbTileHorizontal, vbTileVertical); a top-level menu with WindowList (design time) lists the children; Set f = New Form2: f.Show opens another instance.');
  return lines.join('\n');
}

const same = (a: PropValue, b: PropValue): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`;

function fmtFont(f: FontValue): string {
  return quote(`${f.name} ${f.size}pt${f.bold ? ' Bold' : ''}${f.italic ? ' Italic' : ''}${f.underline ? ' Underline' : ''}`);
}

function fmtValue(v: PropValue): string {
  if (v === null) return 'None';
  if (typeof v === 'string') return quote(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return quote(v.join('|'));
  if ('asset' in v) return '(picture)';
  return fmtFont(v);
}

const nameOf = (c: ControlDef): string => c.index === null ? c.name : `${c.name}(${c.index})`;

function propParts(type: ControlType, props: Record<string, PropValue>, skip: Set<string>): string[] {
  const defs = new Map<string, PropDef>(CONTROL_TYPES[type].props.map(p => [p.name, p]));
  const out: string[] = [];
  for (const pd of CONTROL_TYPES[type].props) {
    if (skip.has(pd.name.toLowerCase()) || !(pd.name in props)) continue;
    const v = props[pd.name];
    // An empty Text is still worth showing: it tells the model the box is blank on purpose.
    if (same(v, pd.default) && pd.name !== 'Text') continue;
    // a SoundFX's Sounds one quoted line each, so its names and recipes do not run together: Sounds=["coin|coin", "boom|explosion"]
    const sounds = type === 'SoundFX' && pd.name === 'Sounds' && Array.isArray(v) ? `[${v.map(l => quote(String(l))).join(', ')}]` : null;
    out.push(`${pd.name}=${sounds ?? (type === 'Menu' && pd.name === 'Shortcut' ? quote(shortcutText(v)) : fmtValue(v))}`);   // Shortcut="Ctrl+O"
  }
  for (const [k, v] of Object.entries(props)) if (!defs.has(k) && !skip.has(k.toLowerCase())) out.push(`${k}=${fmtValue(v)}`);
  return out;
}

/** The size of the ASCII layout map in characters. */
export const MAP_COLS = 48, MAP_ROWS = 16;

/**
 * A coarse ASCII picture of the form's client area (for servers without vision): each control shown in the designer is a box
 * labelled with its name ("+Frame1---+" with "|" sides, or "[Text1--]" when it is one row high); "." is empty form.
 * Containers are drawn before their children, siblings in z-order. Controls invisible at run time and Lines are left out.
 */
export function layoutMap(form: FormDef, cols = MAP_COLS, rows = MAP_ROWS): string {
  const cl = formClientTwips(form.props, hasMenuBar(form.controls));
  const cw = Math.max(1, cl.width) / cols, ch = Math.max(1, cl.height) / rows;
  const grid = Array.from({ length: rows }, () => Array<string>(cols).fill('.'));
  const put = (y: number, x: number, ch_: string) => { if (y >= 0 && y < rows && x >= 0 && x < cols) grid[y][x] = ch_; };
  const order: ControlDef[] = [];
  const visit = (parentId: string | null) => { for (const c of form.controls) if (c.parentId === parentId) { order.push(c); visit(c.id); } };
  visit(null);
  for (const c of order) {
    if (CONTROL_TYPES[c.type].invisibleAtRuntime || isLine(c) || isMenu(c) || !shownInDesign(form, c.id)) continue;
    const r = absoluteRect(form, c.id);
    const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, v));
    const x1 = clamp(Math.floor(r.left / cw), cols), y1 = clamp(Math.floor(r.top / ch), rows);
    const x2 = Math.max(x1, clamp(Math.ceil((r.left + r.width) / cw) - 1, cols)), y2 = Math.max(y1, clamp(Math.ceil((r.top + r.height) / ch) - 1, rows));
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) {
      const edgeY = y === y1 || y === y2, edgeX = x === x1 || x === x2;
      put(y, x, y1 === y2 ? (x === x1 ? '[' : x === x2 ? ']' : '-') : edgeX && edgeY ? '+' : edgeY ? '-' : edgeX ? '|' : ' ');
    }
    const name = nameOf(c);
    const room = x2 - x1 - 1;
    const text = room >= 1 ? name.slice(0, room) : name.slice(0, x2 - x1 + 1);
    for (let i = 0; i < text.length; i++) put(y1, (room >= 1 ? x1 + 1 : x1) + i, text[i]);
  }
  return grid.map(r => r.join('')).join('\n');
}

/**
 * One line for the form, one per control in z-order. Only geometry and non-default properties are listed.
 * With `map`, the ASCII layout map (layoutMap) follows.
 */
export function describeForm(form: FormDef, opts: { map?: boolean } = {}): string {
  const lines: string[] = [];
  const formParts = propParts('Form', form.props, new Set(['left', 'top', 'width', 'height', 'tabindex']));
  for (const k of ['Width', 'Height']) if (k in form.props) formParts.push(`${k}=${fmtValue(form.props[k])}`);
  lines.push([formObjectName(form), form.name, ...formParts].join(' '));
  const byId = new Map(form.controls.map(c => [c.id, c]));
  for (const c of form.controls) {
    const geo = ['Left', 'Top', 'Width', 'Height', 'X1', 'Y1', 'X2', 'Y2'].filter(k => k in c.props).map(k => `${k}=${fmtValue(c.props[k])}`);
    const parent = c.parentId ? byId.get(c.parentId) : undefined;
    const head = [c.type, nameOf(c)];
    if (parent) head.push('in', nameOf(parent));
    if (parent?.type === 'SSTab') head.push('tab', String(c.tab ?? 0));
    const line = [...head, ...geo, ...propParts(c.type, c.props, new Set(['left', 'top', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'tabindex']))];
    if (c.type === 'GameView') line.push(gameScreenText(c));
    lines.push(line.join(' '));
  }
  if (opts.map) {
    const cl = formClientTwips(form.props, hasMenuBar(form.controls));
    lines.push(`Layout map of the client area (${cl.width} x ${cl.height} twips; one character is about ${Math.round(cl.width / MAP_COLS)} x ${Math.round(cl.height / MAP_ROWS)} twips):`, layoutMap(form));
  }
  return lines.join('\n');
}

/** A GameView's coordinates, for the form description: its Width and Height are twips, which models copy into ScreenWidth. */
function gameScreenText(c: ControlDef): string {
  const [w, h] = gameScreen(Number(c.props.ScreenWidth), Number(c.props.ScreenHeight), twipsToPx(Number(c.props.Width) || 0), twipsToPx(Number(c.props.Height) || 0));
  return `(game screen ${Math.round(w)} x ${Math.round(h)} px: sprite positions and ScreenWidth / ScreenHeight are in these pixels, not twips)`;
}

/** "Form1: Command1 (CommandButton), Text1 (TextBox)"; control arrays are listed once. */
function describeFormControls(f: FormDef): string {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const c of f.controls) {
    const k = c.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    items.push(`${c.name} (${c.type})`);
  }
  return `${f.name}${f.mdi ? ' (MDIForm)' : isMdiChild(f) ? ' (MDI child)' : ''}: ${items.length ? items.join(', ') : '(no controls)'}`;
}

/** "Form1: Command1 (CommandButton), Text1 (TextBox)" per form; control arrays are listed once. */
export function describeProjectForms(p: Project): string {
  return p.forms.map(describeFormControls).join('\n');
}

const literal = (e: Expr): string | null =>
  e.kind === 'number' ? String(e.value) : e.kind === 'string' ? quote(e.value) : e.kind === 'bool' ? (e.value ? 'True' : 'False')
    : e.kind === 'unary' && e.op === 'neg' && e.operand.kind === 'number' ? `-${e.operand.value}` : null;
const asType = (t: VBTypeName | undefined): string => t === undefined ? '' : ` As ${typeof t === 'string' ? t : 'userType' in t ? t.userType : t.objectType}`;
const param = (p: Param): string => `${p.paramArray ? 'ParamArray ' : p.optional ? 'Optional ' : ''}${p.byRef || p.paramArray ? '' : 'ByVal '}${p.name}${p.isArray ? '()' : ''}${asType(p.type)}`;
const procWord = (p: ProcDecl): string => (p.property ? `Property ${p.property.charAt(0).toUpperCase()}${p.property.slice(1)}` : p.kind === 'sub' ? 'Sub' : 'Function');
const signature = (p: ProcDecl): string =>
  `Public ${procWord(p)} ${p.name}(${p.params.map(param).join(', ')})${p.kind !== 'function' ? '' : p.returnsArray ? `${asType(p.returnType ?? 'Variant')}()` : asType(p.returnType)}`;
/** "Name As String * 20", "Items As New Collection", "a() As Long". */
const variable = (v: VarDecl): string =>
  `${v.name}${v.isArray ? '()' : ''}${v.isNew && v.type !== undefined ? asType(v.type).replace(' As ', ' As New ') : asType(v.type)}${v.fixedLength !== undefined ? ` * ${v.fixedLength}` : ''}`;

/** The Public items of a module or form, in source order: "Public Function Add(a As Integer) As Integer", "Public Enum Colors (Red, Green)". */
function publicItems(ast: ModuleAst): string[] {
  const items: { line: number; text: string }[] = [];
  const list = (names: string[]) => ` (${names.slice(0, 10).join(', ')}${names.length > 10 ? ', ...' : ''})`;
  for (const t of ast.types) if (t.visibility === 'public') items.push({ line: t.line, text: `Public Type ${t.name}${list(t.fields.map(f => f.name))}` });
  for (const e of ast.enums) if (e.visibility === 'public') items.push({ line: e.line, text: `Public Enum ${e.name}${list(e.members.map(m => m.name))}` });
  for (const c of ast.consts) {
    if (c.scope !== 'public') continue;
    const v = literal(c.value);
    items.push({ line: c.line, text: `Public Const ${c.name}${asType(c.type)}${v === null ? '' : ` = ${v}`}` });
  }
  for (const v of ast.variables) if (v.scope === 'public') items.push({ line: v.line, text: `Public ${variable(v)}` });
  for (const p of ast.procedures) if (p.visibility === 'public') items.push({ line: p.line, text: signature(p) });
  for (const e of ast.events ?? []) items.push({ line: e.line, text: `Public Event ${e.name}(${e.params.map(param).join(', ')})` });
  return items.sort((a, b) => a.line - b.line).map(i => i.text);
}

/** About how long the project symbols section may get. */
export const SYMBOLS_MAX_CHARS = 3000;

/**
 * One line per public item of the project's other modules and forms ("Module1: Public Function Add(a As Integer) As Integer"),
 * nearest first: the standard modules (their Public names are visible everywhere), then the class modules (the members of
 * their objects: "Class1 (class): Public Property Get Count() As Long"), then the other forms, each led by its controls
 * ("Form2: Text1 (TextBox), cmdOK (CommandButton)") unless `formControls` is false. `currentId` (its code is in the
 * message) is skipped. Capped at about `max` characters; the rest is counted in a last line.
 */
export function describeProjectSymbols(p: Project, currentId: string, formControls = true, max = SYMBOLS_MAX_CHARS): string {
  const lines: string[] = [];
  const itemsOf = (code: string, name: string) => { const ast = parseModuleLenient(code, name).ast; return ast ? publicItems(ast) : []; };
  for (const m of p.modules) if (m.id !== currentId && m.kind !== 'class') lines.push(...itemsOf(m.code, m.name).map(t => `${m.name}: ${t}`));
  for (const m of p.modules) {
    if (m.id === currentId || m.kind !== 'class') continue;
    const items = itemsOf(m.code, m.name);
    lines.push(...(items.length ? items : ['(no Public members)']).map(t => `${m.name} (class): ${t}`));
  }
  for (const f of p.forms) {
    if (f.id === currentId) continue;
    if (formControls) lines.push(describeFormControls(f));
    lines.push(...itemsOf(f.code, f.name).map(t => `${f.name}: ${t}`));
  }
  const out: string[] = [];
  let size = 0;
  for (const l of lines) {
    if (size + l.length + 1 > max) { out.push(`(${lines.length - out.length} more not shown)`); break; }
    out.push(l);
    size += l.length + 1;
  }
  return out.join('\n');
}

/** "form Form1", "module Module1", "class module Class1". */
const codeOf = (form: FormDef | undefined, module: ModuleDef | undefined): string =>
  form ? `form ${form.name}` : `${module?.kind === 'class' ? 'class module' : 'module'} ${module?.name ?? ''}`;

function findItem(p: Project, id: string): { form?: FormDef; module?: ModuleDef } {
  const form = p.forms.find(f => f.id === id);
  if (form) return { form };
  return { module: p.modules.find(m => m.id === id) };
}

const LINE_BREAK = /\r\n|\n|\r/;
const mentions = (text: string, name: string): boolean => new RegExp(`(?<![A-Za-z0-9_])${escapeRe(name)}(?![A-Za-z0-9_])`, 'i').test(text);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Without a known context size, code up to this many lines goes to the model unchanged. */
export const DEFAULT_MAX_LINES = 400;
/** The most code characters sent unchanged, whatever the context size. */
export const MAX_CODE_CHARS = 120000;

/** The code budget in characters for a context of `contextTokens` (half of it, at about 3.5 characters per token); undefined when unknown. */
export function codeBudget(contextTokens: number | undefined): number | undefined {
  return contextTokens && contextTokens > 0 ? Math.min(Math.floor(contextTokens * 3.5 * 0.5), MAX_CODE_CHARS) : undefined;
}

/** Marks where codeForPrompt cut code that did not fit the budget even with the bodies omitted. */
export const CODE_CUT = "' ... (code cut to fit the context)";

/**
 * The code as the model should see it. Up to `budgetChars` characters (unknown budget: up to 400 lines) it is unchanged.
 * Above that: everything outside procedures (declarations), the whole current procedure, the whole procedures it calls
 * or the request names (case-insensitive), and only the heading (all its lines) plus `' ... (body omitted)` for the rest.
 * Still too long for the budget (unknown: MAX_CODE_CHARS): the called procedures, then the named ones, lose their bodies
 * too (largest first); then whole lines are cut (CODE_CUT), keeping the current procedure from its start.
 */
export function codeForPrompt(code: string, focus: { procName: string | null; mention: string }, budgetChars?: number): string {
  const lines = code.split(LINE_BREAK);
  if (budgetChars === undefined ? lines.length <= DEFAULT_MAX_LINES : code.length <= budgetChars) return code;
  const budget = budgetChars ?? MAX_CODE_CHARS;
  const procs = listProcedures(code);
  const current = focus.procName ? procs.find(p => p.name.toLowerCase() === focus.procName!.toLowerCase()) : undefined;
  const body = current ? lines.slice(current.line - 1, current.endLine).join('\n') : '';
  const keep = new Set<string>();
  const named = procs.filter(p => p !== current && mentions(focus.mention, p.name));
  const called = procs.filter(p => p !== current && !named.includes(p) && current && mentions(body, p.name));
  for (const p of [current, ...named, ...called]) if (p) keep.add(p.name.toLowerCase());
  let currentAt = 0;   // the current procedure's first line in `out`
  const render = (): string[] => {
    const out: string[] = [];
    let next = 1;
    for (const p of procs) {
      while (next < p.line) out.push(lines[next++ - 1]);
      if (p === current) currentAt = out.length;
      if (keep.has(p.name.toLowerCase())) out.push(...lines.slice(p.line - 1, p.endLine));
      else {
        let head = p.line;   // a continued header is shown whole
        while (head < p.endLine && /\s_\s*$/.test(lines[head - 1])) head++;
        out.push(...lines.slice(p.line - 1, head), BODY_OMITTED);
      }
      next = p.endLine + 1;
    }
    while (next <= lines.length) out.push(lines[next++ - 1]);
    return out;
  };
  let out = render();
  const size = (ls: string[]): number => ls.reduce((n, l) => n + l.length + 1, 0) - 1;
  const bySize = (ps: typeof procs) => [...ps].sort((a, b) => (b.endLine - b.line) - (a.endLine - a.line));
  for (const p of [...bySize(called), ...bySize(named)]) {
    if (size(out) <= budget) break;
    keep.delete(p.name.toLowerCase());
    out = render();
  }
  return size(out) <= budget ? out.join('\n') : cutToFit(out, current ? currentAt : 0, budget);
}

/** Whole lines of `out` within `budget` characters: from line `from` on, then the lines before it, with CODE_CUT where cut. */
function cutToFit(out: string[], from: number, budget: number): string {
  let room = budget - 2 * (CODE_CUT.length + 1);
  let end = from;
  while (end < out.length && out[end].length + 1 <= room) room -= out[end++].length + 1;
  if (end === from && from < out.length) {   // not even its first line fits whole
    const first = out[from].slice(0, Math.max(0, room - 1));
    room -= first.length + 1;
    end++;
    out = [...out.slice(0, from), first, ...out.slice(end)];
  }
  let start = from;
  if (end >= out.length) while (start > 0 && out[start - 1].length + 1 <= room) room -= out[--start].length + 1;
  return [...(start > 0 ? [CODE_CUT] : []), ...out.slice(start, end), ...(end < out.length ? [CODE_CUT] : [])].join('\n');
}

/** What a request may know besides the project: the server's context size and (code mode) the selected text. */
export interface RequestOptions { contextTokens?: number; selection?: string | null;
  /** Sound effects were asked for: the SoundFX notes go with the request even when no form has a SoundFX yet. */
  sound?: boolean;
  /** Pixel-art sprites were asked for: the GameView notes (they hold the sprite looks) go with the request even when no form has a GameView yet. */
  game?: boolean;
  /** A 3D game was asked for (asks3dGame): the Game3DView notes go with the request even when no form has a Game3DView yet, and asked-for
   *  sprites bring only the sprite notes, not the 2D GameView notes. */
  game3d?: boolean;
  /** A fix request: the values of the failing line's operands in the stopped frame ("Text1.Text = \"twelve\""). */
  lineValues?: string[] }

let codeSystem: string | undefined, formSystem: string | undefined;
/** The system prompts, built once: byte-identical for every request (the server's prefix cache). */
/** The prompt names the system the app runs on (the constants say macOS). */
const forOs = (prompt: string): string => prompt.replace('a Visual Basic 6 clone for macOS', `a Visual Basic 6 clone for ${osName()}`);
const codeSystemPrompt = (): string => codeSystem ??= `${forOs(CODE_SYSTEM_PROMPT)}${describeControlTypes()}\n${LANGUAGE_REFERENCE}`;
const formSystemPrompt = (): string => formSystem ??= `${forOs(FORM_SYSTEM_PROMPT)}${describeControlTypes()}\n${LANGUAGE_REFERENCE}`;

/** The form description (or, for a module, the project's forms) followed by the project symbols, when there are any. */
function projectContext(p: Project, itemId: string, form: FormDef | undefined, map = false, sound = false, gameAsked = false, game3dAsked = false): string {
  const head = form ? `Form description:\n${describeForm(form, { map })}` : `Forms in the project:\n${describeProjectForms(p)}`;
  const symbols = describeProjectSymbols(p, itemId, !!form);
  const has2d = p.forms.some(f => f.controls.some(c => c.type === 'GameView'));
  const has3d = game3dAsked || p.forms.some(f => f.controls.some(c => c.type === 'Game3DView'));
  // sprites asked for in a 3D game: the sprite looks without the 2D control's notes, which would lead the model to a GameView
  const game = has2d || (gameAsked && !has3d) ? `\n\nGameView notes:\n${GAME_NOTES}` : gameAsked ? `\n\nSprite notes:\n${SPRITE_NOTES}` : '';
  const game3d = has3d ? `

Game3DView notes:
${GAME3D_NOTES}` : '';
  const notes = sound || projectHasSound(p) ? `\n\nSoundFX notes:\n${SOUND_NOTES}` : '';
  return (symbols ? `${head}\n\nProject symbols (other modules and forms):\n${symbols}` : head) + game + game3d + spritesText(p) + soundsText(p) + notes;
}

/** The project's named sprites for the request (none: nothing). */
export function spritesText(p: Project): string {
  const list = projectSprites(p);
  if (!list.length) return '';
  return '\n\nProject sprites (made in the Sprite Designer and kept in the project). Use one by giving "@name" as the look, such as'
    + ` Game1.AddSprite("${list[0][0]}", "@${list[0][0]}", 400, 300). When the request names one (@name), use exactly that look. Never write out`
    + ' its look instead: the user edits it in the designer.\n'
    + list.map(([n, look]) => `- @${n}: ${look}`).join('\n');
}

/** A short account of a piece of music for the AI: the song, or its voices, length and instruments (not its notes). */
function musicSummary(text: string): string {
  const song = /^\s*song\s*:\s*(\w+)/i.exec(text);
  if (song) return `the ready-made song ${song[1].toLowerCase()}`;
  const s = parseNotes(text).song;
  if (!s) return 'music (its notes have a mistake)';
  const voices = new Set(s.notes.map(n => n.voice ?? 0)).size;
  const ins = [...new Set(s.notes.map(n => n.instrument ?? (n.drum ? 'drums' : null)).filter(Boolean))];
  return `music, ${voices} ${voices === 1 ? 'voice' : 'voices'}, ${s.length.toFixed(1)} s${ins.length ? ` (${ins.join(', ')})` : ''}`;
}

/** The project's named sounds and music for the request (none: nothing). */
export function soundsText(p: Project): string {
  const effects = projectEffects(p), music = projectMusic(p);
  if (!effects.length && !music.length) return '';
  const rule = 'Play one with "@name" on a SoundFX (add Sfx1 to the form if it has none): Sfx1.Play "@name" for a sound,'
    + ' Sfx1.PlayNotes "@name", 40, True for background music (True loops it). Use these where they fit before making new sounds.'
    + ' When the request names one (@name), use exactly that one. Never copy its recipe or notes: the user edits it in the Sound Designer.';
  return `\n\nProject sounds and music (made in the Sound Designer and kept in the project). ${rule}`
    + (effects.length ? `\nProject sounds:\n${effects.map(([n, t]) => `- @${n}: ${t.length > 80 ? `${t.slice(0, 77)}...` : t}`).join('\n')}` : '')
    + (music.length ? `\nProject music:\n${music.map(([n, t]) => `- @${n}: ${musicSummary(t)}`).join('\n')}` : '');
}

/** Whether a request names one of the project's sprites ("use @player for the hero"). */
export function namesSprite(p: Project, request: string): boolean {
  return [...request.matchAll(/@([A-Za-z][A-Za-z0-9_]*)/g)].some(m => namedLook(p.sprites, m[1]) !== undefined);
}

export function buildCodeRequest(p: Project, itemId: string, cursorLine: number, userPrompt: string, opts: RequestOptions = {}): TextMessage[] {
  const { form, module } = findItem(p, itemId);
  const code = (form ?? module)?.code ?? '';
  const proc = listProcedures(code).find(pr => cursorLine >= pr.line && cursorLine <= pr.endLine);
  const parts = [
    projectContext(p, itemId, form, false, opts.sound, opts.game, opts.game3d),
    `Code of ${codeOf(form, module)}:\n${codeForPrompt(code, { procName: proc?.name ?? null, mention: userPrompt }, codeBudget(opts.contextTokens))}`,
  ];
  if (opts.selection?.trim()) {
    parts.push(`Selected code (the request is about this):\n${opts.selection}\n`
      + 'Answer with the whole procedure, or with only the new code for the selected lines (no Sub line).');
  }
  parts.push(`Current procedure: ${proc?.name ?? '(none)'}`, `Request: ${userPrompt}`);
  return [{ role: 'system', content: codeSystemPrompt() }, { role: 'user', content: parts.join('\n\n') }];
}

export interface FixError { number: number; description: string; compile: boolean; line: number; procName: string | null }

/**
 * The simple operands of a line of VB code: names and `a.b.c` chains that are not called or indexed (no `(` after them), outside
 * strings and the comment, in order, each once. Evaluated in the stopped frame without side effects (ProgramDebugger.dataTip),
 * they become "Values on the failing line" in the fix request. Keywords and function names are among them; dataTip drops them.
 */
export function lineOperands(line: string, max = 8): string[] {
  let code = '', inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inString) { if (c === '"') { if (line[i + 1] === '"') i++; else { inString = false; code += '""'; } } continue; }
    if (c === '"') { inString = true; continue; }
    if (c === "'") break;
    code += c;
  }
  if (/^\s*Rem\b/i.test(code)) return [];
  const out: string[] = [];
  for (const m of code.matchAll(/(?<![\w.!#&])([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)(?![\w$%&!#@])(\s*\()?/g)) {
    if (m[2] || out.includes(m[1])) continue;
    out.push(m[1]);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Debugging with AI: the code-mode system prompt; in the user message the form description, the code (the procedure
 * with the error and its callers in full), the error, the line and the variable values, then `Fix the error.`
 */
export function buildFixRequest(p: Project, itemId: string, err: FixError, vars: { name: string; value: string }[], opts: RequestOptions = {}): TextMessage[] {
  const { form, module } = findItem(p, itemId);
  const code = (form ?? module)?.code ?? '';
  const lines = code.split(LINE_BREAK);
  const procs = listProcedures(code);
  const proc = err.procName ? procs.find(pr => pr.name.toLowerCase() === err.procName!.toLowerCase()) : undefined;
  // the callers of the failing procedure: named in `mention`, so codeForPrompt keeps them whole
  const callers = proc ? procs.filter(pr => pr !== proc && mentions(lines.slice(pr.line, pr.endLine).join('\n'), proc.name)).map(pr => pr.name) : [];
  const what = err.compile ? `Compile error: ${err.description}` : `Run-time error ${err.number}: ${err.description}`;
  const lineText = (lines[err.line - 1] ?? '').trim();
  const parts = [
    projectContext(p, itemId, form, false, opts.sound, opts.game, opts.game3d),
    `Code of ${codeOf(form, module)}:\n${codeForPrompt(code, { procName: proc?.name ?? null, mention: callers.join(' ') }, codeBudget(opts.contextTokens))}`,
    `Error: ${what}`,
    `Line ${err.line} in ${proc?.name ?? '(declarations)'}: ${lineText}`,
  ];
  if (!err.compile) parts.push(`Variable values:\n${vars.length ? vars.map(v => `${v.name} = ${v.value}`).join('\n') : '(none)'}`);
  if (!err.compile && opts.lineValues?.length) parts.push(`Values on the failing line: ${opts.lineValues.join(', ')}`);
  parts.push(err.compile ? 'Fix the error.'
    : 'Fix the error. Handle the actual values that cause it (check or convert them, or tell the user); do not hide the error by setting a variable to a dummy value or by dropping the statement.');
  return [{ role: 'system', content: codeSystemPrompt() }, { role: 'user', content: parts.join('\n\n') }];
}

export function buildFormRequest(p: Project, formId: string, userPrompt: string, opts: RequestOptions = {}): TextMessage[] {
  const form = p.forms.find(f => f.id === formId);
  if (!form) throw new Error(`Unknown form ${formId}`);
  const user = `${projectContext(p, formId, form, true, opts.sound, opts.game, opts.game3d)}\n\nForm code${form.code.trim() ? ' (in your "code", give only the procedures you add or change; the rest stays as it is)' : ''}:\n${codeForPrompt(form.code, { procName: null, mention: userPrompt }, codeBudget(opts.contextTokens))}\n\nRequest: ${userPrompt}`;
  return [{ role: 'system', content: formSystemPrompt() }, { role: 'user', content: user }];
}

export { stripThinking } from './clean';
export { CODE_SYSTEM_PROMPT, FORM_SYSTEM_PROMPT } from './prompts';
