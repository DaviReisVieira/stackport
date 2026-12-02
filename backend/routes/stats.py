import functools
import importlib.metadata
import logging
import time
from collections import Counter
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import NamedTuple

import botocore.loaders
import jmespath
from botocore import xform_name
from botocore.exceptions import DataNotFoundError, PaginationError
from fastapi import APIRouter, Depends

from backend.aws_client import get_client
from backend import aws_emulator
from backend.aws_emulator import AwsEmulatorFilesError
from backend.aws_errors import ENDPOINT_KINDS, UNTRUSTED_CERTIFICATE_MESSAGE, ClassifiedError, ErrorKind, classify, shorten
from backend.cache import cache
from backend.config import (
    AWS_ENDPOINT_URL,
    AWS_REGION,
    STACKPORT_ALLOW_WRITES,
    STACKPORT_LEARN,
    STACKPORT_PROBE_WORKERS,
    STACKPORT_SERVICES,
    is_local_endpoint,
)
from backend.connection import describe_connection, plan_connection
from backend.emulator_profiles import with_profile
from backend.emulators import detect_emulator_quickly
from backend.routes.common import EndpointInfo, get_endpoint_info

logger = logging.getLogger(__name__)

router = APIRouter()

SERVICE_REGISTRY: dict[str, list[tuple[str, str, str, str]]] = {
    "s3": [("buckets", "s3", "list_buckets", "Buckets")],
    "sqs": [("queues", "sqs", "list_queues", "QueueUrls")],
    "sns": [("topics", "sns", "list_topics", "Topics")],
    "dynamodb": [("tables", "dynamodb", "list_tables", "TableNames")],
    "lambda": [("functions", "lambda", "list_functions", "Functions")],
    "iam": [
        ("roles", "iam", "list_roles", "Roles"),
        ("users", "iam", "list_users", "Users"),
        ("policies", "iam", "list_policies", "Policies"),
    ],
    "logs": [("log_groups", "logs", "describe_log_groups", "logGroups")],
    "ssm": [("parameters", "ssm", "describe_parameters", "Parameters")],
    "secretsmanager": [("secrets", "secretsmanager", "list_secrets", "SecretList")],
    "kinesis": [("streams", "kinesis", "list_streams", "StreamNames")],
    "events": [
        ("rules", "events", "list_rules", "Rules"),
        ("event_buses", "events", "list_event_buses", "EventBuses"),
    ],
    "ec2": [
        ("instances", "ec2", "describe_instances", "Reservations"),
        ("vpcs", "ec2", "describe_vpcs", "Vpcs"),
        ("subnets", "ec2", "describe_subnets", "Subnets"),
        ("security_groups", "ec2", "describe_security_groups", "SecurityGroups"),
        ("volumes", "ec2", "describe_volumes", "Volumes"),
    ],
    "route53": [("hosted_zones", "route53", "list_hosted_zones", "HostedZones")],
    "kms": [("keys", "kms", "list_keys", "Keys")],
    "cloudformation": [("stacks", "cloudformation", "list_stacks", "StackSummaries")],
    "stepfunctions": [
        ("state_machines", "stepfunctions", "list_state_machines", "stateMachines"),
    ],
    "rds": [
        ("db_instances", "rds", "describe_db_instances", "DBInstances"),
        ("db_clusters", "rds", "describe_db_clusters", "DBClusters"),
    ],
    "ecs": [
        ("clusters", "ecs", "list_clusters", "clusterArns"),
        ("task_definitions", "ecs", "list_task_definitions", "taskDefinitionArns"),
    ],
    "monitoring": [
        ("alarms", "cloudwatch", "describe_alarms", "MetricAlarms"),
        ("dashboards", "cloudwatch", "list_dashboards", "DashboardEntries"),
    ],
    # The classic SES API, like identities. AWS keeps one set of configuration
    # sets and templates behind both APIs, and every emulator StackPort supports
    # answers these calls, while LocalStack has no SES v2 and moto no v2 templates.
    "ses": [
        ("identities", "ses", "list_identities", "Identities"),
        ("configuration_sets", "ses", "list_configuration_sets", "ConfigurationSets"),
        ("email_templates", "ses", "list_templates", "TemplatesMetadata"),
    ],
    "acm": [("certificates", "acm", "list_certificates", "CertificateSummaryList")],
    "wafv2": [("web_acls", "wafv2", "list_web_acls", "WebACLs")],
    "ecr": [("repositories", "ecr", "describe_repositories", "repositories")],
    "elasticache": [("cache_clusters", "elasticache", "describe_cache_clusters", "CacheClusters")],
    "glue": [
        ("databases", "glue", "get_databases", "DatabaseList"),
        ("crawlers", "glue", "get_crawlers", "Crawlers"),
    ],
    "athena": [("workgroups", "athena", "list_work_groups", "WorkGroups")],
    "apigateway": [
        ("rest_apis", "apigateway", "get_rest_apis", "items"),
        ("apis", "apigatewayv2", "get_apis", "Items"),
    ],
    "firehose": [("delivery_streams", "firehose", "list_delivery_streams", "DeliveryStreamNames")],
    "cognito-idp": [("user_pools", "cognito-idp", "list_user_pools", "UserPools")],
    "cognito-identity": [("identity_pools", "cognito-identity", "list_identity_pools", "IdentityPools")],
    "elasticmapreduce": [("clusters", "emr", "list_clusters", "Clusters")],
    "elasticloadbalancing": [("load_balancers", "elbv2", "describe_load_balancers", "LoadBalancers")],
    "elasticfilesystem": [("file_systems", "efs", "describe_file_systems", "FileSystems")],
    "cloudfront": [("distributions", "cloudfront", "list_distributions", "DistributionList")],
    "appsync": [("graphql_apis", "appsync", "list_graphql_apis", "graphqlApis")],
    "scheduler": [
        ("schedules", "scheduler", "list_schedules", "Schedules"),
        ("schedule_groups", "scheduler", "list_schedule_groups", "ScheduleGroups"),
    ],
    "pipes": [("pipes", "pipes", "list_pipes", "Pipes")],
    "appconfig": [("applications", "appconfig", "list_applications", "Items")],
    "servicediscovery": [
        ("namespaces", "servicediscovery", "list_namespaces", "Namespaces"),
        ("services", "servicediscovery", "list_services", "Services"),
    ],
    "codebuild": [("projects", "codebuild", "list_projects", "projects")],
    "codepipeline": [("pipelines", "codepipeline", "list_pipelines", "pipelines")],
    "codecommit": [("repositories", "codecommit", "list_repositories", "repositories")],
    "codedeploy": [("applications", "codedeploy", "list_applications", "applications")],
    "batch": [
        ("compute_environments", "batch", "describe_compute_environments", "computeEnvironments"),
        ("job_queues", "batch", "describe_job_queues", "jobQueues"),
    ],
    "eks": [("clusters", "eks", "list_clusters", "clusters")],
    # Keyed by the name OpenSearch Service signs requests with, like monitoring
    # or elasticmapreduce; boto3 calls it opensearch.
    "es": [("domains", "opensearch", "list_domain_names", "DomainNames")],
    # ListClusters, not ListClustersV2: MiniStack only serves the first. It
    # leaves out serverless clusters, which only V2 lists.
    "kafka": [("clusters", "kafka", "list_clusters", "ClusterInfoList")],
    "bedrock": [("custom_models", "bedrock", "list_custom_models", "modelSummaries")],
    "cloudtrail": [("trails", "cloudtrail", "describe_trails", "trailList")],
    "xray": [("groups", "xray", "get_groups", "Groups")],
    "verifiedpermissions": [("policy_stores", "verifiedpermissions", "list_policy_stores", "policyStores")],
    "sts": [],
}

