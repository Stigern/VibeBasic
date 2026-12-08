// The IntelliSense catalogue of control members: the run-time properties, methods and events of each control type, taken from the
// control registry (src/model/controls.ts) so they cannot drift from it, with an explanation of each. Property explanations are
// the Properties window's (propertyInfo.ts); the methods' and events' are here, one for each name unless a type overrides it.

import { CONTROL_TYPES } from '../../../model/controls';
import type { ControlType } from '../../../model/types';
import { describeProperty } from '../../propertyInfo';
import { STATEMENTS } from './statements';
import type { Entry, Param } from './types';

/** Writes `Name: explanation` lines (or `Type.Name: explanation` for one type's own) as a lookup table. */
function table(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of text.trim().split('\n')) {
    const i = line.indexOf(': ');
    if (i < 0) throw new Error(`Bad catalogue line: ${line}`);
    m.set(line.slice(0, i), line.slice(i + 2));
  }
  return m;
}

const METHOD_INFO = table(`
Show: Shows the form; vbModal waits until the form is closed.
Hide: Hides the form without unloading it.
Refresh: Repaints the object.
Move: Moves the object, and changes its size if you give Width and Height.
PrintForm: Prints the form on the default printer.
ValidateControls: Fires the Validate event of the control that has the focus.
Cls: Clears what was drawn or printed on the object.
Point: Gives back the colour of the pixel at X and Y.
PaintPicture: Draws a picture, or part of one, on the object.
ScaleX: Converts a width from one unit of measure to another.
ScaleY: Converts a height from one unit of measure to another.
TextWidth: Gives back how wide the text is in the object's font.
TextHeight: Gives back how tall the text is in the object's font.
PopupMenu: Shows a menu of the form as a pop-up where the mouse is.
SetFocus: Gives the focus to the object.
ZOrder: Brings the object to the front or sends it to the back.
Drag: Starts, ends or cancels dragging the control.
OLEDrag: Starts an OLE drag from the control.
AddItem: Adds an item to the list, at the end or at an index.
RemoveItem: Removes the item at an index.
Clear: Removes all the items.
ShowOpen: Shows the Open dialog.
ShowSave: Shows the Save As dialog.
ShowColor: Shows the Color dialog.
ShowFont: Shows the Font dialog.
ShowPrinter: Shows the Print dialog.
LoadFile: Loads a file into the control.
SaveFile: Saves the contents to a file.
Find: Looks for text and gives back where it starts, or -1.
Span: Selects the characters that are in the set, from the current position.
UpTo: Selects up to the first character that is in the set.
GetLineFromChar: Gives back the number of the line a character is on.
Open: Opens the file, address or device.
Play: Starts playing.
Stop: Stops.
Close: Closes the connection, port or device.
Navigate: Opens a web address in the control.
Navigate2: Opens a web address in the control.
GoBack: Goes back to the previous page.
GoForward: Goes forward to the next page.
GoHome: Goes to the home page.
OpenURL: Gets the contents of a web address.
Execute: Sends a request, such as GET or POST, to the server.
GetChunk: Gives back the next part of the answer from the server.
GetHeader: Gives back a header of the server's answer.
Cancel: Cancels the request that is running.
Accept: Accepts a request to connect.
Bind: Sets the port and address this computer uses.
Connect: Connects to the other computer.
GetData: Reads the data that has arrived.
Listen: Waits for another computer to connect.
PeekData: Looks at the data that has arrived without removing it.
SendData: Sends data to the other computer.
UpdateControls: Shows the current record in the bound controls again.
UpdateRecord: Saves what the bound controls hold to the current record.
ReBind: Binds the controls to the data source again.
ReFill: Reads the list from the data source again.
Pause: Pauses playing.
NextDay: Goes to the next day.
NextWeek: Goes to the next week.
NextMonth: Goes to the next month.
NextYear: Goes to the next year.
PreviousDay: Goes to the previous day.
PreviousWeek: Goes to the previous week.
PreviousMonth: Goes to the previous month.
PreviousYear: Goes to the previous year.
Today: Goes to today's date.
GameView.AddSprite: Adds a sprite (a shape, emoji, text, picture or pixel art such as "sprite:alien") and returns it.
GameView.Sprite: Returns the first sprite with this name or tag, or Nothing.
GameView.Sprites: Returns an array of the sprites with this name or tag (all without one).
GameView.Count: Returns how many sprites have this name or tag (all without one).
GameView.Remove: Removes a sprite, or every sprite with this name or tag.
GameView.Clear: Removes every sprite.
GameView.Touching: Returns a sprite that touches this one (of a name or tag), or Nothing.
GameView.SpriteAt: Returns the top sprite at a point of the world, or Nothing.
GameView.Nearest: Returns the sprite of a name or tag nearest to a point, or Nothing.
GameView.KeyDown: Returns whether a key is held down now.
GameView.KeyPressed: Returns whether a key went down since the last Tick.
GameView.KeyReleased: Returns whether a key was let go since the last Tick.
GameView.Follow: Keeps a sprite in the middle of the view (Nothing: stops).
GameView.DrawText: Draws text on the screen for one frame.
GameView.DrawLine: Draws a line on the screen for one frame.
GameView.DrawRect: Draws a rectangle on the screen for one frame.
GameView.DrawCircle: Draws a circle on the screen for one frame.
GameView.Distance: Returns the distance between two points.
GameView.Start: Starts the game (Tick events, movement and collisions).
GameView.Stop: Stops the game.
GameView.SaveSprite: Writes a sprite look such as "sprite:ship" to a PNG file: every frame, left to right.
GameView.LoadSprite: Returns one frame of a sprite look such as "sprite:tree" as a Picture, for a PictureBox or an Image.
Game3DView.AddObject: Adds a 3D object, such as "cube:2:red", "sprite:tree" or "model:soldier", and returns it.
Game3DView.DefineModel: Designs a model from parts such as "box 6 3 5 0 0 0 main"; add it as "model:name".
Game3DView.Object: Returns the first object with this name or tag, or Nothing.
Game3DView.Objects: Returns an array of the objects with this name or tag (all without one).
Game3DView.Count: Returns how many objects have this name or tag (all without one).
Game3DView.Remove: Removes an object, or every object with this name or tag.
Game3DView.Clear: Removes every object.
Game3DView.Touching: Returns an object that touches this one (of a name or tag), or Nothing.
Game3DView.ObjectAt: Returns the nearest object under a point of the screen, or Nothing.
Game3DView.GroundAt: Returns the height of the terrain at X, Z (0 where there is no terrain).
Game3DView.Nearest: Returns the object of a name or tag nearest to a point, or Nothing.
Game3DView.KeyDown: Returns whether a key is held down now.
Game3DView.KeyPressed: Returns whether a key went down since the last Tick.
Game3DView.KeyReleased: Returns whether a key was let go since the last Tick.
Game3DView.Follow: Keeps the camera behind an object, looking at it (Nothing: stops).
Game3DView.FirstPerson: Puts the camera at an object's eyes, turning with its Yaw and Pitch (Nothing: stops).
Game3DView.LookAt: Turns the camera to look at a point or an object.
Game3DView.SetLight: Sets the direction the light comes from, its colour and how bright the shadows are (0 to 100).
Game3DView.DrawText: Draws text on the screen for one frame.
Game3DView.DrawLine: Draws a line on the screen for one frame.
Game3DView.DrawRect: Draws a rectangle on the screen for one frame.
Game3DView.DrawCircle: Draws a circle on the screen for one frame.
Game3DView.Distance: Returns the distance between two points in 3D.
Game3DView.Start: Starts the game (Tick events, movement and collisions).
Game3DView.Stop: Stops the game.
SoundFX.Play: Plays a sound: a name from Sounds or a recipe such as "coin" or "laser:pitch=1.5".
SoundFX.PlayLoop: Plays a sound over and over until Stop is called with its name.
SoundFX.PlayNotes: Plays music written as notes, such as "T140 L8 CDEC"; Loop True repeats it until Stop "music".
SoundFX.Stop: Stops a sound by its name or recipe, or every sound without one.
SoundFX.IsPlaying: Returns whether this sound (or any sound without one) is playing.
SoundFX.Define: Adds or changes a named sound: Define "boom", "explosion:length=1".
SoundFX.SaveWav: Writes a sound to a WAV file.
`);

