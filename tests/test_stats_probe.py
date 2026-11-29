"""Dashboard probes: telling 'not supported' apart from 'broken', and spotting endpoint-wide failures."""

from unittest.mock import MagicMock, patch

import boto3
import pytest
from botocore.exceptions import ClientError, EndpointConnectionError, PaginationError, SSLError
from botocore.stub import Stubber
from fastapi.testclient import TestClient

from backend.aws_errors import ClassifiedError, ErrorKind
from backend.cache import cache
from backend.main import app
from backend.routes import stats
from backend.routes.common import EndpointInfo
from backend.routes.stats import _probe_service, _service_result, collect_stats, count_items, list_items, summarize_problem
from tests.fake_endpoint import FakeEndpoint, ministack_s3_fallback


def not_implemented(operation="ListThings") -> ClientError:
    return ClientError(
        {"Error": {"Code": "NotImplemented", "Message": ""}, "ResponseMetadata": {"HTTPStatusCode": 501}}, operation
    )


def rejected() -> ClientError:
    return ClientError(
        {"Error": {"Code": "InvalidClientTokenId", "Message": "bad"}, "ResponseMetadata": {"HTTPStatusCode": 403}},
        "ListThings",
    )


def err(kind: ErrorKind, message="m") -> ClassifiedError:
    return ClassifiedError(kind, message)


class TestServiceResult:
    def test_all_good(self):
        assert _service_result({"buckets": 2}, {}) == {"status": "available", "resources": {"buckets": 2}}

    def test_partial_failure_keeps_the_service_available(self):
        result = _service_result({"instances": 3}, {"vpcs": err(ErrorKind.NOT_IMPLEMENTED)})
        assert result["status"] == "available"
        assert result["resources"] == {"instances": 3, "vpcs": 0}
        assert result["errors"]["vpcs"]["kind"] == "not_implemented"

    def test_everything_not_implemented_is_unsupported(self):
        result = _service_result({}, {"a": err(ErrorKind.NOT_IMPLEMENTED), "b": err(ErrorKind.NOT_IMPLEMENTED)})
        assert result["status"] == "unsupported"
        assert result["error"]["kind"] == "not_implemented"

    def test_unavailable_prefers_the_connection_error(self):
        result = _service_result(
            {}, {"a": err(ErrorKind.NOT_IMPLEMENTED), "b": err(ErrorKind.OTHER), "c": err(ErrorKind.TLS)}
        )
        assert result["status"] == "unavailable"
        assert result["error"]["kind"] == "tls"

    def test_unavailable_prefers_a_real_error_over_not_implemented(self):
        result = _service_result({}, {"a": err(ErrorKind.NOT_IMPLEMENTED), "b": err(ErrorKind.OTHER, "500")})
        assert result["error"] == {"kind": "other", "message": "500"}


class TestProbeService:
    @patch("backend.routes.stats.get_client")
    def test_counts_resources(self, mock_get_client):
        mock_get_client.return_value.list_buckets.return_value = {"Buckets": [{}, {}]}
        assert _probe_service("s3", "http://x:4566") == ("s3", {"status": "available", "resources": {"buckets": 2}})

    @patch("backend.routes.stats.get_client")
    def test_unsupported_service(self, mock_get_client):
        mock_get_client.return_value.list_work_groups.side_effect = not_implemented("ListWorkGroups")
        name, result = _probe_service("athena", "https://127.0.0.1:9297")
        assert name == "athena"
        assert result["status"] == "unsupported"
        assert result["error"]["operation"] == "ListWorkGroups"

    @patch("backend.routes.stats.get_client")
    def test_failure_building_the_client_is_classified_too(self, mock_get_client):
        mock_get_client.side_effect = SSLError(endpoint_url="https://x", error="bad cert")
        _, result = _probe_service("s3", "https://x:1")
        assert result["status"] == "unavailable"
        assert result["error"]["kind"] == "tls"

    @patch("backend.routes.stats.get_client")
    def test_forwards_tls_settings(self, mock_get_client):
        mock_get_client.return_value.list_buckets.return_value = {"Buckets": []}
        _probe_service("s3", "https://x:1", None, ca_bundle="/ca.pem", tls_verify=True)
        assert mock_get_client.call_args.kwargs["ca_bundle"] == "/ca.pem"

    @pytest.mark.parametrize("service", ["codepipeline", "xray", "verifiedpermissions", "bedrock"])
    def test_a_service_the_endpoint_hands_to_s3_is_unsupported(self, service):
        # MiniStack gives requests for APIs it doesn't serve to S3, which refuses them.
        with FakeEndpoint(handler=ministack_s3_fallback) as endpoint:
            _, result = _probe_service(service, endpoint.url)
        assert result["status"] == "unsupported"
        assert result["error"]["kind"] == "not_implemented"