_start_time = time.time()


@router.get("/health")
def health(ep: EndpointInfo = Depends(get_endpoint_info)):
    try:
        version = importlib.metadata.version("stackport")
    except importlib.metadata.PackageNotFoundError:
        version = "dev"
    enabled = [s.strip() for s in STACKPORT_SERVICES.split(",") if s.strip()]

    connection_type = "local" if is_local_endpoint(ep.url) else "aws"
    try:
        connection = describe_connection(plan_connection(ep))
    except AwsEmulatorFilesError:
        # The stats probe reports this as an endpoint problem; health stays up.
        logger.debug("Can't describe the connection to %s", ep.url, exc_info=True)
        connection = None

    return {
        "status": "ok",
        "version": version,
        "uptime_seconds": round(time.time() - _start_time, 1),
        "endpoint_url": ep.url,
        "region": ep.region or AWS_REGION,
        "services_count": len(enabled),
        "connection_type": connection_type,
        "writes_enabled": STACKPORT_ALLOW_WRITES,
        "learn_enabled": STACKPORT_LEARN,
        "connection": connection,
        "emulator": with_profile(detect_emulator_quickly(ep)),
    }


# Some APIs require extra parameters to call
_METHOD_KWARGS: dict[tuple[str, str], dict] = {
    ("wafv2", "list_web_acls"): {"Scope": "REGIONAL"},
    # The account's own policies, which is what the IAM view lists: without a
    # scope, every AWS managed policy is counted too.
    ("iam", "list_policies"): {"Scope": "Local"},
}