const EVENT_INFO = table(`
Load: Happens once when the form is loaded, before it is shown.
Unload: Happens when the form is closing; set Cancel to 1 to keep it open.
QueryUnload: Happens first when the form is closing, and tells why; set Cancel to 1 to keep it open.
Activate: Happens when the form becomes the active window.
Deactivate: Happens when another window becomes active.
Resize: Happens when the size of the form or control changes.
Initialize: Happens when the form is created, before Load.
Paint: Happens when the object has to be drawn again.
Click: Happens when the user clicks the object.
DblClick: Happens when the user double-clicks the object.
GotFocus: Happens when the object gets the focus.
LostFocus: Happens when the object loses the focus.
KeyPress: Happens when a character key is pressed; KeyAscii is its code (set it to 0 to drop the key).
KeyDown: Happens when any key goes down; KeyCode says which.
KeyUp: Happens when any key goes up; KeyCode says which.
MouseDown: Happens when a mouse button goes down.
MouseMove: Happens when the mouse moves over the object.
MouseUp: Happens when a mouse button goes up.
DragDrop: Happens when a dragged control is dropped on the object.
DragOver: Happens while a dragged control is over the object.
OLEDragDrop: Happens when data from an OLE drag is dropped on the object.
OLEDragOver: Happens while data from an OLE drag is over the object.
OLEStartDrag: Happens when an OLE drag starts, so you can supply the data.
OLECompleteDrag: Happens when an OLE drag ends.
OLESetData: Happens when the target of an OLE drag asks for the data in one format.
Validate: Happens before the focus moves to a control that validates; set Cancel to True to stay.
Change: Happens when the contents or the value changes.
Scroll: Happens while the scroll box is dragged.
DropDown: Happens when the list drops down.
Timer: Happens each time the Interval has passed.
UpClick: Happens when the up arrow is clicked.
DownClick: Happens when the down arrow is clicked.
PanelClick: Happens when the user clicks a panel.
NodeClick: Happens when the user clicks a node.
Expand: Happens when a node is expanded.
Collapse: Happens when a node is collapsed.
ItemClick: Happens when the user clicks an item.
ColumnClick: Happens when the user clicks a column header.
RowColChange: Happens when the current cell changes.
SelChange: Happens when the selection changes.
PathChange: Happens when the path changes.
PatternChange: Happens when the pattern changes.
ButtonClick: Happens when the user clicks a button.
Dropdown: Happens when the list drops down.
HeightChanged: Happens when the height changes.
CloseUp: Happens when the drop-down calendar closes.
DateClick: Happens when the user clicks a date.
DateDblClick: Happens when the user double-clicks a date.
Start: Happens when the animation starts.
Stop: Happens when the animation stops.
ValidationError: Happens when the text does not fit the mask.
BeforeNavigate2: Happens before a page is opened; set Cancel to True to stop it.
NavigateComplete2: Happens when a page has been opened.
DocumentComplete: Happens when a page has loaded completely.
TitleChange: Happens when the title of the page changes.
StatusTextChange: Happens when the status text changes.
StateChanged: Happens when the state of the request changes.
Close: Happens when the other computer closes the connection.
Connect: Happens when the connection is made.
ConnectionRequest: Happens when another computer asks to connect.
DataArrival: Happens when data has arrived; bytesTotal says how much.
Error: Happens when an error occurs.
SendComplete: Happens when sending has finished.
SendProgress: Happens while data is being sent.
OnComm: Happens when something happens on the port, or when data arrives.
ConfigChangeCancelled: Happens when a change of the hardware configuration was cancelled.
ConfigChanged: Happens when the hardware configuration has changed.
DeviceArrival: Happens when a device is added.
DeviceOtherEvent: Happens when a device sends some other message.
DeviceQueryRemove: Happens when a device is about to be removed; set Cancel to True to refuse.
DeviceQueryRemoveFailed: Happens when removing a device was refused.
DeviceRemoveComplete: Happens when a device has been removed.
DeviceRemovePending: Happens when a device is about to be removed.
DevModeChanged: Happens when the device settings change.
DisplayChanged: Happens when the screen settings change.
PowerQuerySuspend: Happens when the computer is about to sleep; set Cancel to True to refuse.
PowerResume: Happens when the computer wakes up.
PowerStatusChanged: Happens when the power status changes.
PowerSuspend: Happens when the computer goes to sleep.
QueryChangeConfig: Happens when the hardware configuration is about to change; set Cancel to True to refuse.
SettingChanged: Happens when a system setting changes.
SysColorsChanged: Happens when the system colours change.
TimeChanged: Happens when the system time changes.
Reposition: Happens after the current record has changed.
WillMove: Happens before the current record changes.
MoveComplete: Happens after the current record has changed.
AfterColUpdate: Happens after the data of a column was changed.
BeforeColUpdate: Happens before the data of a column is changed; set Cancel to stop it.
BeforeUpdate: Happens before a record is saved; set Cancel to stop it.
AfterUpdate: Happens after a record was saved.
AfterInsert: Happens after a new record was saved.
BeforeDelete: Happens before a record is deleted; set Cancel to stop it.
AfterDelete: Happens after a record was deleted.
HeadClick: Happens when the user clicks a column heading.
PointSelected: Happens when the user clicks a data point.
PrevClick: Happens when the Prev button is clicked.
PrevCompleted: Happens when the Prev command has finished.
NextClick: Happens when the Next button is clicked.
NextCompleted: Happens when the Next command has finished.
PlayClick: Happens when the Play button is clicked.
PlayCompleted: Happens when the Play command has finished.
PauseClick: Happens when the Pause button is clicked.
PauseCompleted: Happens when the Pause command has finished.
BackClick: Happens when the Back button is clicked.
BackCompleted: Happens when the Back command has finished.
StepClick: Happens when the Step button is clicked.
StepCompleted: Happens when the Step command has finished.
StopClick: Happens when the Stop button is clicked.
StopCompleted: Happens when the Stop command has finished.
RecordClick: Happens when the Record button is clicked.
RecordCompleted: Happens when the Record command has finished.
EjectClick: Happens when the Eject button is clicked.
EjectCompleted: Happens when the Eject command has finished.
Done: Happens when a command that asked to be notified has finished.
StatusUpdate: Happens each UpdateInterval while the device is working.
PlayStateChange: Happens when the clip starts, stops or pauses.
EndOfStream: Happens when the clip reaches its end.
PositionChange: Happens when the position in the clip changes.
DragStart: Happens when the user starts dragging the character.
DragComplete: Happens when the user drops the character.
RequestStart: Happens when a request to the agent starts.
RequestComplete: Happens when a request to the agent has finished.
Show: Happens when the character is shown.
Hide: Happens when the character is hidden.
Move: Happens when the character is moved.
BalloonShow: Happens when the character's balloon is shown.
BalloonHide: Happens when the character's balloon is hidden.
NewMonth: Happens when the user chooses another month.
NewYear: Happens when the user chooses another year.
GameView.Tick: Happens every frame of the game; DeltaTime is the seconds since the last one.
GameView.Collision: Happens when two sprites start to overlap.
SoundFX.Done: Happens when a sound has finished playing; Name is its name or recipe.
GameView.Arrived: Happens when a sprite reaches the place MoveTo sent it to.
GameView.KeyDown: Happens when a key is pressed anywhere in the window.
Game3DView.Tick: Happens every frame of the game; DeltaTime is the seconds since the last one.
Game3DView.Collision: Happens when two objects start to overlap.
Game3DView.Arrived: Happens when an object reaches the place MoveTo sent it to.
Game3DView.KeyDown: Happens when a key is pressed anywhere in the window.
Game3DView.KeyUp: Happens when a key is let go anywhere in the window.
GameView.KeyUp: Happens when a key is let go anywhere in the window.
`);

