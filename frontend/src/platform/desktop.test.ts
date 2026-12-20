import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, setAccessToken } from '@/auth/tokenStorage';
import { AgentSocket, buildWsUrl } from '@/realtime/agentSocket';

const later = Math.floor(Date.now() / 1000) + 3600;

afterEach(() => {
  delete window.laconicDesktop;
});

describe('desktop app', () => {
  it('uses the saved sign-in, writes changes back and aims sockets at the server', () => {
    // Frozen like the real contextBridge object.
    const bridge = Object.freeze({
      platform: 'win32',
      serverUrl: 'https://ai.example.com/base',
      savedToken: { token: 'saved', expiresAt: later },
      saveToken: vi.fn(),
      clearToken: vi.fn(),
      onOpenLink: () => () => {},
      focusWindow: vi.fn(),
    });
    window.laconicDesktop = bridge;

    expect(getAccessToken()).toBe('saved');
    expect(buildWsUrl('/agent/1')).toBe('wss://ai.example.com/base/api/v1/agent/1?access_token=saved');

    setAccessToken('fresh', later);
    expect(bridge.saveToken).toHaveBeenCalledWith('fresh', later, null);
    expect(sessionStorage.getItem('laconic_dev_token')).toBeNull();

    clearAccessToken();
    expect(bridge.clearToken).toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
  });
});

describe('requests for this computer', () => {
  it('answers a pc.request on the same socket, and only the desktop app asks for them', async () => {
    const sent: string[] = [];
    const sockets: { url: string; onmessage?: (e: { data: string }) => void }[] = [];
    const factory = (url: string) => {
      const socket = { url, readyState: 1, send: (d: string) => sent.push(d), close: () => {} };
      sockets.push(socket);
      return socket as never;
    };
    const connect = () =>
      new AgentSocket({ sessionId: 's1', callbacks: { getLastSequence: () => 0 }, wsFactory: factory }).connect();

    connect();
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    expect(sockets[0].url).not.toContain('bridge');

    const request = vi.fn().mockResolvedValue({ ok: true, result: 'body' });
    window.laconicDesktop = {
      platform: 'win32',
      serverUrl: 'https://ai.example.com',
      savedToken: null,
      saveToken: vi.fn(),
      clearToken: vi.fn(),
      onOpenLink: () => () => {},
      focusWindow: vi.fn(),
      pc: { request, folders: vi.fn(), addFolder: vi.fn(), removeFolder: vi.fn() },
    };
    connect();
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    expect(sockets[1].url).toContain('bridge=1');
    sockets[1].onmessage?.({
      data: JSON.stringify({
        type: 'pc.request',
        data: { request_id: 'r1', op: 'read_file', args: { path: 'D:\\a' }, timeout_seconds: 60 },
      }),
    });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(request).toHaveBeenCalledWith({
      sessionId: 's1', op: 'read_file', args: { path: 'D:\\a' }, timeoutSeconds: 60,
    });
    expect(JSON.parse(sent[0])).toEqual({ type: 'pc_result', request_id: 'r1', ok: true, text: 'body' });
  });
});