class TestSummarizeProblem:
    def unavailable(self, kind: str, message="m"):
        return {"status": "unavailable", "resources": {}, "error": {"kind": kind, "message": message}}

    def test_one_banner_when_every_service_fails_to_connect(self):
        services = {name: self.unavailable("credentials", "rejected") for name in ("s3", "sqs", "sns")}
        assert summarize_problem(services) == {"kind": "credentials", "message": "rejected"}

    def test_none_when_anything_answered(self):
        services = {"s3": {"status": "available", "resources": {}}, "sqs": self.unavailable("unreachable")}
        assert summarize_problem(services) is None

    def test_none_when_failures_are_per_service(self):
        services = {
            "s3": {"status": "unsupported", "resources": {}, "error": {"kind": "not_implemented", "message": "x"}},
            "sqs": self.unavailable("other"),
        }
        assert summarize_problem(services) is None

    def test_most_common_endpoint_error_wins(self):
        services = {
            "a": self.unavailable("tls", "cert"),
            "b": self.unavailable("tls", "cert"),
            "c": self.unavailable("unreachable", "down"),
        }
        assert summarize_problem(services)["kind"] == "tls"

    def test_empty(self):
        assert summarize_problem({}) is None


class TestCollectStats:
    def test_aggregates_and_reports_the_problem(self, monkeypatch):
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", "s3,sqs")
        with patch("backend.routes.stats.get_client") as mock_get_client:
            mock_get_client.side_effect = EndpointConnectionError(endpoint_url="http://localhost:4566")
            result = collect_stats(EndpointInfo(url="http://localhost:4566", region=None))
        assert list(result["services"]) == ["s3", "sqs"]
        assert result["total_resources"] == 0
        assert result["problem"]["kind"] == "unreachable"

    def test_no_services_enabled(self, monkeypatch):
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", " , ")
        result = collect_stats(EndpointInfo(url="http://localhost:4566", region=None))
        assert result["services"] == {} and result["problem"] is None


class TestStatsRoute:
    @pytest.fixture
    def client(self):
        return TestClient(app)

    def test_response_has_problem_field(self, client, monkeypatch):
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", "sqs")
        stats.cache.delete_by_prefix("http://probe-test:4566:")
        with patch("backend.routes.stats.get_client") as mock_get_client:
            mock_get_client.return_value.list_queues.side_effect = rejected()
            data = client.get("/api/stats?endpoint=http://probe-test:4566").json()
        assert data["services"]["sqs"]["status"] == "unavailable"
        assert data["problem"]["kind"] == "credentials"

    def test_cache_is_per_endpoint_identity(self, client, monkeypatch):
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", "s3")
        stats.cache.delete_by_prefix("http://probe-test:4566:")
        with patch("backend.routes.stats.get_client") as mock_get_client:
            mock_get_client.return_value.list_buckets.return_value = {"Buckets": []}
            client.get("/api/stats?endpoint=http://probe-test:4566")
            client.get("/api/stats?endpoint=http://probe-test:4566")
        assert mock_get_client.call_count == 1


