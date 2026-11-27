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
}

export interface TokenData {
  access_token: string;
  refresh_token?: string;
  /** Epoch ms when the access token expires. */
  expires_at: number;
}
