import { apiBlob, apiFetch } from '../client';

export type PluginKind = 'all' | 'connectors' | 'skills' | 'addons';

export interface PluginOut {
  id: string;
  name: string;
  slug: string;
  summary: string;
  icon_url: string | null;
  publisher: string;
  verified_tier: string;
  kinds: string[];
  connector_url: string | null;
  server_name: string;
  sign_in_required: boolean;
  installable: boolean;
}

export interface PluginPage {
  items: PluginOut[];
  next_page: string | null;
}

export const pluginsApi = {
  list(params?: { q?: string; page?: string; limit?: number; kind?: PluginKind }) {
    return apiFetch<PluginPage>('/plugins', {
      query: {
        q: params?.q,
        page: params?.page,
        limit: params?.limit ?? 24,
        kind: params?.kind ?? 'all',
      },
    });
  },
  async icon(url: string) {
    const { blob } = await apiBlob('/plugins/icon', { url });
    return URL.createObjectURL(blob);
  },
};
