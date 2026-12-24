from app.database.base import Base, fit_identifier_limit
from app.models.billing import BillingPayment
from app.models.coding import ApprovalRequest, CodingSession, SessionEvent
from app.models.identity import ApiIdentity, Department, Device, DeviceToken, Role, User, UserRole
from app.models.operations import AuditLog, RuntimeInstance, RuntimeWorker, UsageRecord
from app.models.pricing import PricingSection
from app.models.releases import AppRelease
from app.models.workspace import Project, Repository, Workspace

__all__ = [
    "ApiIdentity",
    "AppRelease",
    "ApprovalRequest",
    "AuditLog",
    "Base",
    "BillingPayment",
    "CodingSession",
    "Department",
    "Device",
    "DeviceToken",
    "PricingSection",
    "Project",
    "Repository",
    "Role",
    "RuntimeInstance",
    "RuntimeWorker",
    "SessionEvent",
    "UsageRecord",
    "User",
    "UserRole",
    "Workspace",
]

fit_identifier_limit(Base.metadata)