# List calls whose results come in pages, followed to the last one: (boto3
# service, method) -> the page size to ask for, the largest the API allows, or
# None to leave it to the API (no size parameter, one it fixes itself, or one
# that only takes strings). Asking for the largest keeps the calls down, which
# matters because the live stats list everything every couple of seconds. Some
# sizes do more than that: SQS only says there's another page when given one,
# and Cognito requires it.
_PAGINATED: dict[tuple[str, str], int | None] = {
    ("acm", "list_certificates"): 1000,
    ("apigateway", "get_rest_apis"): 500,
    ("apigatewayv2", "get_apis"): None,
    ("appconfig", "list_applications"): 50,
    ("appsync", "list_graphql_apis"): 25,
    ("athena", "list_work_groups"): 50,
    ("batch", "describe_compute_environments"): 100,
    ("batch", "describe_job_queues"): 100,
    ("bedrock", "list_custom_models"): 1000,
    ("cloudformation", "list_stacks"): None,
    ("cloudfront", "list_distributions"): None,
    ("cloudwatch", "describe_alarms"): 100,
    ("cloudwatch", "list_dashboards"): None,
    ("codebuild", "list_projects"): None,
    ("codecommit", "list_repositories"): None,
    ("codedeploy", "list_applications"): None,
    ("codepipeline", "list_pipelines"): 1000,
    ("cognito-identity", "list_identity_pools"): 60,
    ("cognito-idp", "list_user_pools"): 60,
    ("dynamodb", "list_tables"): 100,
    ("ec2", "describe_instances"): 1000,
    ("ec2", "describe_security_groups"): 1000,
    ("ec2", "describe_subnets"): 1000,
    ("ec2", "describe_volumes"): 500,
    ("ec2", "describe_vpcs"): 1000,
    ("ecr", "describe_repositories"): 1000,
    ("ecs", "list_clusters"): 100,
    ("ecs", "list_task_definitions"): 100,
    ("efs", "describe_file_systems"): None,
    ("eks", "list_clusters"): 100,
    ("elasticache", "describe_cache_clusters"): 100,
    ("elbv2", "describe_load_balancers"): 400,
    ("emr", "list_clusters"): None,
    ("events", "list_event_buses"): 100,
    ("events", "list_rules"): 100,
    ("firehose", "list_delivery_streams"): 10000,
    ("glue", "get_crawlers"): 1000,
    ("glue", "get_databases"): 100,
    ("iam", "list_policies"): 1000,
    ("iam", "list_roles"): 1000,
    ("iam", "list_users"): 1000,
    ("kafka", "list_clusters"): 100,
    ("kinesis", "list_streams"): 100,
    ("kms", "list_keys"): 1000,
    ("lambda", "list_functions"): 50,
    ("logs", "describe_log_groups"): 50,
    ("pipes", "list_pipes"): 100,
    ("rds", "describe_db_clusters"): 100,
    ("rds", "describe_db_instances"): 100,
    ("route53", "list_hosted_zones"): None,
    ("s3", "list_buckets"): 10000,
    ("scheduler", "list_schedule_groups"): 100,
    ("scheduler", "list_schedules"): 100,
    ("secretsmanager", "list_secrets"): 100,
    ("servicediscovery", "list_namespaces"): 100,
    ("servicediscovery", "list_services"): 100,
    ("ses", "list_configuration_sets"): None,
    ("ses", "list_identities"): 1000,
    ("ses", "list_templates"): 100,
    ("sns", "list_topics"): None,
    ("sqs", "list_queues"): 1000,
    ("ssm", "describe_parameters"): 50,
    ("stepfunctions", "list_state_machines"): 1000,
    ("verifiedpermissions", "list_policy_stores"): 50,
    ("wafv2", "list_web_acls"): 100,
    ("xray", "get_groups"): None,
}