/** One argument as a method or event writes it: `[Top]`, `Left As Single`, `ByVal Node As MSComctlLib.Node`. */
function parseParam(text: string): Param {
  let s = text.trim();
  const optional = s.startsWith('[') && s.endsWith(']');
  if (optional) s = s.slice(1, -1).trim();
  const m = /^(?:ByVal\s+)?(\w+)(?:\s+As\s+([\w.]+))?$/.exec(s);
  if (!m) throw new Error(`Cannot read the parameter: ${text}`);
  const p: Param = { name: m[1] };
  if (m[2]) p.type = m[2];
  if (optional) p.optional = true;
  return p;
}

/** The parameter list of a `MethodDef` or `EventDef` (`"Left As Single, [Top], [Width]"`). */
export function parseParams(text: string): Param[] {
  return text.trim() ? text.split(',').map(parseParam) : [];
}

/** Method arguments that take constants of a group (Task 2), by method then argument name. */
const METHOD_CONSTANTS: Record<string, Record<string, string>> = {
  Show: { Modal: 'form-show' }, Drag: { Action: 'drag-action' }, PopupMenu: { Flags: 'popup-menu' }, PaintPicture: { Opcode: 'paint-picture' },
  ScaleX: { FromScale: 'scale-mode', ToScale: 'scale-mode' }, ScaleY: { FromScale: 'scale-mode', ToScale: 'scale-mode' },
  Navigate: { Flags: 'webbrowser-nav' }, LoadFile: { FileType: 'rtf' }, SaveFile: { FileType: 'rtf' }, Find: { Options: 'rtf' },
  OpenURL: { DataType: 'inet' }, GetChunk: { DataType: 'inet' },
};

