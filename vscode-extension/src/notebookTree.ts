// Sidebar tree: notebooks → section groups (recursive) → sections
// (tri-state checkboxes) → pages (read-only). Checked section ids are
// persisted in workspaceState.
import * as vscode from "vscode";
import type { Notebook, PageMeta, Section, SectionGroup } from "../../src/model.ts";
import type { OneNoteApi } from "../../src/graph/client.ts";

export type Item = NotebookItem | GroupItem | SectionItem | PageItem;

export class NotebookItem extends vscode.TreeItem {
  constructor(
    public nb: Notebook,
    checked: boolean,
  ) {
    super(nb.displayName, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `nb:${nb.id}`;
    this.contextValue = "notebook";
    this.checkboxState = checked
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;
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

export class SectionItem extends vscode.TreeItem {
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
  /** notebook id → checked (whole notebook selected) */
  readonly checkedNotebooks = new Set<string>();
  /** Case-insensitive substring filter for page titles ("" = show all). */
  private pageFilter = "";

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly getApi: () => OneNoteApi,
  ) {
    const saved = context.workspaceState.get<string[]>("onenote.checkedSections");
    if (saved) for (const id of saved) this.checked.add(id);
    const savedNb = context.workspaceState.get<string[]>("onenote.checkedNotebooks");
    if (savedNb) for (const id of savedNb) this.checkedNotebooks.add(id);
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  private persist(): void {
    void this.context.workspaceState.update("onenote.checkedSections", [...this.checked]);
    void this.context.workspaceState.update("onenote.checkedNotebooks", [...this.checkedNotebooks]);
  }

  /** Called by the tree view when a checkbox toggles. */
  setChecked(item: Item, state: vscode.TreeItemCheckboxState): void {
    const on = state === vscode.TreeItemCheckboxState.Checked;
    if (item instanceof SectionItem) {
      if (on) this.checked.add(item.section.id);
      else this.checked.delete(item.section.id);
    } else if (item instanceof NotebookItem) {
      if (on) this.checkedNotebooks.add(item.nb.id);
      else this.checkedNotebooks.delete(item.nb.id);
    } else {
      return;
    }
    this.persist();
    this.refresh();
  }

  setPageFilter(filter: string): void {
    this.pageFilter = filter.trim().toLowerCase();
    this.refresh();
  }

  getPageFilter(): string {
    return this.pageFilter;
  }

  /**
   * Selection for a single tree item (context-menu actions): a notebook item
   * means the whole notebook, a section item just that section.
   */
  selectionForItem(item: Item): Map<string, string[] | undefined> | null {
    if (item instanceof NotebookItem) return new Map([[item.nb.id, undefined]]);
    if (item instanceof SectionItem) {
      const nb = this.sectionNotebook.get(item.section.id);
      return nb ? new Map([[nb, [item.section.id]]]) : null;
    }
    return null;
  }

  /**
   * Current selection grouped by notebook id. Value `undefined` = the whole
   * notebook (notebook checkbox); otherwise the checked section ids.
   */
  selectedByNotebook(): Map<string, string[] | undefined> {
    const map = new Map<string, string[] | undefined>();
    for (const nbId of this.checkedNotebooks) map.set(nbId, undefined);
    for (const id of this.checked) {
      const nb = this.sectionNotebook.get(id);
      if (!nb || this.checkedNotebooks.has(nb)) continue;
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
      return notebooks.map((nb) => new NotebookItem(nb, this.checkedNotebooks.has(nb.id)));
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
      const filtered = this.pageFilter
        ? pages.filter((p) => (p.title || "Untitled").toLowerCase().includes(this.pageFilter))
        : pages;
      return filtered.map((p) => new PageItem(p));
    }
    return [];
  }
}