# How to follow the pages of the _PAGINATED calls botocore has no paginator for,
# written the way botocore writes its own.
_PAGINATORS: dict[tuple[str, str], dict] = {
    ("athena", "list_work_groups"): {"input_token": "NextToken", "output_token": "NextToken", "limit_key": "MaxResults"},
    ("events", "list_event_buses"): {"input_token": "NextToken", "output_token": "NextToken", "limit_key": "Limit"},
    # Firehose carries on after the last name it listed, as long as it says there are more.
    ("firehose", "list_delivery_streams"): {
        "input_token": "ExclusiveStartDeliveryStreamName",
        "output_token": "DeliveryStreamNames[-1]",
        "more_results": "HasMoreDeliveryStreams",
        "limit_key": "Limit",
    },
    ("wafv2", "list_web_acls"): {"input_token": "NextMarker", "output_token": "NextMarker", "limit_key": "Limit"},
}

# How long the dashboard keeps a count that took more than one page. The live
# stats are probed every couple of seconds, and the first page is enough to see
# whether a list still fits on one; a longer list is counted again at most this
# often.
_FULL_COUNT_SECONDS = 60

# Responses that group their resources: (boto3 service, method) -> the key that
# holds the resources inside each group. describe_instances answers with
# reservations, each holding the instances launched together.
_GROUPED_ITEMS: dict[tuple[str, str], str] = {
    ("ec2", "describe_instances"): "Instances",
}

# List calls that only cover one parent per call, so they're made once for each
# parent another call lists: (boto3 service, method) -> (parent list method, its
# response key, the parent's field, the parameter that field is passed as).
# Each item keeps its parent under that parameter's name. Without EventBusName,
# list_rules only sees the default event bus.
_PER_PARENT: dict[tuple[str, str], tuple[str, str, str, str]] = {
    ("events", "list_rules"): ("list_event_buses", "EventBuses", "Name", "EventBusName"),
}


def ungroup(items: list, boto3_service: str, method_name: str) -> list:
    """The resources inside the groups a grouping response returns, or ``items`` unchanged."""
    group_key = _GROUPED_ITEMS.get((boto3_service, method_name))
    if group_key is None:
        return items
    return [item for group in items for item in group.get(group_key) or []]


def _response_items(resp: dict, boto3_service: str, method_name: str, response_key: str) -> list:
    items = resp.get(response_key) or []
    # cloudfront list_distributions returns {"DistributionList": {"Items": [...]}}
    if isinstance(items, dict):
        items = items.get("Items") or []
    return ungroup(items, boto3_service, method_name)


class _Paging(NamedTuple):
    limit_key: str | None
    input_tokens: list[str]
    output_tokens: list[jmespath.parser.ParsedResult]
    more_results: jmespath.parser.ParsedResult | None


def _as_list(value) -> list:
    return value if isinstance(value, list) else [value]


_paginator_loader = botocore.loaders.create_loader()


def _paginator_config(boto3_service: str, method_name: str) -> dict | None:
    """How a list call's pages are followed, in botocore's paginator form, or None if it has none."""
    if (boto3_service, method_name) in _PAGINATORS:
        return _PAGINATORS[(boto3_service, method_name)]
    try:
        configs = _paginator_loader.load_service_model(boto3_service, "paginators-1")["pagination"]
    except DataNotFoundError:
        return None
    return next((config for operation, config in configs.items() if xform_name(operation) == method_name), None)


