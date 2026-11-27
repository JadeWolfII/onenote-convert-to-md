// Microsoft Graph API client for OneNote resources.

import type { Notebook, PageMeta, Section } from "../model.ts";

const GRAPH = "https://graph.microsoft.com/v1.0";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The subset of Graph calls the exporter needs (stubbed in tests). */
export interface OneNoteApi {
  listNotebooks(): Promise<Notebook[]>;
  listSections(notebookId: string): Promise<Section[]>;
  listPages(sectionId: string): Promise<PageMeta[]>;
  getPageHtml(pageId: string): Promise<string>;
  fetchResource(url: string): Promise<{ data: Buffer; contentType: string | null }>;
}

export class GraphClient implements OneNoteApi {
  private readonly getToken: () => Promise<string>;

  constructor(getToken: () => Promise<string>) {
    this.getToken = getToken;
  }

  private async request<T>(url: string, accept?: string, retries = 3): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${await this.getToken()}`,
          ...(accept ? { Accept: accept } : {}),
        },
      });
      if (res.ok) {
        return (accept ? res.text() : res.json()) as Promise<T>;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const retryAfter = Number(res.headers.get("retry-after")) || 0;
        await sleep((retryAfter > 0 ? retryAfter : 2 ** attempt) * 1000);
        continue;
      }
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`Graph request failed: ${res.status} ${res.statusText} ${url}\n${detail}`);
    }
  }

  /** Follows @odata.nextLink pagination. */
  private async paged<T>(url: string): Promise<T[]> {
    const items: T[] = [];
    let next: string | null = url;
    while (next) {
      const page = await this.request<{ value: T[]; "@odata.nextLink"?: string }>(next);
      items.push(...page.value);
      next = page["@odata.nextLink"] ?? null;
    }
    return items;
  }

  listNotebooks(): Promise<Notebook[]> {
    return this.paged<Notebook>(`${GRAPH}/me/onenote/notebooks?$select=id,displayName`);
  }

  listSections(notebookId: string): Promise<Section[]> {
    return this.paged<Section>(
      `${GRAPH}/me/onenote/notebooks/${notebookId}/sections?$select=id,displayName`,
    );
  }

  listPages(sectionId: string): Promise<PageMeta[]> {
    return this.paged<PageMeta>(
      `${GRAPH}/me/onenote/sections/${sectionId}/pages?$select=id,title&$orderby=order`,
    );
  }

  getPageHtml(pageId: string): Promise<string> {
    return this.request<string>(`${GRAPH}/me/onenote/pages/${pageId}/content`, "text/html");
  }

  async fetchResource(url: string): Promise<{ data: Buffer; contentType: string | null }> {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${await this.getToken()}` },
    });
    if (!res.ok) {
      throw new Error(`Resource download failed: ${res.status} ${res.statusText} ${url}`);
    }
    return {
      data: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get("content-type"),
    };
  }
}
