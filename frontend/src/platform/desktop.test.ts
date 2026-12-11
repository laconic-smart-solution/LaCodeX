import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, setAccessToken } from '@/auth/tokenStorage';
import { buildWsUrl } from '@/realtime/agentSocket';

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
    expect(bridge.saveToken).toHaveBeenCalledWith('fresh', later);
    expect(sessionStorage.getItem('laconic_dev_token')).toBeNull();

    clearAccessToken();
    expect(bridge.clearToken).toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
  });
});
