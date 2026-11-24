from fastapi import APIRouter, Depends, HTTPException
from backend.routes.common import EndpointInfo, get_endpoint_info
from backend.aws_client import get_client
import json, logging
from botocore.exceptions import ClientError

router = APIRouter()

logger = logging.getLogger(__name__)


def _list_all_aliases(client) -> list[dict]:
    """Return every alias in the account and region with the key it targets."""
    paginator = client.get_paginator("list_aliases")
    all_aliases = []
    for page in paginator.paginate():
        for alias in page.get("Aliases", []):
            all_aliases.append(
                {
                    "aliasName": alias["AliasName"],
                    "aliasArn": alias.get("AliasArn"),
                    "targetKeyId": alias.get("TargetKeyId"),
                    "creationDate": alias.get("CreationDate"),
                }
            )
    return all_aliases


def _aliases_by_key(client) -> dict[str, list[str]]:
    """Map key IDs to their alias names, or an empty map if ListAliases fails."""
    try:
        aliases = _list_all_aliases(client)
    except Exception:
        logger.warning("Failed to list KMS aliases", exc_info=True)
        return {}
    by_key: dict[str, list[str]] = {}
    for alias in aliases:
        target = alias["targetKeyId"]
        if target:
            by_key.setdefault(target, []).append(alias["aliasName"])
    return by_key


@router.get("/keys")
def list_keys(ep: EndpointInfo = Depends(get_endpoint_info)):
    """List all KMS keys with basic information"""
    try:
        client = get_client("kms", **ep.client_kwargs())
        paginator = client.get_paginator("list_keys")

        all_keys = []

        for pages in paginator.paginate():
            for key in pages["Keys"]:
                key_id = key["KeyId"]

                metadata = client.describe_key(KeyId=key_id)["KeyMetadata"]

                all_keys.append(
                    {
                        "status": metadata["KeyState"],
                        "creationDate": metadata["CreationDate"],
                        "keySpec": metadata["KeySpec"],
                        "keyUsage": metadata["KeyUsage"],
                        "keyID": key_id,
                        "keyArn": metadata["Arn"],
                    }
                )

        if all_keys:
            aliases = _aliases_by_key(client)
            for key in all_keys:
                key["aliases"] = aliases.get(key["keyID"], [])

        return {"keys": all_keys}
    except Exception as e:
        logger.error("Failed to list keys with metadata", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/aliases")
def list_aliases(ep: EndpointInfo = Depends(get_endpoint_info)):
    """List every KMS alias and the key it points to."""
    try:
        client = get_client("kms", **ep.client_kwargs())
        return {"aliases": _list_all_aliases(client)}
    except ClientError as e:
        error_code = e.response["Error"]["Code"]
        if error_code == "InvalidAction":
            logger.warning(
                "ListAliases is not supported by the configured KMS backend",
                exc_info=True,
            )
            return {"aliases": []}
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        logger.error("Failed to list aliases", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


def _rotation_status(client, key_id: str) -> dict:
    """Rotation status for a key, or an empty dict when the call fails.

    GetKeyRotationStatus is rejected for keys with imported key material and
    keys in a custom key store, so a failure here must not hide the metadata.
    """
    try:
        rotation_status = client.get_key_rotation_status(KeyId=key_id)
    except Exception:
        logger.warning("Failed to get rotation status for %s", key_id, exc_info=True)
        return {}
    return {
        "keyRotationEnabled": rotation_status.get("KeyRotationEnabled"),
        "rotationPeriodInDays": rotation_status.get("RotationPeriodInDays"),
        "nextRotationDate": rotation_status.get("NextRotationDate"),
        "onDemandRotationStartDate": rotation_status.get("OnDemandRotationStartDate"),
    }


def _resource_tags(client, key_id: str) -> list:
    """Tags for a key, or an empty list when the call fails."""
    try:
        return client.list_resource_tags(KeyId=key_id).get("Tags", [])
    except Exception:
        logger.warning("Failed to list tags for %s", key_id, exc_info=True)
        return []


@router.get("/keys/{id}")
def get_key_detail(id: str, ep: EndpointInfo = Depends(get_endpoint_info)):
    "Get detailed information for a specific kms key."
    try:
        client = get_client("kms", **ep.client_kwargs())
        metadata = client.describe_key(KeyId=id)["KeyMetadata"]
        return {
            "keyId": metadata.get("KeyId"),
            "arn": metadata.get("Arn"),
            "keySpec": metadata.get("KeySpec"),
            "keyUsage": metadata.get("KeyUsage"),
            "creationDate": metadata.get("CreationDate"),
            "keyManager": metadata.get("KeyManager"),
            "status": metadata["KeyState"],
            "expiresAt": metadata.get("ValidTo"),
            "origin": metadata["Origin"],
            "description": metadata.get("Description"),
            "tags": _resource_tags(client, id),
            "rotationStatus": _rotation_status(client, id),
        }
    except HTTPException:
        raise
    except ClientError as e:
        error_code = e.response["Error"]["Code"]
        if error_code == "NotFoundException":
            raise HTTPException(status_code=404, detail=f"Key {id} not found")
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        logger.error("Failed to get details for %s", id, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/keys/{id}/policy")
def get_key_policy(id: str, ep: EndpointInfo = Depends(get_endpoint_info)):
    "Get key policy for a specific kms key"
    try:
        client = get_client("kms", **ep.client_kwargs())
        policy = client.get_key_policy(KeyId=id)
        policy = json.loads(policy["Policy"])
        return policy
    except HTTPException:
        raise
    except ClientError as e:
        error_code = e.response["Error"]["Code"]
        if error_code == "NotFoundException":
            raise HTTPException(status_code=404, detail=f"Key {id} not found")
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        logger.error("Failed to get policy document for %s", id, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/keys/{id}/grants")
def list_grants(id: str, ep: EndpointInfo = Depends(get_endpoint_info)):
    "List grants for a specific key"
    try:
        client = get_client("kms", **ep.client_kwargs())
        paginator = client.get_paginator("list_grants")

        all_grants = []
        for pages in paginator.paginate(KeyId=id):
            for grant in pages["Grants"]:
                all_grants.append(
                    {
                        "grantID": grant["GrantId"],
                        "grantee": grant["GranteePrincipal"],
                        "operations": grant["Operations"],
                        "creationDate": grant["CreationDate"],
                    }
                )

        return all_grants
    except HTTPException:
        raise
    except ClientError as e:
        error_code = e.response["Error"]["Code"]
        if error_code == "NotFoundException":
            raise HTTPException(status_code=404, detail=f"Key {id} not found")
        if error_code == "InvalidAction":
            logger.warning(
                "ListGrants is not supported by the configured KMS backend",
                exc_info=True,
            )
            return []
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        logger.error("Failed to list grants for %s", id, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/keys/{id}/aliases")
def get_aliases_detail(id: str, ep: EndpointInfo = Depends(get_endpoint_info)):
    try:
        client = get_client("kms", **ep.client_kwargs())
        paginator = client.get_paginator("list_aliases")

        all_aliases = []
        for pages in paginator.paginate(KeyId=id):
            for alias in pages["Aliases"]:
                all_aliases.append(
                    {
                        "aliasName": alias["AliasName"],
                        "aliasArn": alias["AliasArn"],
                        "creationDate": alias.get("CreationDate"),
                    }
                )
        return all_aliases
    except HTTPException:
        raise
    except ClientError as e:
        error_code = e.response["Error"]["Code"]
        if error_code == "NotFoundException":
            raise HTTPException(status_code=404, detail=f"Key {id} not found")
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        logger.error("Failed to get aliases for %s", id, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
