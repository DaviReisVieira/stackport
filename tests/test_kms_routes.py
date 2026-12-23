"""Tests for KMS API routes."""

import os

os.environ.setdefault("AWS_ENDPOINT_URL", "http://localhost:4566")

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from backend.main import app

client = TestClient(app)

NOW = datetime(2024, 6, 1, tzinfo=timezone.utc)
from botocore.exceptions import ClientError


class TestListKeys:
    @patch("backend.routes.kms.get_client")
    def test_list_keys_empty(self, mock_get_client):
        mock_paginator = MagicMock()

        mock_paginator.paginate.return_value = [{"Keys": []}]

        response = client.get("/api/kms/keys")

        assert response.status_code == 200
        data = response.json()
        assert data["keys"] == []

    @patch("backend.routes.kms.get_client")
    def test_list_keys_with_data(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms

        mock_paginator = MagicMock()

        mock_paginator.paginate.return_value = [
            {
                "Keys": [
                    {
                        "KeyId": "test-id",
                        "KeyArn": "arn:aws:kms:us-east-1:000000000000:key/test-id",
                    }
                ]
            }
        ]

        mock_kms.get_paginator.return_value = mock_paginator

        mock_kms.describe_key.return_value = {
            "KeyMetadata": {
                "AWSAccountId": "000000000000",
                "KeyId": "test-id",
                "Arn": "arn:aws:kms:us-east-1:000000000000:key/test-id",
                "CreationDate": NOW,
                "Enabled": True,
                "KeyUsage": "ENCRYPT_DECRYPT",
                "KeyState": "Enabled",
                "Origin": "AWS_KMS",
                "KeyManager": "CUSTOMER",
                "CustomerMasterKeySpec": "SYMMETRIC_DEFAULT",
                "KeySpec": "SYMMETRIC_DEFAULT",
                "EncryptionAlgorithms": ["SYMMETRIC_DEFAULT"],
            }
        }

        response = client.get("/api/kms/keys")

        assert response.status_code == 200
        data = response.json()
        assert data["keys"][0]["keyID"] == "test-id"
        assert (
            data["keys"][0]["keyArn"]
            == "arn:aws:kms:us-east-1:000000000000:key/test-id"
        )


def _key_metadata(key_id: str, **overrides) -> dict:
    metadata = {
        "AWSAccountId": "000000000000",
        "KeyId": key_id,
        "Arn": f"arn:aws:kms:us-east-1:000000000000:key/{key_id}",
        "CreationDate": NOW,
        "Enabled": True,
        "KeyUsage": "ENCRYPT_DECRYPT",
        "KeyState": "Enabled",
        "Origin": "AWS_KMS",
        "KeyManager": "CUSTOMER",
        "KeySpec": "SYMMETRIC_DEFAULT",
    }
    metadata.update(overrides)
    return {"KeyMetadata": metadata}


ALIAS_PAGES = [
    {
        "Aliases": [
            {
                "AliasName": "alias/first",
                "AliasArn": "arn:aws:kms:us-east-1:000000000000:alias/first",
                "TargetKeyId": "key-1",
                "CreationDate": NOW,
            },
            {
                "AliasName": "alias/aws/s3",
                "AliasArn": "arn:aws:kms:us-east-1:000000000000:alias/aws/s3",
            },
        ]
    },
    {
        "Aliases": [
            {
                "AliasName": "alias/second",
                "AliasArn": "arn:aws:kms:us-east-1:000000000000:alias/second",
                "TargetKeyId": "key-1",
            },
        ]
    },
]


def _kms_with_paginators(keys_pages, aliases_pages=None, aliases_error=None):
    mock_kms = MagicMock()
    keys_paginator = MagicMock()
    keys_paginator.paginate.return_value = keys_pages
    aliases_paginator = MagicMock()
    if aliases_error is not None:
        aliases_paginator.paginate.side_effect = aliases_error
    else:
        aliases_paginator.paginate.return_value = aliases_pages or []

    def get_paginator(name):
        return {"list_keys": keys_paginator, "list_aliases": aliases_paginator}[name]

    mock_kms.get_paginator.side_effect = get_paginator
    mock_kms.describe_key.side_effect = lambda KeyId: _key_metadata(KeyId)
    return mock_kms


class TestListKeysAliases:
    @patch("backend.routes.kms.get_client")
    def test_list_keys_includes_aliases_by_target_key(self, mock_get_client):
        mock_get_client.return_value = _kms_with_paginators(
            [{"Keys": [{"KeyId": "key-1"}, {"KeyId": "key-2"}]}], ALIAS_PAGES
        )

        response = client.get("/api/kms/keys")

        assert response.status_code == 200
        keys = {k["keyID"]: k for k in response.json()["keys"]}
        assert keys["key-1"]["aliases"] == ["alias/first", "alias/second"]
        assert keys["key-2"]["aliases"] == []

    @patch("backend.routes.kms.get_client")
    def test_list_keys_still_works_when_list_aliases_fails(self, mock_get_client):
        mock_get_client.return_value = _kms_with_paginators(
            [{"Keys": [{"KeyId": "key-1"}]}],
            aliases_error=ClientError(
                {"Error": {"Code": "InvalidAction", "Message": "not implemented"}},
                "ListAliases",
            ),
        )

        response = client.get("/api/kms/keys")

        assert response.status_code == 200
        data = response.json()
        assert data["keys"][0]["keyID"] == "key-1"
        assert data["keys"][0]["aliases"] == []


class TestListAliases:
    @patch("backend.routes.kms.get_client")
    def test_list_aliases_returns_every_alias_with_its_key(self, mock_get_client):
        mock_get_client.return_value = _kms_with_paginators([], ALIAS_PAGES)

        response = client.get("/api/kms/aliases")

        assert response.status_code == 200
        aliases = response.json()["aliases"]
        assert [a["aliasName"] for a in aliases] == [
            "alias/first",
            "alias/aws/s3",
            "alias/second",
        ]
        assert aliases[0]["targetKeyId"] == "key-1"
        assert (
            aliases[0]["aliasArn"]
            == "arn:aws:kms:us-east-1:000000000000:alias/first"
        )
        assert aliases[0]["creationDate"] is not None
        assert aliases[1]["targetKeyId"] is None
        assert aliases[2]["targetKeyId"] == "key-1"

    @patch("backend.routes.kms.get_client")
    def test_list_aliases_empty(self, mock_get_client):
        mock_get_client.return_value = _kms_with_paginators([], [{"Aliases": []}])

        response = client.get("/api/kms/aliases")

        assert response.status_code == 200
        assert response.json() == {"aliases": []}

    @patch("backend.routes.kms.get_client")
    def test_list_aliases_unsupported_returns_empty(self, mock_get_client):
        mock_get_client.return_value = _kms_with_paginators(
            [],
            aliases_error=ClientError(
                {"Error": {"Code": "InvalidAction", "Message": "not implemented"}},
                "ListAliases",
            ),
        )

        response = client.get("/api/kms/aliases")

        assert response.status_code == 200
        assert response.json() == {"aliases": []}

    @patch("backend.routes.kms.get_client")
    def test_list_aliases_other_error_is_reported(self, mock_get_client):
        mock_get_client.return_value = _kms_with_paginators(
            [],
            aliases_error=ClientError(
                {"Error": {"Code": "KMSInternalException", "Message": "boom"}},
                "ListAliases",
            ),
        )

        response = client.get("/api/kms/aliases")

        assert response.status_code >= 500


class TestGetKeyDetailMetadata:
    @patch("backend.routes.kms.get_client")
    def test_returns_full_metadata(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.describe_key.return_value = _key_metadata("test-id")
        mock_kms.list_resource_tags.return_value = {"Tags": []}
        mock_kms.get_key_rotation_status.return_value = {"KeyRotationEnabled": True}

        response = client.get("/api/kms/keys/test-id")

        assert response.status_code == 200
        data = response.json()
        assert data["keyId"] == "test-id"
        assert data["arn"] == "arn:aws:kms:us-east-1:000000000000:key/test-id"
        assert data["keySpec"] == "SYMMETRIC_DEFAULT"
        assert data["keyUsage"] == "ENCRYPT_DECRYPT"
        assert data["creationDate"].startswith("2024-06-01")
        assert data["keyManager"] == "CUSTOMER"
        assert data["rotationStatus"]["keyRotationEnabled"] is True

    @patch("backend.routes.kms.get_client")
    def test_rotation_status_failure_still_returns_metadata(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.describe_key.return_value = _key_metadata(
            "imported", Origin="EXTERNAL"
        )
        mock_kms.list_resource_tags.return_value = {
            "Tags": [{"TagKey": "env", "TagValue": "prod"}]
        }
        mock_kms.get_key_rotation_status.side_effect = ClientError(
            {
                "Error": {
                    "Code": "UnsupportedOperationException",
                    "Message": "imported key material",
                }
            },
            "GetKeyRotationStatus",
        )

        response = client.get("/api/kms/keys/imported")

        assert response.status_code == 200
        data = response.json()
        assert data["keyId"] == "imported"
        assert data["origin"] == "EXTERNAL"
        assert data["rotationStatus"] == {}
        assert data["tags"] == [{"TagKey": "env", "TagValue": "prod"}]

    @patch("backend.routes.kms.get_client")
    def test_tags_failure_still_returns_metadata(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.describe_key.return_value = _key_metadata("test-id")
        mock_kms.list_resource_tags.side_effect = ClientError(
            {"Error": {"Code": "AccessDeniedException", "Message": "denied"}},
            "ListResourceTags",
        )
        mock_kms.get_key_rotation_status.return_value = {"KeyRotationEnabled": False}

        response = client.get("/api/kms/keys/test-id")

        assert response.status_code == 200
        data = response.json()
        assert data["keyId"] == "test-id"
        assert data["tags"] == []
        assert data["rotationStatus"]["keyRotationEnabled"] is False


class TestGetKeyDetail:
    @patch("backend.routes.kms.get_client")
    def test_get_key_detail(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.describe_key.return_value = {
            "KeyMetadata": {
                "AWSAccountId": "000000000000",
                "KeyId": "test-id",
                "Arn": "arn:aws:kms:us-east-1:000000000000:key/test-id",
                "CreationDate": NOW,
                "Enabled": True,
                "KeyUsage": "ENCRYPT_DECRYPT",
                "KeyState": "Enabled",
                "Origin": "AWS_KMS",
                "KeyManager": "CUSTOMER",
                "CustomerMasterKeySpec": "SYMMETRIC_DEFAULT",
                "KeySpec": "SYMMETRIC_DEFAULT",
                "EncryptionAlgorithms": ["SYMMETRIC_DEFAULT"],
            }
        }
        mock_kms.list_resource_tags.return_value = {"Tags": []}
        mock_kms.get_key_rotation_status.return_value = {"KeyRotationEnabled": False}

        response = client.get("/api/kms/keys/test-id")

        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "Enabled"
        assert data["tags"] == []
        assert data["rotationStatus"].get("keyRotationEnabled") is False

    @patch("backend.routes.kms.get_client")
    def test_get_key_detail_not_found(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.describe_key.side_effect = ClientError(
            error_response={
                "Error": {"Code": "NotFoundException"}
            },
            operation_name="DescribeKey",
        )

        response = client.get("/api/kms/keys/key-nonexistent")
        print(response.text)
        assert response.status_code == 404


class TestGetKeyPolicy:
    @patch("backend.routes.kms.get_client")
    def test_get_key_policy(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.get_key_policy.return_value = {
            "Policy": '{"Version":"2012-10-17","Statement":[{"Sid":"Enable IAM User Permissions","Effect":"Allow","Principal":{"AWS":"arn:aws:iam::000000000000:root"},"Action":"kms:*","Resource":"*"}]}',
            "PolicyName": "default",
        }

        response = client.get("/api/kms/keys/test-id/policy")

        assert response.status_code == 200
        data = response.json()
        assert data["Version"] == "2012-10-17"
        assert data["Statement"] == [
            {
                "Sid": "Enable IAM User Permissions",
                "Effect": "Allow",
                "Principal": {"AWS": "arn:aws:iam::000000000000:root"},
                "Action": "kms:*",
                "Resource": "*",
            }
        ]

    @patch("backend.routes.kms.get_client")
    def test_get_key_policy_not_found(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_kms.get_key_policy.side_effect = ClientError(
            error_response={
                "Error": {"Code": "NotFoundException"}
            },
            operation_name="GetKeyPolicy",
        )
        response = client.get("/api/kms/keys/test-id/policy")
        assert response.status_code == 404


class TestListGrants:
    @patch("backend.routes.kms.get_client")
    def test_list_grants(self, mock_get_client):
        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms
        mock_paginator = MagicMock()
        mock_kms.get_paginator.return_value = mock_paginator

        mock_paginator.paginate.return_value = [{
            "Grants": [
                {
                    "KeyId": "arn:aws:kms:us-east-1:000000000000:key/test-key",
                    "GrantId": "test-id",
                    "CreationDate": NOW,
                    "GranteePrincipal": "arn:aws:iam::000000000000:user/test-user",
                    "Operations": ["Encrypt", "Decrypt"],
                }
            ]
        }]

        response = client.get("/api/kms/keys/test-key/grants")
        assert response.status_code == 200
        data = response.json()
        assert data[0]["grantID"] == "test-id"
        assert data[0]["grantee"] == "arn:aws:iam::000000000000:user/test-user"

    @patch("backend.routes.kms.get_client")
    def test_list_grants_empty(self, mock_get_client):
        mock_paginator = MagicMock()

        mock_paginator.paginate.return_value = [{"Grants": []}]

        response = client.get("/api/kms/keys/test-key/grants")

        assert response.status_code == 200

    @patch("backend.routes.kms.get_client")
    def test_list_grants_not_found(self, mock_get_client):
        mock_kms = MagicMock()
        mock_paginator = MagicMock()
        mock_kms.get_paginator.return_value = mock_paginator
        mock_get_client.return_value = mock_kms
        mock_paginator.paginate.side_effect = ClientError(
            error_response={
                "Error": {"Code": "NotFoundException"}
            },
            operation_name="ListGrants",
        )
        response = client.get("/api/kms/keys/test-key/grants")

        assert response.status_code == 404


class TestGetAliasesDetail:
    @patch("backend.routes.kms.get_client")
    def test_get_aliases_detail(self, mock_get_client):
        mock_paginator = MagicMock()

        mock_kms = MagicMock()
        mock_get_client.return_value = mock_kms

        mock_kms.get_paginator.return_value = mock_paginator

        mock_paginator.paginate.return_value = [{
            "Aliases": [
                {
                    "AliasName": "alias/test-alias",
                    "AliasArn": "arn:aws:kms:us-east-1:000000000000:alias/test-alias",
                    "TargetKeyId": "test-key",
                    "CreationDate": NOW,
                }
            ]
        }]

        response = client.get("/api/kms/keys/test-key/aliases")

        assert response.status_code == 200
        data = response.json()
        assert data[0]["aliasName"] == "alias/test-alias"
        assert (
            data[0]["aliasArn"] == "arn:aws:kms:us-east-1:000000000000:alias/test-alias"
        )

    @patch("backend.routes.kms.get_client")
    def test_get_aliases_detail_empty(self, mock_get_client):
        mock_paginator = MagicMock()

        mock_paginator.paginate.return_value = [{"Aliases": []}]

        response = client.get("/api/kms/keys/test-key/aliases")

        assert response.status_code == 200

    @patch("backend.routes.kms.get_client")
    def test_get_aliases_not_found(self, mock_get_client):
        mock_kms = MagicMock()
        mock_paginator = MagicMock()
        mock_kms.get_paginator.return_value = mock_paginator
        mock_get_client.return_value = mock_kms
        mock_paginator.paginate.side_effect = ClientError(
            error_response={
                "Error": {"Code": "NotFoundException"}
            },
            operation_name="ListAliases",
        )
        response = client.get("/api/kms/keys/test-key/aliases")

        assert response.status_code == 404