def test_probe_reuses_endpoint_info_kwargs():
    ep = EndpointInfo(url="https://x:1", region="eu-west-1", tls_verify=False)
    with patch("backend.routes.stats._probe_service", return_value=("s3", {"status": "available", "resources": {}})) as probe:
        with patch.object(stats, "STACKPORT_SERVICES", "s3"):
            collect_stats(ep)
    args, kwargs = probe.call_args
    assert args == ("s3", "https://x:1", "eu-west-1")
    assert kwargs["tls_verify"] is False
    assert kwargs["count_scope"] == ep.cache_scope()


class TestFailingFast:
    """A dead endpoint shouldn't cost one timeout per resource type and service."""

    @patch("backend.routes.stats.get_client")
    def test_a_service_stops_at_the_first_connection_failure(self, mock_get_client):
        mock_get_client.side_effect = EndpointConnectionError(endpoint_url="http://localhost:4566")
        _, result = _probe_service("ec2", "http://localhost:4566")
        assert mock_get_client.call_count == 1
        assert result["status"] == "unavailable" and result["error"]["kind"] == "unreachable"

    @patch("backend.routes.stats.get_client")
    def test_not_implemented_doesnt_stop_the_other_types(self, mock_get_client):
        mock_get_client.return_value.describe_instances.side_effect = not_implemented("DescribeInstances")
        mock_get_client.return_value.describe_security_groups.return_value = {"SecurityGroups": [{}]}
        _, result = _probe_service("ec2", "http://localhost:4566")
        assert result["status"] == "available"
        assert result["resources"]["security_groups"] == 1

    def test_pending_services_are_skipped_once_the_endpoint_is_down(self, monkeypatch):
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", "s3,sqs,sns,dynamodb")
        monkeypatch.setattr(stats, "STACKPORT_PROBE_WORKERS", 1)
        with patch("backend.routes.stats.get_client") as mock_get_client:
            mock_get_client.side_effect = EndpointConnectionError(endpoint_url="http://localhost:4566")
            result = collect_stats(EndpointInfo(url="http://localhost:4566", region=None))
        assert mock_get_client.call_count == 1
        assert set(result["services"]) == {"s3", "sqs", "sns", "dynamodb"}
        assert all(svc["status"] == "unavailable" for svc in result["services"].values())
        assert result["problem"]["kind"] == "unreachable"


def test_stats_cache_key_includes_tls_settings(monkeypatch):
    monkeypatch.setattr(stats, "STACKPORT_SERVICES", "s3")
    seen = []
    monkeypatch.setattr(stats.cache, "get", lambda key: seen.append(key))
    monkeypatch.setattr(stats.cache, "set", lambda *_a, **_k: None)
    with patch("backend.routes.stats.get_client") as mock_get_client:
        mock_get_client.return_value.list_buckets.return_value = {"Buckets": []}
        stats.get_stats(EndpointInfo(url="https://x:1", region=None))
        stats.get_stats(EndpointInfo(url="https://x:1", region=None, ca_bundle="/ca.pem"))
    assert seen[0] != seen[1]


