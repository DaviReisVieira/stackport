# Contributing to StackPort

Thanks for taking a look. StackPort is a small project and every contribution helps, from a typo fix to a whole new service view. If you are unsure whether an idea fits, open an issue first and we can figure it out together.

## Development Setup

```bash
# Clone
git clone https://github.com/DaviReisVieira/stackport.git
cd stackport

# Backend (editable install with test dependencies)
pip install -e ".[dev]"

# Frontend
cd ui && npm install && cd ..

# Start an emulator on :4566 (pick one)
aws-emulator -p 4566   # AWS Emulator on Linux (elsewhere, see AWS's Docker guide); it serves HTTPS, so use https://127.0.0.1:4566 below
docker run -d -p 4566:4566 ministackorg/ministack   # MiniStack, or: pip install ministack && ministack
docker run -d -p 4566:4566 floci/floci   # Floci
docker run -d -p 4566:4566 -e LOCALSTACK_AUTH_TOKEN=<your-token> localstack/localstack   # LocalStack
pip install "moto[server]" && moto_server -p 4566   # Moto

# Run StackPort
AWS_ENDPOINT_URL=http://localhost:4566 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test stackport   # or: python -m backend.main

# Frontend dev (hot reload, proxies to :8080)
cd ui && npm run dev
```

`AWS_ENDPOINT_URL` matters: without it, StackPort talks to real AWS through your credential chain. The `test` keys are for the emulators that accept any keys; with AWS Emulator, StackPort uses the keys the emulator wrote instead.

## Running the checks

These are the same checks CI runs, plus lint:

```bash
python -m pytest -x --tb=short   # backend tests
cd ui && npx vitest run          # frontend tests
cd ui && npx tsc -b              # TypeScript
cd ui && npx eslint .            # lint
cd ui && npm run build           # production build into ui/dist/
```

`ui/dist/` is committed, so rebuild it after frontend changes.

## Supported emulators

StackPort only speaks the standard AWS API, so any emulator can sit behind it, and StackPort aims to work just as well with each of them. A few ground rules keep the docs that way:

- Supported emulators are documented side by side. Each one gets a way to run it next to StackPort and notes on anything that works differently with it. Compose examples and seeds are added as people contribute them, and an emulator that needs extra setup gets the longer notes that setup takes.
- Lists follow one fixed order: AWS Emulator, MiniStack, Floci, LocalStack, Moto, then others. AWS Emulator goes first because it is AWS's own emulator. MiniStack comes next because it is StackPort's partner project: StackPort grew out of a MiniStack pull request, and the two projects work closely together. The order is not a ranking of how well each emulator works.
- The root `docker-compose.yml` uses MiniStack, as StackPort's partner project. It is a working example, not a recommendation.
- Pull requests that add or improve support for an emulator are very welcome. Changes that reorder the list, reword the docs, or pick a default so one emulator stands out are declined with a pointer to this section. That applies to the maintainer as much as to anyone else, and when the order itself changes, this section changes with it and says why.

If you maintain an emulator and something in StackPort works worse against it than against the others, please open an issue. That is exactly the kind of gap this project wants to close.

## Good first contributions

