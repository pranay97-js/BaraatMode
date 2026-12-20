"""Authentication, RBAC, and guest token digest verification (SEC-01..SEC-03)."""
import hashlib
import math
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from fastapi import Depends, Header, HTTPException, Request

from api.config import Settings, build_repository, get_settings
from shared.clocks import wall_now
from shared.repository import invite_pk, wedding_pk


@dataclass(frozen=True)
class StaffActor:
    actor_id: str
    role: Literal["Host", "Usher"]
    wedding_ids: tuple[str, ...]


@dataclass(frozen=True)
class GuestActor:
    wedding_id: str
    household_id: str
    invite_id: str


def _parse_bearer(authorization: str | None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Missing bearer token"})
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Empty bearer token"})
    return token


def require_staff(
    wedding_id: str,
    request: Request,
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> StaffActor:
    token = _parse_bearer(authorization)
    if settings.auth_mode == "local-dev":
        if settings.app_env not in ("local", "test"):
            raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Local auth disabled"})
        if token == f"dev-host:{wedding_id}" or token == "dev-host:*":
            return StaffActor(actor_id="local-host", role="Host", wedding_ids=(wedding_id,))
        if token == f"dev-usher:{wedding_id}" or token == "dev-usher:*":
            return StaffActor(actor_id="local-usher", role="Usher", wedding_ids=(wedding_id,))
        raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Invalid staff token or wedding"})

    if settings.auth_mode == "cognito":
        aws_event = request.scope.get("aws.event") or {}
        claims = aws_event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims")
        if not isinstance(claims, dict):
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Missing verified Cognito JWT claims"})
        if claims.get("token_use") != "access":
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Cognito access token required"})
        sub = str(claims.get("sub") or "").strip()
        if not sub:
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Missing Cognito subject"})
        expected_iss = f"https://cognito-idp.{settings.aws_region}.amazonaws.com/{settings.cognito_user_pool_id}"
        if claims.get("iss") != expected_iss:
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Invalid Cognito issuer"})
        client_id = claims.get("client_id")
        if not isinstance(client_id, str) or not client_id or client_id != settings.cognito_client_id:
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Invalid Cognito client_id"})
        raw_exp = claims.get("exp")
        if raw_exp is None or isinstance(raw_exp, bool):
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Missing Cognito expiry"})
        try:
            exp_val = float(raw_exp)
        except (TypeError, ValueError) as exc:
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Malformed Cognito expiry"}) from exc
        if not math.isfinite(exp_val):
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Invalid Cognito expiry"})
        if exp_val <= wall_now().timestamp():
            raise HTTPException(status_code=401, detail={"code": "TOKEN_EXPIRED", "message": "Cognito token expired"})
        raw_groups = claims.get("cognito:groups") or []
        if isinstance(raw_groups, str):
            raw_groups = [g.strip(" []") for g in raw_groups.split(",") if g.strip(" []")]
        role: Literal["Host", "Usher"] | None = "Host" if "Host" in raw_groups else ("Usher" if "Usher" in raw_groups else None)
        if not role:
            raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Staff role required"})

        # Trusted server-side membership lookup (require explicit boolean active=True)
        repo = build_repository(settings)
        membership = repo.get(wedding_pk(wedding_id), f"STAFF#{sub}")
        if not isinstance(membership, dict) or membership.get("active") is not True:
            raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Wedding membership denied"})
        if membership.get("role") != role:
            raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Staff role mismatch"})
        return StaffActor(actor_id=sub, role=role, wedding_ids=(wedding_id,))

    raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Unsupported auth mode"})


def require_host(actor: StaffActor = Depends(require_staff)) -> StaffActor:
    if actor.role != "Host":
        raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Host role required"})
    return actor


def verify_guest_token(repo, raw_token: str) -> GuestActor:
    digest = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    record = repo.get(invite_pk(digest), "META")
    if not record or record.get("revoked"):
        raise HTTPException(status_code=401, detail={"code": "INVITE_INVALID", "message": "Invite invalid or revoked"})
    expiry = datetime.fromisoformat(record["expiry"])
    if expiry <= wall_now():
        raise HTTPException(status_code=401, detail={"code": "INVITE_EXPIRED", "message": "Invite expired"})
    return GuestActor(
        wedding_id=record["weddingId"],
        household_id=record["householdId"],
        invite_id=record["inviteId"],
    )