/** Event arguments that take constants, by event then argument name (only a whole number argument: a Toolbar's Button is an object). */
const EVENT_CONSTANTS: Record<string, Record<string, string>> = {
  KeyDown: { KeyCode: 'key-code', Shift: 'shift-mask' }, KeyUp: { KeyCode: 'key-code', Shift: 'shift-mask' },
  MouseDown: { Button: 'mouse-button', Shift: 'shift-mask' }, MouseMove: { Button: 'mouse-button', Shift: 'shift-mask' },
  MouseUp: { Button: 'mouse-button', Shift: 'shift-mask' }, QueryUnload: { UnloadMode: 'unload-mode' }, DragOver: { State: 'drag-state' },
  OLEDragDrop: { Effect: 'drop-effect', Button: 'mouse-button', Shift: 'shift-mask' },
  OLEDragOver: { Effect: 'drop-effect', Button: 'mouse-button', Shift: 'shift-mask', State: 'drag-state' },
  OLECompleteDrag: { Effect: 'drop-effect' },
};

const WHOLE = new Set(['Integer', 'Long']);

function withConstants(params: Param[], groups: Record<string, string> | undefined): Param[] {
  if (!groups) return params;
  return params.map(p => (groups[p.name] && (!p.type || WHOLE.has(p.type)) ? { ...p, constants: groups[p.name] } : p));
}