@functools.lru_cache(maxsize=None)
def _paging(boto3_service: str, method_name: str) -> _Paging:
    config = _paginator_config(boto3_service, method_name)
    if config is None:
        raise LookupError(f"No paginator for {boto3_service} {method_name}, which _PAGINATED lists.")
    more_results = config.get("more_results")
    return _Paging(
        limit_key=config.get("limit_key"),
        input_tokens=_as_list(config["input_token"]),
        output_tokens=[jmespath.compile(token) for token in _as_list(config["output_token"])],
        more_results=jmespath.compile(more_results) if more_results else None,
    )


def _pages(client, boto3_service: str, method_name: str, kwargs: dict) -> Iterator[tuple[dict, bool]]:
    """Each response of a list call, with whether another page follows it.

    Followed the way botocore's paginators do, but through the client's own
    method, one call per page as it's asked for.
    """
    method = getattr(client, method_name)
    if (boto3_service, method_name) not in _PAGINATED:
        yield method(**kwargs), False
        return
    paging = _paging(boto3_service, method_name)
    params = dict(kwargs)
    page_size = _PAGINATED[(boto3_service, method_name)]
    if page_size is not None:
        params[paging.limit_key] = page_size
    previous: dict | None = None
    while True:
        page = method(**params)
        tokens = {}
        if paging.more_results is None or paging.more_results.search(page):
            for input_token, output_token in zip(paging.input_tokens, paging.output_tokens):
                if value := output_token.search(page):
                    tokens[input_token] = value
        yield page, bool(tokens)
        if not tokens:
            return
        if tokens == previous:
            # An endpoint that hands back the token it was given would never stop.
            raise PaginationError(message=f"{method_name} returned the same next token twice: {tokens}")
        previous = tokens
        params = {**params, **tokens}


def _listing(client, boto3_service: str, method_name: str, response_key: str, first_page_only: bool) -> tuple[list, bool]:
    """The resources of a listing, and whether that's all of them."""
    kwargs = _METHOD_KWARGS.get((boto3_service, method_name), {})
    per_parent = _PER_PARENT.get((boto3_service, method_name))
    if per_parent is None:
        return _collect(client, boto3_service, method_name, response_key, kwargs, first_page_only)

    parent_method, parent_key, parent_field, parameter = per_parent
    parents, complete = _listing(client, boto3_service, parent_method, parent_key, first_page_only)
    items = []
    for parent in parents:
        value = parent[parent_field]
        found, all_found = _collect(
            client, boto3_service, method_name, response_key, {**kwargs, parameter: value}, first_page_only
        )
        items.extend({parameter: value, **item} for item in found)
        complete = complete and all_found
    return items, complete


def _collect(
    client, boto3_service: str, method_name: str, response_key: str, kwargs: dict, first_page_only: bool
) -> tuple[list, bool]:
    items = []
    for page, more in _pages(client, boto3_service, method_name, kwargs):
        items.extend(_response_items(page, boto3_service, method_name, response_key))
        if first_page_only:
            return items, not more
    return items, True


def list_items(client, boto3_service: str, method_name: str, response_key: str) -> list:
    """Every resource one SERVICE_REGISTRY entry lists, from every page. ``client`` is a ``boto3_service`` client."""
    items, _ = _listing(client, boto3_service, method_name, response_key, first_page_only=False)
    return items


def count_items(client, boto3_service: str, method_name: str, response_key: str, cache_key: str | None = None) -> int:
    """How many resources one SERVICE_REGISTRY entry lists.

    With ``cache_key``, only the first page is asked for each time (each
    parent's, for per-parent listings). A list that doesn't fit on it is counted
    in full and that count kept for ``_FULL_COUNT_SECONDS``.
    """
    if cache_key is None:
        return len(list_items(client, boto3_service, method_name, response_key))
    items, complete = _listing(client, boto3_service, method_name, response_key, first_page_only=True)
    if complete:
        return len(items)
    count = cache.get(cache_key)
    if count is None:
        count = len(list_items(client, boto3_service, method_name, response_key))
        cache.set(cache_key, count, ttl=_FULL_COUNT_SECONDS)
    return count


