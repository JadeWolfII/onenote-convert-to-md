// Microsoft Graph API client for OneNote resources.

import type { Notebook, PageMeta, Section, SectionGroup } from "../model.ts";
import { isGraphResourceUrl } from "../resource-url.ts";

const GRAPH = "https://graph.microsoft.com/v1.0";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The subset of Graph calls the exporter needs (stubbed in tests). */
export interface OneNoteApi {
  listNotebooks(): Promise<Notebook[]>;
  /** Sections directly under the notebook (not those inside section groups). */
  listSections(notebookId: string): Promise<Section[]>;
  /** Top-level section groups of the notebook. */
  listSectionGroups(notebookId: string): Promise<SectionGroup[]>;
  /** Groups nested inside a section group. */
  listChildSectionGroups(groupId: string): Promise<SectionGroup[]>;
  /** Sections directly inside a section group. */
  listSectionsInGroup(groupId: string): Promise<Section[]>;
  listPages(sectionId: string): Promise<PageMeta[]>;
  getPageHtml(pageId: string): Promise<string>;
  fetchResource(url: string): Promise<{ data: Buffer; contentType: string | null }>;
}

export interface RetryInfo {
  url: string;
  attempt: number;
  status: number;
  waitMs: number;
}

export class GraphClient implements OneNoteApi {
  private readonly getToken: () => Promise<string>;
  /** Base delay for retries (ms); waits grow 2^attempt × this, or Retry-After. */
  private readonly retryBaseMs: number;
  private readonly maxRetries: number;
  private readonly onRetry?: (info: RetryInfo) => void;

  private readonly signal?: AbortSignal;

  constructor(
    getToken: () => Promise<string>,
    opts: {
      retryBaseMs?: number;
      maxRetries?: number;
      onRetry?: (info: RetryInfo) => void;
      /** Aborts all requests (e.g. extension cancellation token). */
      signal?: AbortSignal;
    } = {},
  ) {
    this.getToken = getToken;
    this.retryBaseMs = opts.retryBaseMs ?? 2000;
    this.maxRetries = opts.maxRetries ?? 8;
    this.onRetry = opts.onRetry;
    this.signal = opts.signal;
  }

  /** fetch with retry/backoff on 429 and 5xx, honoring the Retry-After header. */
  private async fetchWithRetry(url: string, accept?: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${await this.getToken()}`,
          ...(accept ? { Accept: accept } : {}),
        },
        signal: this.signal ?? null,
      });
      if (res.ok) return res;
      if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after")) || 0;
        const backoff = this.retryBaseMs * 2 ** (attempt - 1);
        const waitMs = Math.min(Math.max(retryAfter * 1000, backoff), 120_000);
        this.onRetry?.({ url, attempt, status: res.status, waitMs });
        await sleep(waitMs);
        continue;
      }
      return res; // let the caller produce the error
    }
  }

  private async request<T>(url: string, accept?: string): Promise<T> {
    const res = await this.fetchWithRetry(url, accept);
    if (res.ok) {
      return (accept ? res.text() : res.json()) as Promise<T>;
    }
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Graph request failed: ${res.status} ${res.statusText} ${url}\n${detail}`);
  }

  /** Follows @odata.nextLink pagination. */
  private async paged<T>(url: string): Promise<T[]> {
    const items: T[] = [];
    let next: string | null = url;
    while (next) {
      const page: { value: T[]; "@odata.nextLink"?: string } = await this.request(next);
      items.push(...page.value);
      next = page["@odata.nextLink"] ?? null;
    }
    return items;
  }

  private notebooksCache?: Promise<Notebook[]>;

  listNotebooks(): Promise<Notebook[]> {
    // Cached per client instance: callers that need the list more than once
    // per run (extension export loop + exportNotebook) pay one roundtrip.
    this.notebooksCache ??= this.paged<Notebook>(`${GRAPH}/me/onenote/notebooks?$select=id,displayName`);
    return this.notebooksCache;
  }

  listSections(notebookId: string): Promise<Section[]> {
    return this.paged<Section>(
      `${GRAPH}/me/onenote/notebooks/${notebookId}/sections?$select=id,displayName`,
    );
  }

  listSectionGroups(notebookId: string): Promise<SectionGroup[]> {
    return this.paged<SectionGroup>(
      `${GRAPH}/me/onenote/notebooks/${notebookId}/sectionGroups?$select=id,displayName`,
    );
  }

  listChildSectionGroups(groupId: string): Promise<SectionGroup[]> {
    return this.paged<SectionGroup>(
      `${GRAPH}/me/onenote/sectionGroups/${groupId}/sectionGroups?$select=id,displayName`,
    );
  }

  listSectionsInGroup(groupId: string): Promise<Section[]> {
    return this.paged<Section>(
      `${GRAPH}/me/onenote/sectionGroups/${groupId}/sections?$select=id,displayName`,
    );
  }

  listPages(sectionId: string): Promise<PageMeta[]> {
    return this.listPagesWithLevels(sectionId);
  }

  /**
   * Pages in hierarchy order, with `level` filled in. The `level` property
   * is not serialized in page responses for consumer (MSA) accounts, but it
   * can be filtered on server-side — so probe each level until empty.
   */
  private async listPagesWithLevels(sectionId: string): Promise<PageMeta[]> {
    const raw = await this.paged<PageMeta & { links?: { oneNoteClientUrl?: { href?: string } } }>(
      `${GRAPH}/me/onenote/sections/${sectionId}/pages?$select=id,title,createdDateTime,lastModifiedDateTime,links&$orderby=order`,
    );
    // Keep the client URL (carries the page-id GUID used in onenote: links)
    // as a flat field; the raw `links` object is not part of PageMeta.
    const pages: PageMeta[] = raw.map(({ links, ...p }) => {
      const href = links?.oneNoteClientUrl?.href;
      return href ? { ...p, oneNoteClientUrl: href } : p;
    });
    // Skip probing entirely when the section has no subpages at all.
    const anySub = await this.paged<PageMeta>(
      `${GRAPH}/me/onenote/sections/${sectionId}/pages?$filter=level ge 1&$select=id&$top=1`,
    );
    if (anySub.length === 0) return pages;
    for (let level = 1; level <= 10; level++) {
      const atLevel = await this.paged<PageMeta>(
        `${GRAPH}/me/onenote/sections/${sectionId}/pages?$filter=level eq ${level}&$select=id`,
      );
      if (atLevel.length === 0) break;
      const ids = new Set(atLevel.map((p) => p.id));
      for (const p of pages) if (ids.has(p.id)) p.level = level;
    }
    return pages;
  }

  getPageHtml(pageId: string): Promise<string> {
    return this.request<string>(`${GRAPH}/me/onenote/pages/${pageId}/content`, "text/html");
  }

  async fetchResource(url: string): Promise<{ data: Buffer; contentType: string | null }> {
    // Only attach credentials to verified Graph URLs — callers may pass
    // URLs taken from external note content.
    if (!isGraphResourceUrl(url)) {
      throw new Error(`refusing to send credentials to non-Graph URL: ${url}`);
    }
    const res = await this.fetchWithRetry(url);
    if (!res.ok) {
      throw new Error(`Resource download failed: ${res.status} ${res.statusText} ${url}`);
    }
    return {
      data: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get("content-type"),
    };
  }
}