Issues labelled [`good first issue`](https://github.com/DaviReisVieira/stackport/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) are scoped so you can finish them without knowing the whole codebase. Comment on one to claim it, and ask questions in the issue whenever you get stuck.

Some paths that tend to be friendly for a first PR:

- **Add a service** to the backend registries. Most of the work is a few table entries, see [Adding a New AWS Service](#adding-a-new-aws-service).
- **Build a service view** for a service that only has the generic table today. Copy the shape of an existing view, see [Adding a Service-Specific View](#adding-a-service-specific-view).
- **Write a Learn lesson** in `backend/learn/trails/`. It is mostly JSON and prose, see [Adding a Learn Lesson](#adding-a-learn-lesson).
- **Improve the docs**: a clearer explanation, a missing example, a fact that has drifted from the code.

StackPort takes part in Hacktoberfest. Pull requests are welcome all year, and in October they count toward it too.

## Adding a New AWS Service

### Backend

1. **`backend/routes/stats.py`**: add to `SERVICE_REGISTRY`:
   ```python
   "myservice": [("resource_type", "boto3_service", "list_method", "ResponseKey")],
   ```
   The key is the name the service signs its requests with, which emulators route by and boto3 sometimes spells differently: `monitoring` for CloudWatch, `es` for OpenSearch.
2. If the list API needs extra parameters, add them to `_METHOD_KWARGS` in the same file. If its response groups the resources (EC2 reservations hold instances), add it to `_GROUPED_ITEMS`; if each call only covers one parent (EventBridge rules, one event bus at a time), add it to `_PER_PARENT`. If the API returns its results in pages (most do), add it to `_PAGINATED` with the largest page size the API allows, or `None` when there's no size to ask for, and every page is followed. A test fails for a call botocore can page that's missing there. If the API pages but botocore has no paginator for it, say how its tokens work in `_PAGINATORS`.
3. **`backend/routes/resources.py`**: add to `DESCRIBE_REGISTRY`:
   ```python
   ("myservice", "resource_type"): ("boto3_service", "describe_method", "IdParam", "ResponseKey"),
   ```
   Extra parameters for the detail call go in `_DESCRIBE_KWARGS`. If it needs more of the resource than its id, list the fields in `_DESCRIBE_FROM_LISTING`.
4. Add the resource's ID field names to `_ID_FIELDS` in `resources.py`. If an item has another field from that list first (a `VpcId` before the `LoadBalancerArn`), set the right one in `_PREFERRED_ID_FIELD`.
5. **`backend/config.py`**: add the service to the `STACKPORT_SERVICES` default string.
6. **`tests/test_generic_resources.py`**: add a creator for the new resource type. The test creates it in moto, lists the type and opens the detail of every id the listing gives. Where moto doesn't have the calls, add a `STUBBED` case instead: botocore's Stubber answers them, held to the API's model.

### Frontend

Add an icon mapping in `ui/src/lib/service-icons.ts`. A UI test checks that every service in the default list has one.

## Adding a Service-Specific View

For services that need richer UX than the generic resource table (like S3's file browser):

1. If the service has write endpoints, add Pydantic request models in `backend/schemas/{service}.py`
2. Add backend endpoints in `backend/routes/{service}.py` and register the router in `backend/main.py`
3. Add fetch functions in `ui/src/lib/api.ts` with types in `ui/src/lib/types.ts`
4. Create `ui/src/components/cloudscape/views/{Service}Browser.tsx` (bigger views can keep sub-components in `views/{service}/`)
5. Register it in `CLOUDSCAPE_SERVICE_VIEWS` in `ui/src/components/cloudscape/views/index.ts`
6. Add an integration test in `ui/src/__tests__/` that renders the real route and checks the request payloads

The existing views share a few habits worth keeping: deep links through query params, `useCollection` for filtering and pagination, a Cloudscape `Modal` for details and forms, type-the-name confirmation for destructive actions, and export through `exportData` from `@/lib/export`.

## Adding a Learn Lesson

Lessons live in `backend/learn/trails/*.json`. Each step has an instruction, an optional console anchor (`console.hotspotId`), a CLI command, and a `verify` check from the `CHECKS` registry in `backend/learn/verify.py`. Use `{{variable}}` placeholders for names the learner picks and `{{endpointUrl}}` for their endpoint.

Content is validated when it loads and again in `tests/test_learn_content.py`, so `python -m pytest tests/test_learn_content.py` tells you quickly if a check type or hotspot id is wrong. If a step needs a new anchor in the UI, add the id to both `backend/learn/hotspots.py` and `ui/src/components/cloudscape/learn/hotspots.ts`.

## Code Style

- **Python**: type hints, sync route handlers (FastAPI runs them in a threadpool), registry pattern over custom code, and graceful degradation (a failed probe returns empty results rather than a 500)
- **TypeScript**: strict mode, no `any`, shared types in `ui/src/lib/types.ts`, `@/` path aliases
- **UI components**: [Cloudscape Design System](https://cloudscape.design/), imported per component (`import Table from '@cloudscape-design/components/table'`). Tailwind is only a small utility layer

## Submitting Changes

1. Fork the repo and create a branch
2. Make your changes, with tests for new behaviour
3. Run the checks above (at least `python -m pytest`, `cd ui && npx vitest run`, and `cd ui && npx tsc -b && npm run build`)
4. Open a PR with a clear description, and a screenshot if the UI changed