def _service_result(resources: dict[str, int], errors: dict[str, ClassifiedError]) -> dict:
    """Fold per-resource-type outcomes into one service status.

    - every list call worked: ``available``
    - some worked: ``available``, failed types count 0 and are listed in ``errors``
    - every call returned NotImplemented: ``unsupported`` (the endpoint lacks the service)
    - every call failed otherwise: ``unavailable``, with the most telling ``error``
    """
    if not errors:
        return {"status": "available", "resources": resources}
    if resources:
        return {
            "status": "available",
            "resources": {**resources, **{resource_type: 0 for resource_type in errors}},
            "errors": {resource_type: err.to_dict() for resource_type, err in errors.items()},
        }
    failures = list(errors.values())
    if all(err.kind is ErrorKind.NOT_IMPLEMENTED for err in failures):
        return {"status": "unsupported", "resources": {}, "error": failures[0].to_dict()}
    # Prefer an error about the connection, then anything that isn't NotImplemented.
    worst = next(
        (err for err in failures if err.kind in ENDPOINT_KINDS),
        next((err for err in failures if err.kind is not ErrorKind.NOT_IMPLEMENTED), failures[0]),
    )
    return {"status": "unavailable", "resources": {}, "error": worst.to_dict()}


def _probe_service(
    service: str, endpoint_url: str, region: str | None = None, count_scope: str | None = None, **client_kwargs
) -> tuple[str, dict]:
    """Probe a single service and return (service_name, result_dict).

    ``client_kwargs`` are the rest of ``EndpointInfo.client_kwargs()`` (auth and TLS).
    With ``count_scope`` (the endpoint's ``cache_scope()``), counts that take
    more than one page are kept for a while, as ``count_items`` describes.
    """
    registry_entries = SERVICE_REGISTRY.get(service)
    if not registry_entries:
        return service, {"status": "unavailable", "resources": {}}

    resources: dict[str, int] = {}
    errors: dict[str, ClassifiedError] = {}
    for index, (resource_type, boto3_service, method_name, response_key) in enumerate(registry_entries):
        try:
            client = get_client(boto3_service, endpoint_url=endpoint_url, region=region, **client_kwargs)
            cache_key = f"{count_scope}:counts:{service}:{resource_type}" if count_scope else None
            resources[resource_type] = count_items(client, boto3_service, method_name, response_key, cache_key)
        except Exception as exc:
            logger.debug("Failed to probe %s/%s", service, resource_type, exc_info=True)
            error = classify(exc) or ClassifiedError(ErrorKind.OTHER, shorten(str(exc)))
            errors[resource_type] = error
            if error.is_endpoint_problem:
                # The next call would fail the same way, after the same timeout.
                for remaining_type, *_ in registry_entries[index + 1:]:
                    errors[remaining_type] = error
                break
    return service, _service_result(resources, errors)


_ENDPOINT_KIND_VALUES = frozenset(kind.value for kind in ENDPOINT_KINDS)
_CONNECTION_KIND_VALUES = frozenset({ErrorKind.UNREACHABLE.value, ErrorKind.TLS.value})


def summarize_problem(services: dict[str, dict]) -> dict | None:
    """An endpoint-wide problem (credentials, TLS, unreachable) worth one banner, or None.

    Only when nothing worked: if any service answered, the connection itself is
    fine and the failures are per service.
    """
    if not services or any(result.get("status") == "available" for result in services.values()):
        return None
    endpoint_errors = [
        result["error"]
        for result in services.values()
        if result.get("status") == "unavailable"
        and isinstance(result.get("error"), dict)
        and result["error"].get("kind") in _ENDPOINT_KIND_VALUES
    ]
    if not endpoint_errors:
        return None
    counts = Counter((err["kind"], err.get("message")) for err in endpoint_errors)
    (kind, message), _ = counts.most_common(1)[0]
    return next(err for err in endpoint_errors if err["kind"] == kind and err.get("message") == message)


