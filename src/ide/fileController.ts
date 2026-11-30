// File operations (New / Open / Save / Save As / Exit), the "Save changes?" prompt, and the VB6 import: Open Project with a .vbp
// and Project > Add File with a .frm / .bas / .cls (model/vb6Import.ts), each followed by the import report when there were problems.
import type { Backend } from '../backend/backend';
import { addAssetCmd, addFormCmd, addModuleCmd, compositeCmd, type Command } from '../model/commands';
import { normalizeComponents, setComponentsCmd } from '../model/components';
import type { newProject } from '../model/controls';
import { projectFromTemplate, type ProjectTemplate } from '../model/templates';
import { parseProject, serializeProject } from '../model/serialize';
import { importVb6File, importVbp } from '../model/vb6Import';
import { h } from '../ui98/dom';
import { messageBox98, showDialog98 } from '../ui98/dialogs';
import { OPTION_EXPLICIT, type IdeState } from './ideState';
import type { RecentProjects } from './recentProjects';

const VB_CRITICAL = 16;
const VB_EXCLAMATION = 48;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isVbp = (path: string) => /\.vbp$/i.test(path);
const VB6_FILES = { name: 'Visual Basic Files', extensions: ['frm', 'bas', 'cls'] };

export class FileController {
  /** Called after a project was replaced; main.ts hooks this to open the startup form's designer. */
  onProjectReplaced: (() => void) | null = null;
  /** Called after Project > Add File added a form or module; main.ts opens its designer / code window. */
  onItemAdded: ((id: string) => void) | null = null;

  private pendingWrite: Promise<void> | undefined;

  constructor(private ide: IdeState, private backend: Backend, private doc: Document = document, private recent?: RecentProjects) {}

  private fileName(): string {
    const p = this.ide.filePath;
    return (p ? p.split(/[\\/]/).pop() : '') || `${this.ide.project.name}.vbb`;
  }

  private error(message: string): Promise<number> {
    return messageBox98(this.doc, { prompt: message, title: 'VibeBasic', buttons: VB_CRITICAL });
  }

  /** Replaces the project; setProject first closes all open designer and code windows (no stale editors/snapshots). */
  private replace(project: ReturnType<typeof newProject>, filePath: string | null): void {
    this.ide.setProject(project, filePath);
    this.updateTitle();
  }

  /** A new project of the type (New Project dialog). False when the user kept the old one ("Save changes?" cancelled). */
  async newProject(template: ProjectTemplate = 'standard'): Promise<boolean> {
    if (!(await this.confirmDiscard())) return false;
    this.replace(projectFromTemplate(template, this.ide.options.requireVariableDeclaration ? OPTION_EXPLICIT : ''), null);
    this.onProjectReplaced?.();
    return true;
  }

  /** Open Project: the file dialog, or `path` (the Recent list). A recent project that cannot be read leaves the list. */
  async open(path?: string): Promise<void> {
    if (!(await this.confirmDiscard())) return;
    path ??= (await this.backend.openProjectDialog()) ?? undefined;
    if (!path) return;
    let project, warnings: string[] = [];
    try {
      if (isVbp(path)) ({ project, warnings } = await importVbp(path, p => this.backend.readBinaryFile(p)));
      else project = parseProject(await this.backend.readTextFile(path));
    } catch (e) {
      this.recent?.remove(path);
      await this.error(errText(e));
      return;
    }
    this.recent?.add(path);
    // an imported VB6 project opens as a new, unsaved .vbb (Save asks for its name)
    this.replace(project, isVbp(path) ? null : path);
    if (isVbp(path)) this.ide.stack.markDirtyExternal();
    this.onProjectReplaced?.();
    if (warnings.length) await this.importReport(warnings);
  }

