// OneNote model types (subset of the Microsoft Graph resources we use).

export interface Notebook {
  id: string;
  displayName: string;
}

export interface Section {
  id: string;
  displayName: string;
}

/** OneNote section group — may contain sections and nested groups. */
export interface SectionGroup {
  id: string;
  displayName: string;
}

export interface PageMeta {
  id: string;
  title: string;
  /** Subpage depth: 0 = top-level page, 1 = subpage of the preceding level-0 page, ... */
  level?: number;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  /**
   * `links.oneNoteClientUrl.href` from the page resource — an `onenote:` URL
   * whose `page-id={GUID}` is how internal links to this page look in page
   * HTML (the Graph resource `id` itself is a different, `0-…!…` form).
   */
  oneNoteClientUrl?: string;
}

export interface TokenData {
  access_token: string;
  refresh_token?: string;
  /** Epoch ms when the access token expires. */
  expires_at: number;
}