class TestMissingAwsEmulatorFolder:
    URL = "https://127.0.0.1:9297"
    NO_CREDENTIALS = {"kind": "credentials", "message": "StackPort has no credentials to sign requests to this endpoint.", "hint": "generic"}

    def test_hint_points_at_the_folder(self, tmp_path, monkeypatch):
        monkeypatch.setattr(stats.aws_emulator.config, "STACKPORT_AWS_EMULATOR_DIR", tmp_path / "emulator")
        problem = stats._explain_aws_emulator_problem(EndpointInfo(url=self.URL, region=None), self.NO_CREDENTIALS)
        assert "can't find that folder" in problem["hint"]
        assert problem["message"] == self.NO_CREDENTIALS["message"]

    def test_left_alone_when_the_folder_exists(self, tmp_path, monkeypatch):
        (tmp_path / "emulator" / "9297").mkdir(parents=True)
        monkeypatch.setattr(stats.aws_emulator.config, "STACKPORT_AWS_EMULATOR_DIR", tmp_path / "emulator")
        assert stats._explain_aws_emulator_problem(EndpointInfo(url=self.URL, region=None), self.NO_CREDENTIALS) == self.NO_CREDENTIALS

    def test_left_alone_for_endpoints_configured_by_hand(self, tmp_path, monkeypatch):
        monkeypatch.setattr(stats.aws_emulator.config, "STACKPORT_AWS_EMULATOR_DIR", tmp_path / "emulator")
        ep = EndpointInfo(url=self.URL, region=None, ca_bundle="/ca.pem")
        assert stats._explain_aws_emulator_problem(ep, self.NO_CREDENTIALS) == self.NO_CREDENTIALS

    def test_left_alone_for_a_plain_http_emulator(self):
        ep = EndpointInfo(url="http://localhost:4566", region=None)
        assert stats._explain_aws_emulator_problem(ep, self.NO_CREDENTIALS) == self.NO_CREDENTIALS

    def test_left_alone_when_the_server_isnt_tls(self, tmp_path, monkeypatch):
        monkeypatch.setattr(stats.aws_emulator.config, "STACKPORT_AWS_EMULATOR_DIR", tmp_path / "emulator")
        not_tls = {"kind": "tls", "message": "The endpoint didn't answer with TLS.", "hint": "use http"}
        assert stats._explain_aws_emulator_problem(EndpointInfo(url=self.URL, region=None), not_tls) == not_tls


class TestWhenNotToSkip:
    def test_real_aws_keeps_probing_other_services(self, monkeypatch):
        # A region without SES: its own host doesn't exist, the others are fine.
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", "ses,s3")
        monkeypatch.setattr(stats, "STACKPORT_PROBE_WORKERS", 1)

        def client(service, **_kwargs):
            fake = MagicMock()
            if service == "ses":
                fake.list_identities.side_effect = EndpointConnectionError(endpoint_url="https://email.ap-east-1.amazonaws.com")
            else:
                fake.list_buckets.return_value = {"Buckets": [{}]}
            return fake

        with patch("backend.routes.stats.get_client", side_effect=client):
            result = collect_stats(EndpointInfo(url=None, region="ap-east-1"))
        assert result["services"]["s3"]["status"] == "available"
        assert result["problem"] is None

    def test_credentials_errors_dont_cancel_other_services(self, monkeypatch):
        monkeypatch.setattr(stats, "STACKPORT_SERVICES", "s3,sqs")
        monkeypatch.setattr(stats, "STACKPORT_PROBE_WORKERS", 1)
        with patch("backend.routes.stats.get_client") as mock_get_client:
            mock_get_client.return_value.list_buckets.side_effect = rejected()
            mock_get_client.return_value.list_queues.return_value = {"QueueUrls": ["q"]}
            result = collect_stats(EndpointInfo(url="http://localhost:4566", region=None))
        assert result["services"]["sqs"]["status"] == "available"


def test_aws_emulator_ca_that_doesnt_verify(tmp_path, monkeypatch):
    # The folder is there and StackPort trusts its ca.pem, yet the certificate failed:
    # a CA bundle won't help, restarting will.
    run = tmp_path / "emulator" / "9297"
    run.mkdir(parents=True)
    (run / "ca.pem").write_text("cert")
    monkeypatch.setattr(stats.aws_emulator.config, "STACKPORT_AWS_EMULATOR_DIR", tmp_path / "emulator")
    untrusted = {"kind": "tls", "message": "StackPort doesn't trust the endpoint's TLS certificate.", "hint": "set a CA bundle"}
    problem = stats._explain_aws_emulator_problem(EndpointInfo(url="https://127.0.0.1:9297", region=None), untrusted)
    assert "Restart the emulator" in problem["hint"]
    assert "CA bundle" not in problem["hint"]


def stubbed_client(service: str):
    """A real client for ``service`` that never leaves the process: Stubber answers it."""
    return boto3.client(
        service,
        region_name="us-east-1",
        endpoint_url="http://127.0.0.1:9",
        aws_access_key_id="test",
        aws_secret_access_key="test",
    )


