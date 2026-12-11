import { apiFetch } from '../client';
import type { DeviceOut, DeviceRegisterIn } from '../types';

export const devicesApi = {
  list() {
    return apiFetch<DeviceOut[]>('/devices');
  },
  register(body: DeviceRegisterIn) {
    return apiFetch<DeviceOut>('/devices', { method: 'POST', body });
  },
  revoke(deviceId: string) {
    return apiFetch<DeviceOut>(`/devices/${deviceId}`, { method: 'DELETE' });
  },
};