def _explain_aws_emulator_problem(ep: EndpointInfo, problem: dict | None) -> dict | None:
    """Point at the real fix when an AWS Emulator problem comes from its files.

    Without the folder, StackPort has neither the emulator's keys nor its
    certificate, which surfaces as "no credentials" or "untrusted certificate".
    Both have the same fix, so say that one instead of two partial ones. With
    the folder there but its certificate failing, a CA bundle won't help either.
    """
    if problem is None:
        return None
    relevant = problem.get("kind") == ErrorKind.CREDENTIALS.value or problem.get("message") == UNTRUSTED_CERTIFICATE_MESSAGE
    configured_by_hand = ep.auth_type != "default" or bool(ep.ca_bundle) or not ep.tls_verify
    if not relevant or configured_by_hand:
        return problem
    directory = aws_emulator.files_dir_for(ep.url)
    if directory is None:
        return problem
    if directory.exists():
        # The folder is there. If its own certificate is what failed, adding a
        # CA bundle won't help: the files and the running emulator are out of step.
        if problem.get("message") != UNTRUSTED_CERTIFICATE_MESSAGE:
            return problem
        try:
            trusted_from_folder = plan_connection(ep).trust_source == "aws-emulator"
        except AwsEmulatorFilesError:
            return problem
        if not trusted_from_folder:
            return problem
        return {
            **problem,
            "hint": (
                "The certificate didn't verify against the CA AWS Emulator wrote in "
                f"{aws_emulator.display_path(directory)}. Restart the emulator, then StackPort."
            ),
        }
    return {
        **problem,
        "hint": (
            f"If this endpoint is AWS Emulator: StackPort reads the keys and certificate it writes from "
            f"{aws_emulator.display_path(directory)}, and can't find that folder. Run StackPort where it can "
            "see it, share it as the Compose example does, or point STACKPORT_AWS_EMULATOR_DIR at it."
        ),
    }


def collect_stats(ep: EndpointInfo) -> dict:
    """Probe every enabled service of one endpoint concurrently. Blocking."""
    enabled_services = [s.strip() for s in STACKPORT_SERVICES.split(",") if s.strip()]
    client_kwargs = ep.client_kwargs()
    endpoint_url = client_kwargs.pop("endpoint_url")
    region = client_kwargs.pop("region")
    scope = ep.cache_scope()

    services: dict[str, dict] = {}
    if enabled_services:
        workers = max(1, min(len(enabled_services), STACKPORT_PROBE_WORKERS))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            futures = {
                executor.submit(_probe_service, svc, endpoint_url, region, count_scope=scope, **client_kwargs): svc
                for svc in enabled_services
            }
            # An emulator serves every service from one host, so when it can't be
            # connected to (stopped, wrong port, untrusted certificate) every
            # probe would wait for the same failure: skip the ones not started.
            # Not on AWS, where each service has its own host (and a region can
            # lack a service), and not for credentials, which can be per service.
            one_host = is_local_endpoint(ep.url)
            for future in as_completed(futures):
                if future.cancelled():
                    continue
                svc_name, result = future.result()
                services[svc_name] = result
                error = result.get("error")
                if one_host and result["status"] == "unavailable" and error and error["kind"] in _CONNECTION_KIND_VALUES:
                    for pending, pending_svc in futures.items():
                        if pending.cancel():
                            services[pending_svc] = {"status": "unavailable", "resources": {}, "error": error}

    # Sort services alphabetically for stable dashboard ordering
    sorted_services = dict(sorted(services.items()))
    return {
        "services": sorted_services,
        "total_resources": sum(sum(result["resources"].values()) for result in sorted_services.values()),
        "uptime_seconds": round(time.time() - _start_time, 1),
        "problem": _explain_aws_emulator_problem(ep, summarize_problem(sorted_services)),
    }


@router.get("/stats")
def get_stats(ep: EndpointInfo = Depends(get_endpoint_info)):
    # The same URL can be saved twice with different auth or regions.
    cache_key = f"{ep.cache_scope()}:stats"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    response = collect_stats(ep)
    cache.set(cache_key, response)
    return response