class TestFollowingPages:
    def test_every_page_is_listed(self):
        sqs = stubbed_client("sqs")
        with Stubber(sqs) as stubber:
            stubber.add_response("list_queues", {"QueueUrls": ["q1", "q2"], "NextToken": "t1"}, {"MaxResults": 1000})
            stubber.add_response("list_queues", {"QueueUrls": ["q3"]}, {"MaxResults": 1000, "NextToken": "t1"})
            assert list_items(sqs, "sqs", "list_queues", "QueueUrls") == ["q1", "q2", "q3"]
            stubber.assert_no_pending_responses()

    def test_a_marker_without_more_to_come_ends_the_list(self):
        # KMS says whether it cut the list short; a marker alone isn't another page.
        kms = stubbed_client("kms")
        with Stubber(kms) as stubber:
            stubber.add_response("list_keys", {"Keys": [{"KeyId": "k1"}], "NextMarker": "m1", "Truncated": False}, {"Limit": 1000})
            assert list_items(kms, "kms", "list_keys", "Keys") == [{"KeyId": "k1"}]
            stubber.assert_no_pending_responses()

    def test_firehose_carries_on_after_the_last_name(self):
        firehose = stubbed_client("firehose")
        with Stubber(firehose) as stubber:
            stubber.add_response(
                "list_delivery_streams", {"DeliveryStreamNames": ["a", "b"], "HasMoreDeliveryStreams": True}, {"Limit": 10000}
            )
            stubber.add_response(
                "list_delivery_streams",
                {"DeliveryStreamNames": ["c"], "HasMoreDeliveryStreams": False},
                {"Limit": 10000, "ExclusiveStartDeliveryStreamName": "b"},
            )
            assert list_items(firehose, "firehose", "list_delivery_streams", "DeliveryStreamNames") == ["a", "b", "c"]
            stubber.assert_no_pending_responses()

    def test_each_parent_has_its_pages_followed(self):
        events = stubbed_client("events")
        with Stubber(events) as stubber:
            stubber.add_response("list_event_buses", {"EventBuses": [{"Name": "default"}, {"Name": "orders"}]}, {"Limit": 100})
            stubber.add_response("list_rules", {"Rules": [{"Name": "r1"}], "NextToken": "n1"}, {"EventBusName": "default", "Limit": 100})
            stubber.add_response(
                "list_rules", {"Rules": [{"Name": "r2"}]}, {"EventBusName": "default", "Limit": 100, "NextToken": "n1"}
            )
            stubber.add_response("list_rules", {"Rules": [{"Name": "r3"}]}, {"EventBusName": "orders", "Limit": 100})
            assert list_items(events, "events", "list_rules", "Rules") == [
                {"EventBusName": "default", "Name": "r1"},
                {"EventBusName": "default", "Name": "r2"},
                {"EventBusName": "orders", "Name": "r3"},
            ]
            stubber.assert_no_pending_responses()

    def test_the_same_token_twice_is_an_error_not_a_loop(self):
        sqs = stubbed_client("sqs")
        with Stubber(sqs) as stubber:
            stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000})
            stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000, "NextToken": "t1"})
            with pytest.raises(PaginationError):
                list_items(sqs, "sqs", "list_queues", "QueueUrls")


@pytest.fixture
def count_key():
    key = "test-scope:counts:sqs:queues"
    cache.delete(key)
    yield key
    cache.delete(key)


