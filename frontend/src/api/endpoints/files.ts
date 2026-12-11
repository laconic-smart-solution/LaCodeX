import { apiBlob, apiDownload, apiFetch } from '../client';
import type {
  FileContentResponse,
  FileCreate,
  FileNode,
  FileRename,
  FileSearchResponse,
  FileTreeResponse,
  FileWrite,
} from '../types';

export const filesApi = {
  tree(params: { projectId: string; path?: string; depth?: number; includeHidden?: boolean }) {
    return apiFetch<FileTreeResponse>('/files/tree', {
      query: {
        project_id: params.projectId,
        path: params.path ?? '',
        depth: params.depth ?? 3,
        include_hidden: params.includeHidden ?? false,
      },
    });
  },
  metadata(projectId: string, path: string) {
    return apiFetch<FileNode>('/files/metadata', {
      query: { project_id: projectId, path },
    });
  },
  read(projectId: string, path: string) {
    return apiFetch<FileContentResponse>('/files/content', {
      query: { project_id: projectId, path },
      suppressGlobalError: true,
    });
  },
  write(body: FileWrite) {
    return apiFetch<FileNode>('/files/content', {
      method: 'PUT',
      body,
      suppressGlobalError: true,
    });
  },
  create(body: FileCreate) {
    return apiFetch<FileNode>('/files', { method: 'POST', body });
  },
  rename(body: FileRename) {
    return apiFetch<FileNode>('/files/rename', { method: 'POST', body });
  },
  delete(projectId: string, path: string, recursive = false) {
    return apiFetch<void>('/files', {
      method: 'DELETE',
      query: { project_id: projectId, path, recursive },
    });
  },
  upload(params: { projectId: string; directory?: string; overwrite?: boolean; file: File }) {
    const form = new FormData();
    form.append('project_id', params.projectId);
    form.append('directory', params.directory ?? '');
    form.append('overwrite', String(params.overwrite ?? false));
    form.append('file', params.file);
    return apiFetch<FileNode>('/files/upload', {
      method: 'POST',
      body: form,
      timeoutMs: 60_000,
    });
  },
  download(projectId: string, path: string) {
    const fallback = path.split('/').pop() || 'file';
    return apiDownload('/files/download', { project_id: projectId, path }, fallback);
  },
  /** File bytes as a data: URL (the page's CSP allows data: and blob: images). */
  async dataUrl(projectId: string, path: string, mimeType: string): Promise<string> {
    const { blob } = await apiBlob('/files/download', { project_id: projectId, path });
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read the file'));
      reader.readAsDataURL(new Blob([blob], { type: mimeType }));
    });
  },
  search(params: {
    projectId: string;
    q: string;
    regex?: boolean;
    path?: string;
    glob?: string;
    maxResults?: number;
  }) {
    return apiFetch<FileSearchResponse>('/files/search', {
      query: {
        project_id: params.projectId,
        q: params.q,
        regex: params.regex ?? false,
        path: params.path ?? '',
        glob: params.glob || undefined,
        max_results: params.maxResults ?? 200,
      },
    });
  },
};
