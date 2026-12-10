"""Windows Job Object helper: memory / CPU / process-count limits and kill-tree.

Processes are created suspended, assigned to the job and only then resumed
(``resume_process``), so neither the command nor any child it starts can run
outside the job. This limits resources; it is not a security boundary between
developers (see docs/runtime-design.md).
"""

from __future__ import annotations

import logging
import os
import sys

log = logging.getLogger(__name__)

IS_WINDOWS = sys.platform == "win32"

if IS_WINDOWS:
    import ctypes
    from ctypes import wintypes

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class _IO_COUNTERS(ctypes.Structure):
        _fields_ = [(n, ctypes.c_ulonglong) for n in (
            "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
            "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class _BASIC_LIMIT(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_longlong),
            ("PerJobUserTimeLimit", ctypes.c_longlong),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class _EXTENDED_LIMIT(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", _BASIC_LIMIT),
            ("IoInfo", _IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    class _CPU_RATE(ctypes.Structure):
        _fields_ = [("ControlFlags", wintypes.DWORD), ("CpuRate", wintypes.DWORD)]

    _k32.CreateJobObjectW.restype = wintypes.HANDLE
    _k32.OpenProcess.restype = wintypes.HANDLE
    _k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _k32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    _k32.CloseHandle.argtypes = [wintypes.HANDLE]

    _EXTENDED_INFO_CLASS = 9
    _CPU_RATE_INFO_CLASS = 15
    _LIMIT_ACTIVE_PROCESS = 0x8
    _LIMIT_JOB_MEMORY = 0x200
    _LIMIT_KILL_ON_JOB_CLOSE = 0x2000
    _CPU_ENABLE, _CPU_HARD_CAP = 0x1, 0x4
    _PROCESS_SET_QUOTA, _PROCESS_TERMINATE = 0x0100, 0x0001


class JobObject:
    """Owns a Job Object handle; closing it kills every process in the job."""

    def __init__(self, memory_limit_mb: int | None, cpu_limit: float | None, max_processes: int | None = 64):
        self.handle = None
        if not IS_WINDOWS:
            return
        handle = _k32.CreateJobObjectW(None, None)
        if not handle:
            log.warning("CreateJobObjectW failed", extra={"winerror": ctypes.get_last_error()})
            return
        info = _EXTENDED_LIMIT()
        flags = _LIMIT_KILL_ON_JOB_CLOSE
        if memory_limit_mb:
            flags |= _LIMIT_JOB_MEMORY
            info.JobMemoryLimit = memory_limit_mb * 1024 * 1024
        if max_processes:
            flags |= _LIMIT_ACTIVE_PROCESS
            info.BasicLimitInformation.ActiveProcessLimit = max_processes
        info.BasicLimitInformation.LimitFlags = flags
        if not _k32.SetInformationJobObject(handle, _EXTENDED_INFO_CLASS, ctypes.byref(info), ctypes.sizeof(info)):
            log.warning("SetInformationJobObject(limits) failed", extra={"winerror": ctypes.get_last_error()})
        if cpu_limit:
            rate = _CPU_RATE()
            rate.ControlFlags = _CPU_ENABLE | _CPU_HARD_CAP
            rate.CpuRate = max(100, min(10000, int(cpu_limit / (os.cpu_count() or 1) * 10000)))
            if not _k32.SetInformationJobObject(handle, _CPU_RATE_INFO_CLASS, ctypes.byref(rate), ctypes.sizeof(rate)):
                log.warning("SetInformationJobObject(cpu) failed", extra={"winerror": ctypes.get_last_error()})
        self.handle = handle

    def assign(self, pid: int) -> bool:
        if not self.handle:
            return False
        proc = _k32.OpenProcess(_PROCESS_SET_QUOTA | _PROCESS_TERMINATE, False, pid)
        if not proc:
            return False
        try:
            return bool(_k32.AssignProcessToJobObject(self.handle, proc))
        finally:
            _k32.CloseHandle(proc)

    def terminate(self, exit_code: int = 1) -> None:
        if self.handle:
            _k32.TerminateJobObject(self.handle, exit_code)

    def close(self) -> None:
        if self.handle:
            _k32.CloseHandle(self.handle)
            self.handle = None


_PROCESS_SUSPEND_RESUME = 0x0800
CREATE_SUSPENDED = 0x00000004


def resume_process(pid: int) -> bool:
    """Resume a process created with CREATE_SUSPENDED (all its threads)."""
    if not IS_WINDOWS:
        return False
    ntdll = ctypes.WinDLL("ntdll")
    proc = _k32.OpenProcess(_PROCESS_SUSPEND_RESUME, False, pid)
    if not proc:
        return False
    try:
        return ntdll.NtResumeProcess(proc) == 0
    finally:
        _k32.CloseHandle(proc)