  /** Project > Add File: a VB6 .frm (with its .frx), .bas or .cls into the current project, as one undoable step. */
  async addFile(): Promise<void> {
    if (this.ide.mode !== 'design') return;
    const path = await this.backend.openFileDialog([VB6_FILES]);
    if (!path) return;
    const p = this.ide.project;
    const taken = [p.name, ...p.forms.map(f => f.name), ...p.modules.map(m => m.name)];
    let r;
    try {
      // an invalid name is changed (the import report says so); a name the project has already is refused below
      r = await importVb6File(path, f => this.backend.readBinaryFile(f), taken);
    } catch (e) {
      await this.error(errText(e));
      return;
    }
    const item = r.forms[0] ?? r.modules[0];
    if (taken.some(n => n.toLowerCase() === item.name.toLowerCase())) {   // VB6 adds nothing (only Open Project renames)
      await messageBox98(this.doc, { prompt: 'Name conflicts with existing module, project, or object library', title: 'VibeBasic', buttons: VB_EXCLAMATION });
      return;
    }
    if (r.forms[0]?.mdi && p.forms.some(f => f.mdi)) {
      await messageBox98(this.doc, { prompt: 'Only one MDI Form allowed', title: 'VibeBasic', buttons: VB_EXCLAMATION });
      return;
    }
    const cmds: Command[] = Object.entries(r.assets).map(([id, a]) => addAssetCmd(id, a));
    const comps = normalizeComponents(p.components, r.components);
    if (comps.length !== p.components.length) cmds.push(setComponentsCmd(comps));
    cmds.push(r.forms[0] ? addFormCmd(r.forms[0]) : addModuleCmd(r.modules[0]));
    this.ide.stack.execute(compositeCmd(`Add ${item.name}`, cmds));
    this.ide.explorerItemId = item.id;
    if (r.forms[0]) this.ide.setSelection({ formId: item.id, ids: [] }); else this.ide.setSelection(null);
    this.onItemAdded?.(item.id);
    if (r.warnings.length) await this.importReport(r.warnings);
  }

  /** The import report: what was left out or will not run. */
  private async importReport(warnings: string[]): Promise<void> {
    const list = h('div', { class: 'dlg98-filelist dlg98-report' }, ...warnings.map(w => h('div', {}, w)));
    await showDialog98(this.doc, {
      title: 'Import Report',
      content: h('div', {}, h('div', { class: 'dlg98-text' }, 'The project was imported. These parts were left out or are not supported:'), list),
      buttons: [{ label: 'OK', value: 'ok', default: true, cancel: true }],
    });
  }

  async save(): Promise<boolean> {
    return this.ide.filePath ? this.writeTo(this.ide.filePath) : this.saveAs();
  }

  async saveAs(): Promise<boolean> {
    const stack = this.ide.stack;
    const path = await this.backend.saveProjectDialog(`${this.ide.project.name}.vbb`);
    if (!path || this.ide.stack !== stack) return false;
    return this.writeTo(path);
  }

  private async writeTo(path: string): Promise<boolean> {
    const stack = this.ide.stack;
    const at = stack.savePoint();   // edits made while the file is being written are not in it
    let pending: Promise<void> | undefined;
    try {
      const text = serializeProject(this.ide.project);
      const write = () => this.backend.writeTextFile(path, text);
      // Writes finish in request order, even if an earlier save is still on disk or fails.
      pending = this.pendingWrite ? this.pendingWrite.then(write, write) : write();
      this.pendingWrite = pending;
      await pending;
    } catch (e) {
      await this.error(errText(e));
      return false;
    } finally {
      if (this.pendingWrite === pending) this.pendingWrite = undefined;
    }
    this.recent?.add(path);
    if (this.ide.stack === stack) {
      this.ide.filePath = path;
      stack.markSaved(at);
      this.updateTitle();
    }
    return true;
  }

  /** True when the project can be left because it is clean or its changes were explicitly discarded. */
  async confirmDiscard(): Promise<boolean> {
    const stack = this.ide.stack;
    if (!stack.isDirty) return true;
    const list = h('div', { class: 'dlg98-filelist' }, h('div', {}, this.fileName()));
    const v = await showDialog98(this.doc, {
      title: 'VibeBasic',
      content: h('div', {}, h('div', { class: 'dlg98-text' }, 'Save changes to the following files?'), list),
      buttons: [
        { label: 'Yes', value: 'yes', default: true },
        { label: 'No', value: 'no' },
        { label: 'Cancel', value: 'cancel', cancel: true },
      ],
    });
    if (this.ide.stack !== stack) return false;
    if (v === 'yes') return await this.save() && this.ide.stack === stack && !stack.isDirty;
    return v === 'no';
  }

  async exit(): Promise<void> {
    if (await this.confirmDiscard()) await this.backend.closeMainWindow();
  }

  updateTitle(): void {
    void this.backend.setWindowTitle(`${this.ide.project.name} - VibeBasic ${__APP_VERSION__} [${this.ide.mode}]`);
  }
}
