// OneNote model types (subset of the Microsoft Graph resources we use).

export interface Notebook {
  id: string;
  displayName: string;
}

export interface Section {
  id: string;
  displayName: string;
}

export interface PageMeta {
  id: string;
  title: string;
  /** Subpage depth: 0 = top-level page, 1 = subpage of the preceding level-0 page, ... */
  level?: number;
}

export interface TokenData {
  access_token: string;
  refresh_token?: string;
  /** Epoch ms when the access token expires. */
  expires_at: number;
}
