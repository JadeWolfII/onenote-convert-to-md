// Sidebar tree: notebooks → section groups (recursive) → sections
// (tri-state checkboxes) → pages (read-only). Checked section ids are
// persisted in workspaceState.
import * as vscode from "vscode";
import type { Notebook, PageMeta, Section, SectionGroup } from "../../src/model.ts";
import type { OneNoteApi } from "../../src/graph/client.ts";

type Item = NotebookItem | GroupItem | SectionItem | PageItem;

class NotebookItem extends vscode.TreeItem {
  constructor(public nb: Notebook) {
    super(nb.displayName, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `nb:${nb.id}`;
    this.contextValue = "notebook";
  }
}

class GroupItem extends vscode.TreeItem {
  constructor(
    public group: SectionGroup,
    public notebookId: string,
  ) {
    super(group.displayName, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `group:${group.id}`;
    this.contextValue = "group";
    this.iconPath = new vscode.ThemeIcon("folder");
  }
}

class SectionItem extends vscode.TreeItem {
  constructor(
    public section: Section,
    public notebookId: string,
    checked: boolean,
  ) {
    super(section.displayName, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `section:${section.id}`;
    this.contextValue = "section";
    this.checkboxState = checked
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;
    this.iconPath = new vscode.ThemeIcon("note");
  }
}

class PageItem extends vscode.TreeItem {
  constructor(public page: PageMeta) {
    super(page.title || "Untitled", vscode.TreeItemCollapsibleState.None);
    this.id = `page:${page.id}`;
    this.contextValue = "page";
    this.iconPath = new vscode.ThemeIcon("file");
  }
}

export class NotebookTreeProvider implements vscode.TreeDataProvider<Item> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<Item | undefined>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  /** section id → checked */
  readonly checked = new Set<string>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly getApi: () => OneNoteApi,
  ) {
    const saved = context.workspaceState.get<string[]>("onenote.checkedSections");
    if (saved) for (const id of saved) this.checked.add(id);
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  private persist(): void {
    void this.context.workspaceState.update("onenote.checkedSections", [...this.checked]);
  }

  /** Called by the tree view when a checkbox toggles. */
  setChecked(item: Item, state: vscode.TreeItemCheckboxState): void {
    if (item instanceof SectionItem) {
      if (state === vscode.TreeItemCheckboxState.Checked) this.checked.add(item.section.id);
      else this.checked.delete(item.section.id);
      this.persist();
      this.refresh();
    }
  }

  /** Checked section ids grouped by notebook id. */
  selectedByNotebook(): Map<string, string[]> {
    const map = new Map<string, string[]>();
    // Map section id → notebook by walking the tree data source; the export
    // command re-resolves names via the API anyway, so ids suffice here.
    for (const id of this.checked) {
      // notebook association is tracked when the tree is built (see below)
      const nb = this.sectionNotebook.get(id);
      if (!nb) continue;
      const list = map.get(nb) ?? [];
      list.push(id);
      map.set(nb, list);
    }
    return map;
  }

  private readonly sectionNotebook = new Map<string, string>();

  getTreeItem(element: Item): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: Item): Promise<Item[]> {
    const api = this.getApi();
    if (!element) {
      const notebooks = await api.listNotebooks();
      return notebooks.map((nb) => new NotebookItem(nb));
    }
    if (element instanceof NotebookItem) {
      const out: Item[] = [];
      for (const g of await api.listSectionGroups(element.nb.id)) {
        out.push(new GroupItem(g, element.nb.id));
      }
      for (const s of await api.listSections(element.nb.id)) {
        this.sectionNotebook.set(s.id, element.nb.id);
        out.push(new SectionItem(s, element.nb.id, this.checked.has(s.id)));
      }
      return out;
    }
    if (element instanceof GroupItem) {
      const out: Item[] = [];
      for (const g of await api.listChildSectionGroups(element.group.id)) {
        out.push(new GroupItem(g, element.notebookId));
      }
      for (const s of await api.listSectionsInGroup(element.group.id)) {
        this.sectionNotebook.set(s.id, element.notebookId);
        out.push(new SectionItem(s, element.notebookId, this.checked.has(s.id)));
      }
      return out;
    }
    if (element instanceof SectionItem) {
      const pages = await api.listPages(element.section.id);
      return pages.map((p) => new PageItem(p));
    }
    return [];
  }
}