/** The info of a method or event of one type: its own wording if it has one, else the one all types share. */
function infoOf(t: Map<string, string>, type: ControlType, name: string): string {
  return t.get(`${type}.${name}`) ?? t.get(name) ?? '';
}

// The members of a Data control's and an Adodc's Recordset differ: the Data control's is the DAO one (spec decision 2)
const RETURNS: Partial<Record<ControlType, Record<string, string>>> = {
  Data: { Recordset: 'DAORecordset', Database: 'Database' },
  Adodc: { Recordset: 'Recordset' },
};

// The drawing statements a Form or PictureBox takes as methods: Print, PSet, Line, Circle and Scale have their own syntax
const DRAWING = new Set(['Print', 'PSet', 'Line', 'Circle', 'Scale']);

const CACHE = new Map<ControlType, Entry[]>();

/**
 * The run-time members of a control type: properties (with the Properties window's description), methods (with `Param`s read
 * from the registry) and events. Properties and methods come first; every entry has an explanation.
 */
export function controlMembers(type: ControlType): Entry[] {
  const hit = CACHE.get(type);
  if (hit) return hit;
  const def = CONTROL_TYPES[type];
  const out: Entry[] = [];
  const returns = RETURNS[type] ?? {};
  for (const p of def.props) {
    if (p.runtime === 'none') continue;
    const e: Entry = { name: p.name, kind: 'property', info: describeProperty(p.name, type) };
    const r = returns[p.name] ?? (p.kind === 'picture' ? 'Picture' : undefined);
    if (r) e.returns = r;
    out.push(e);
  }
  if (!out.some(e => e.name === 'Name')) out.unshift({ name: 'Name', kind: 'property', info: describeProperty('(Name)') });
  for (const m of def.methods) {
    if (DRAWING.has(m.name)) {
      const s = STATEMENTS.find(e => e.name === m.name)!;
      out.push({ ...s, kind: 'method' });
      continue;
    }
    const e: Entry = { name: m.name, kind: 'method', info: infoOf(METHOD_INFO, type, m.name) };
    e.signature = withConstants(parseParams(m.params), METHOD_CONSTANTS[m.name]);
    if (m.name === 'TextWidth' || m.name === 'TextHeight' || m.name === 'ScaleX' || m.name === 'ScaleY') e.returns = 'Single';
    else if (m.name === 'Point') e.returns = 'Long';
    out.push(e);
  }
  for (const ev of def.events) {
    out.push({ name: ev.name, kind: 'event', info: infoOf(EVENT_INFO, type, ev.name), signature: withConstants(parseParams(ev.params), EVENT_CONSTANTS[ev.name]) });
  }
  CACHE.set(type, out);
  return out;
}
