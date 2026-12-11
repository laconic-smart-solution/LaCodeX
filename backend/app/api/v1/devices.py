from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.api.deps import CtxDep, CurrentUser, DeviceServiceDep
from app.schemas.common import ERROR_RESPONSES
from app.schemas.devices import DeviceOut, DeviceRegisterIn

router = APIRouter(prefix="/devices", tags=["devices"], responses=ERROR_RESPONSES)


@router.post("", response_model=DeviceOut, status_code=status.HTTP_201_CREATED,
             summary="Register or update a desktop device")
async def register_device(
    body: DeviceRegisterIn, user: CurrentUser, devices: DeviceServiceDep, ctx: CtxDep
) -> DeviceOut:
    device = await devices.register(user, body, ctx)
    return DeviceOut.model_validate(device)


@router.get("", response_model=list[DeviceOut], summary="List my registered devices")
async def list_devices(user: CurrentUser, devices: DeviceServiceDep) -> list[DeviceOut]:
    return [DeviceOut.model_validate(d) for d in await devices.list_for_user(user.id)]


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Revoke a device and all of its active device tokens")
async def revoke_device(
    device_id: uuid.UUID, user: CurrentUser, devices: DeviceServiceDep, ctx: CtxDep
) -> Response:
    await devices.revoke(user, device_id, ctx)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