class TestCounting:
    """The live stats ask for the first page each time, and count longer lists once a minute."""

    def test_a_list_that_fits_on_one_page_takes_one_call(self, count_key):
        sqs = stubbed_client("sqs")
        with Stubber(sqs) as stubber:
            stubber.add_response("list_queues", {"QueueUrls": ["q1", "q2"]}, {"MaxResults": 1000})
            assert count_items(sqs, "sqs", "list_queues", "QueueUrls", count_key) == 2
            stubber.assert_no_pending_responses()
        assert cache.get(count_key) is None

    def test_a_longer_list_is_counted_in_full_then_kept(self, count_key):
        sqs = stubbed_client("sqs")
        first_page = ({"QueueUrls": ["q1", "q2"], "NextToken": "t1"}, {"MaxResults": 1000})
        last_page = ({"QueueUrls": ["q3"]}, {"MaxResults": 1000, "NextToken": "t1"})
        with Stubber(sqs) as stubber:
            # The first page shows there's more, so every page is listed.
            for answer, params in (first_page, first_page, last_page):
                stubber.add_response("list_queues", answer, params)
            assert count_items(sqs, "sqs", "list_queues", "QueueUrls", count_key) == 3
            stubber.assert_no_pending_responses()

            # Within the minute, the first page alone: it still shows more, so the count is kept.
            stubber.add_response("list_queues", *first_page)
            assert count_items(sqs, "sqs", "list_queues", "QueueUrls", count_key) == 3
            stubber.assert_no_pending_responses()

            # Once the list fits on one page again, its count is exact right away.
            stubber.add_response("list_queues", {"QueueUrls": ["q1"]}, {"MaxResults": 1000})
            assert count_items(sqs, "sqs", "list_queues", "QueueUrls", count_key) == 1
            stubber.assert_no_pending_responses()

    def test_the_kept_count_lasts_a_minute(self, count_key, monkeypatch):
        sqs = stubbed_client("sqs")
        set_calls = []
        monkeypatch.setattr(stats.cache, "set", lambda key, value, ttl=None: set_calls.append((key, value, ttl)))
        with Stubber(sqs) as stubber:
            stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000})
            stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000})
            stubber.add_response("list_queues", {"QueueUrls": ["q2"]}, {"MaxResults": 1000, "NextToken": "t1"})
            count_items(sqs, "sqs", "list_queues", "QueueUrls", count_key)
        assert set_calls == [(count_key, 2, 60)]

    def test_without_a_key_every_page_is_counted(self):
        sqs = stubbed_client("sqs")
        with Stubber(sqs) as stubber:
            stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000})
            stubber.add_response("list_queues", {"QueueUrls": ["q2"]}, {"MaxResults": 1000, "NextToken": "t1"})
            assert count_items(sqs, "sqs", "list_queues", "QueueUrls") == 2
            stubber.assert_no_pending_responses()

    def test_a_parent_with_more_rules_than_a_page_counts_them_all(self):
        events = stubbed_client("events")
        key = "test-scope:counts:events:rules"
        cache.delete(key)
        try:
            with Stubber(events) as stubber:
                buses = ({"EventBuses": [{"Name": "default"}]}, {"Limit": 100})
                rules_page = ({"Rules": [{"Name": "r1"}], "NextToken": "n1"}, {"EventBusName": "default", "Limit": 100})
                rules_rest = ({"Rules": [{"Name": "r2"}]}, {"EventBusName": "default", "Limit": 100, "NextToken": "n1"})
                stubber.add_response("list_event_buses", *buses)
                stubber.add_response("list_rules", *rules_page)
                stubber.add_response("list_event_buses", *buses)
                stubber.add_response("list_rules", *rules_page)
                stubber.add_response("list_rules", *rules_rest)
                assert count_items(events, "events", "list_rules", "Rules", key) == 2
                stubber.assert_no_pending_responses()
        finally:
            cache.delete(key)

    @patch("backend.routes.stats.get_client")
    def test_the_probe_keeps_counts_per_endpoint(self, mock_get_client):
        sqs = stubbed_client("sqs")
        mock_get_client.return_value = sqs
        scope = EndpointInfo(url="http://localhost:4566", region=None).cache_scope()
        key = f"{scope}:counts:sqs:queues"
        cache.delete(key)
        try:
            with Stubber(sqs) as stubber:
                stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000})
                stubber.add_response("list_queues", {"QueueUrls": ["q1"], "NextToken": "t1"}, {"MaxResults": 1000})
                stubber.add_response("list_queues", {"QueueUrls": ["q2"]}, {"MaxResults": 1000, "NextToken": "t1"})
                _, result = _probe_service("sqs", "http://localhost:4566", count_scope=scope)
            assert result["resources"] == {"queues": 2}
            assert cache.get(key) == 2
        finally:
            cache.delete(key)
