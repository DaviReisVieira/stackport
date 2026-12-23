import type {
  ActivityPage,
  ActivityQuery,
  BulkDeleteRequest,
  ClassifiedError,
  ConnectionCheck,
  BulkOperationResponse,
  BulkTagRequest,
  ConnectionDetailsResponse,
  DynamoDBBatchOperation,
  DynamoDBItem,
  DynamoDBItemCount,
  DynamoDBItemFormat,
  DynamoDBQueryRequest,
  DynamoDBQueryResponse,
  DynamoDBScanResponse,
  DynamoDBTable,
  DynamoDBTableDetail,
  DynamoDBWriteResponse,
  EC2ActionResponse,
  EC2AutoScalingGroup,
  EC2Instance,
  EC2InstanceDetail,
  EC2KeyPair,
  EC2ListASGsResponse,
  EC2SecurityGroup,
  EC2VPC,
  EmulatorResetResponse,
  EndpointConnectionSettings,
  EndpointsResponse,
  ErrorKind,
  ExplorerOperation,
  ExplorerRunRequest,
  ExplorerRunResponse,
  ExplorerService,
  ExplorerServicesResponse,
  HealthResponse,
  IAMGroup,
  IAMGroupDetail,
  IAMPolicy,
  IAMPolicyDetail,
  IAMRole,
  IAMRoleDetail,
  IAMUser,
  IAMUserDetail,
  LambdaAlias,
  LambdaEventSourceMapping,
  LambdaFunction,
  LambdaFunctionDetail,
  LambdaInvokeRequest,
  LambdaInvokeResponse,
  LambdaUpdateConfigRequest,
  LambdaVersion,
  LearnCompleted,
  LearnProgressResponse,
  LearnCliSetup,
  LearnTrailResponse,
  LearnTrailSummary,
  LearnVerifyResponse,
  LogEventsResponse,
  LogGroupsResponse,
  LogStreamsResponse,
  RDSCluster, RDSClusterDetail,
  RDSInstance, RDSInstanceDetail,
  RDSParameterGroupDetail,
  RDSParameterGroupInfo,
  RDSSnapshot,
  RedrivePolicy,
  ResourceDetailResponse,
  ResourceListResponse,
  ResourceTagsResponse,
  S3Bucket,
  S3CreateFolderResponse,
  S3DeleteBatchResponse,
  S3DeleteObjectResponse,
  S3ObjectDetail,
  S3ObjectsResponse,
  S3UploadConfig,
  S3UploadResponse,
  Secret,
  SecretDetail,
  SQSBatchDeleteRequest,
  SQSBatchSendRequest,
  SQSBatchSendResponse,
  SQSCreateQueueRequest,
  SQSCreateQueueResponse,
  SQSMessage,
  SQSQueue,
  SQSQueueDetail,
  SQSSendMessageRequest,
  SQSSendMessageResponse,
  SQSUpdateAttributesRequest,
  StartExecutionRequest,
  StartExecutionResponse,
  SavedEndpoint,
  StatsResponse,
  StepFunctionsExecution,
  StepFunctionsExecutionDetail,
  StepFunctionsHistoryEvent,
  StepFunctionsStateMachine,
  StepFunctionsStateMachineDetail,
  StopExecutionRequest,
  StopExecutionResponse,
  TagsSupportedResponse,
  CloudWatchAlarm,
  BedrockConverseRequest,
  BedrockConverseResponse,
  BedrockModelsResponse,
  SNSTopic,
  SNSTopicDetail,
  CloudWatchDashboardDetail,
  CloudWatchDashboardEntry,
  MetricDataQueryInput,
  MetricSeries,
  KMSKey,
  KMSKeyDetail,
  KMSKeyGrant,
  KMSKeyAlias,
  KMSAlias,
  TryItFunctionUrlTarget,
  TryItRequest,
  TryItResponse,
  TryItStageTarget,
  TryItTarget,
  TryItTargets,
  CognitoUserPool,
  CognitoUserPoolDetail,
  CognitoUser,
  CognitoUserDetail,
  CognitoGroup,
  CognitoGroupDetail,
  CognitoUserPoolClient,
  CognitoIdentityPool,
  CognitoIdentityPoolDetail,
} from './types'

const API_BASE = '/api'

function buildUrl(path: string, endpoint?: string | null, params?: URLSearchParams): string {
  const p = params ?? new URLSearchParams()
  if (endpoint) p.set('endpoint', endpoint)
  const qs = p.toString()
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`
}

/** Encode each path segment of an S3 key for use in a URL path (preserves `/` as separator). */
function encodeS3ObjectKeyInPath(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}

/** FastAPI returns a string detail for HTTPException and a list of errors for 422. */
function detailMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const detail = (data as { detail?: unknown }).detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: string } | undefined
    if (first?.msg) return first.msg.replace(/^Value error, /, '')
  }
  return null
}

const ERROR_KINDS: ReadonlySet<string> = new Set<ErrorKind>([
  'not_implemented',
  'credentials',
  'forbidden',
  'tls',
  'unreachable',
  'other',
])

function classifiedError(data: unknown): ClassifiedError | null {
  if (!data || typeof data !== 'object') return null
  const error = (data as { error?: unknown }).error
  if (!error || typeof error !== 'object') return null
  const { kind, message } = error as { kind?: unknown; message?: unknown }
  if (typeof kind !== 'string' || !ERROR_KINDS.has(kind) || typeof message !== 'string') return null
  return error as ClassifiedError
}

/**
 * A failed API call. `message` is the backend's `detail` when it sent one;
 * `classified` says what kind of failure it was when the endpoint caused it
 * (an operation the emulator doesn't implement, rejected credentials, ...).
 */
export class ApiError extends Error {
  readonly status: number
  readonly classified: ClassifiedError | null

  constructor(status: number, message: string, classified: ClassifiedError | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.classified = classified
  }

  /** The message alone, so `Failed to create topic: ${error}` reads as one sentence. */
  override toString(): string {
    return this.message
  }
}

/** The status line, for a failure whose body doesn't explain it. HTTP/2 has no status text. */
function statusLine(status: number, statusText: string): string {
  return statusText ? `${status}: ${statusText}` : `HTTP ${status}`
}

/** An ApiError from a failed response's parsed body (null when it wasn't JSON). */
function apiErrorFromBody(status: number, body: unknown, fallback: string): ApiError {
  return new ApiError(status, detailMessage(body) ?? fallback, classifiedError(body))
}

/** Build an ApiError from a non-2xx response, reading the JSON body when there is one. */
export async function apiErrorFrom(res: Response): Promise<ApiError> {
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  return apiErrorFromBody(res.status, data, statusLine(res.status, res.statusText))
}

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Endpoints ---

export async function fetchEndpoints(): Promise<EndpointsResponse> {
  return fetchJSON<EndpointsResponse>(`${API_BASE}/endpoints`)
}

export async function fetchProfiles(): Promise<{ profiles: string[] }> {
  return fetchJSON<{ profiles: string[] }>(`${API_BASE}/profiles`)
}

export async function addEndpoint(
  name: string,
  url: string | null,
  region?: string | null,
  settings?: EndpointConnectionSettings,
): Promise<SavedEndpoint> {
  const res = await fetch(`${API_BASE}/endpoints`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      url,
      region: region ?? null,
      ...settings,
    }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function updateEndpoint(
  name: string,
  url: string | null,
  region?: string | null,
  settings?: EndpointConnectionSettings,
): Promise<SavedEndpoint> {
  const body: Record<string, unknown> = { url }
  if (region !== undefined) body.region = region
  if (settings) Object.assign(body, settings)
  const res = await fetch(`${API_BASE}/endpoints/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteEndpoint(name: string): Promise<void> {
  const res = await fetch(`${API_BASE}/endpoints/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  })
  if (!res.ok) throw await apiErrorFrom(res)
}

export async function setDefaultEndpoint(name: string): Promise<{ success: boolean; default: string; message: string }> {
  const res = await fetch(`${API_BASE}/endpoints/default`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function checkEndpointHealth(name: string): Promise<ConnectionCheck & { name: string }> {
  const res = await fetch(`${API_BASE}/endpoints/${encodeURIComponent(name)}/health`, {
    method: 'POST',
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

/** Wipe the state of the emulator behind a saved endpoint, with the emulator's own reset request. */
export async function resetEndpointEmulator(name: string): Promise<EmulatorResetResponse> {
  const res = await fetch(`${API_BASE}/endpoints/${encodeURIComponent(name)}/reset`, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function testEndpointConnection(
  params: { name: string; url: string | null; region: string | null } & EndpointConnectionSettings,
): Promise<ConnectionCheck> {
  const res = await fetch(`${API_BASE}/endpoints/test-connection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Health & Stats ---

export async function fetchHealth(endpoint?: string | null): Promise<HealthResponse> {
  return fetchJSON<HealthResponse>(buildUrl('/health', endpoint))
}

export async function fetchStats(endpoint?: string | null): Promise<StatsResponse> {
  return fetchJSON<StatsResponse>(buildUrl('/stats', endpoint))
}

// --- Generic Resources ---

export async function fetchResources(service: string, type?: string, endpoint?: string | null): Promise<ResourceListResponse> {
  const params = new URLSearchParams()
  if (type) params.set('type', type)
  return fetchJSON<ResourceListResponse>(buildUrl(`/resources/${service}`, endpoint, params))
}

export async function fetchResourceDetail(service: string, type: string, id: string, endpoint?: string | null): Promise<ResourceDetailResponse> {
  return fetchJSON<ResourceDetailResponse>(buildUrl(`/resources/${service}/${type}/${encodeURIComponent(id)}`, endpoint))
}

// --- S3 ---

export async function createS3Bucket(
  body: { name: string; region?: string | null; versioning?: boolean; tags?: Record<string, string> },
  endpoint?: string | null,
): Promise<{ name: string; region: string; versioning: boolean }> {
  const url = buildUrl('/s3/buckets', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchS3Buckets(endpoint?: string | null): Promise<{ buckets: S3Bucket[] }> {
  return fetchJSON<{ buckets: S3Bucket[] }>(buildUrl('/s3/buckets', endpoint))
}

export async function fetchS3Objects(bucket: string, prefix = '', delimiter = '/', endpoint?: string | null): Promise<S3ObjectsResponse> {
  const params = new URLSearchParams({ prefix, delimiter })
  return fetchJSON<S3ObjectsResponse>(buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/objects`, endpoint, params))
}

export async function fetchS3Object(bucket: string, key: string, endpoint?: string | null): Promise<S3ObjectDetail> {
  return fetchJSON<S3ObjectDetail>(
    buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/objects/${encodeS3ObjectKeyInPath(key)}`, endpoint),
  )
}

export function getS3DownloadUrl(bucket: string, key: string, endpoint?: string | null): string {
  const params = new URLSearchParams({ download: '1' })
  return buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/objects/${encodeS3ObjectKeyInPath(key)}`, endpoint, params)
}

export async function fetchS3UploadConfig(): Promise<S3UploadConfig> {
  return fetchJSON<S3UploadConfig>(`${API_BASE}/s3/upload-config`)
}

export function uploadS3Object(
  bucket: string,
  file: File,
  prefix: string,
  options?: {
    onProgress?: (loaded: number, total: number) => void
    signal?: AbortSignal
    onRegisterAbort?: (abort: () => void) => void
    endpoint?: string | null
  },
): Promise<S3UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    options?.onRegisterAbort?.(() => xhr.abort())

    const params = new URLSearchParams()
    if (prefix) params.set('prefix', prefix)
    if (options?.endpoint) params.set('endpoint', options.endpoint)
    const qs = params.toString()
    const url = `${API_BASE}/s3/buckets/${encodeURIComponent(bucket)}/objects${qs ? `?${qs}` : ''}`

    xhr.open('POST', url)
    xhr.responseType = 'json'

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && options?.onProgress && ev.total > 0) {
        options.onProgress(ev.loaded, ev.total)
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.response as S3UploadResponse)
        return
      }
      // With responseType 'json', `response` is the parsed body (null when it wasn't JSON).
      // A 413 from a proxy in front of StackPort has no detail of its own.
      const fallback = xhr.status === 413 ? 'File exceeds maximum upload size' : statusLine(xhr.status, xhr.statusText)
      reject(apiErrorFromBody(xhr.status, xhr.response, fallback))
    }
    xhr.onerror = () => reject(new Error('Network error'))
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'))

    if (options?.signal) {
      if (options.signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'))
        return
      }
      options.signal.addEventListener('abort', () => xhr.abort())
    }

    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

export async function deleteS3Object(bucket: string, key: string, endpoint?: string | null): Promise<S3DeleteObjectResponse> {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/objects/${encodeS3ObjectKeyInPath(key)}`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<S3DeleteObjectResponse>
}

export async function deleteS3ObjectsBatch(
  bucket: string,
  body: { keys: string[] } | { prefix: string },
  endpoint?: string | null,
): Promise<S3DeleteBatchResponse> {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/objects/delete-batch`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<S3DeleteBatchResponse>
}

export async function createS3Folder(bucket: string, folderPrefix: string, endpoint?: string | null): Promise<S3CreateFolderResponse> {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/folders`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: folderPrefix }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<S3CreateFolderResponse>
}

export async function fetchS3Versioning(bucket: string, endpoint?: string | null) {
  return fetchJSON<{ bucket: string; status: string; mfa_delete: string }>(
    buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/versioning`, endpoint)
  )
}

export async function putS3Versioning(bucket: string, status: string, endpoint?: string | null) {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/versioning`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<{ bucket: string; status: string }>
}

export async function fetchS3Lifecycle(bucket: string, endpoint?: string | null) {
  return fetchJSON<{ bucket: string; rules: Array<{ id: string; prefix: string; expiration_days: number; enabled: boolean }> }>(
    buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/lifecycle`, endpoint)
  )
}

export async function putS3Lifecycle(bucket: string, rules: Array<{ id: string; prefix: string; expirationDays: number; enabled: boolean }>, endpoint?: string | null) {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/lifecycle`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<{ bucket: string; rules_count: number }>
}

export async function deleteS3Lifecycle(bucket: string, endpoint?: string | null) {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/lifecycle`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<{ bucket: string; deleted: boolean }>
}

export async function fetchS3Notifications(bucket: string, endpoint?: string | null) {
  return fetchJSON<{ bucket: string; configurations: Array<{ id: string; destination_type: string; destination_arn: string; events: string[]; filter_prefix: string; filter_suffix: string }> }>(
    buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/notifications`, endpoint)
  )
}

export async function putS3Notifications(
  bucket: string,
  configurations: Array<{ id: string; destinationType: string; destinationArn: string; events: string[]; filterPrefix: string; filterSuffix: string }>,
  endpoint?: string | null
) {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/notifications`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ configurations }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<{ bucket: string; configurations_count: number }>
}

export async function fetchS3BucketTags(bucket: string, endpoint?: string | null) {
  return fetchJSON<{ bucket: string; tags: Record<string, string> }>(
    buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/tags`, endpoint)
  )
}

export async function putS3BucketTags(bucket: string, tags: Record<string, string>, endpoint?: string | null) {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/tags`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<{ bucket: string; tags: Record<string, string> }>
}

export async function fetchS3CORS(bucket: string, endpoint?: string | null) {
  return fetchJSON<{ bucket: string; rules: Array<{ id: string | null; allowed_origins: string[]; allowed_methods: string[]; allowed_headers: string[]; expose_headers: string[]; max_age_seconds: number | null }> }>(
    buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/cors`, endpoint)
  )
}

export async function putS3CORS(
  bucket: string,
  rules: Array<{ id?: string; allowedOrigins: string[]; allowedMethods: string[]; allowedHeaders?: string[]; exposeHeaders?: string[]; maxAgeSeconds?: number }>,
  endpoint?: string | null
) {
  const url = buildUrl(`/s3/buckets/${encodeURIComponent(bucket)}/cors`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<{ bucket: string; rules_count: number }>
}

// --- DynamoDB ---

export async function createDynamoDBTable(
  body: {
    name: string
    partitionKey: { name: string; type: string }
    sortKey?: { name: string; type: string }
    billingMode?: string
    readCapacity?: number
    writeCapacity?: number
  },
  endpoint?: string | null,
): Promise<{ name: string; status: string; partitionKey: string; sortKey: string | null; billingMode: string }> {
  const url = buildUrl('/dynamodb/tables', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchDynamoDBTables(endpoint?: string | null): Promise<{ tables: DynamoDBTable[] }> {
  return fetchJSON<{ tables: DynamoDBTable[] }>(buildUrl('/dynamodb/tables', endpoint))
}

export async function fetchDynamoDBTable(name: string, endpoint?: string | null): Promise<DynamoDBTableDetail> {
  return fetchJSON<DynamoDBTableDetail>(buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}`, endpoint))
}

export async function fetchDynamoDBItems(
  name: string,
  limit = 25,
  nextToken?: string | null,
  endpoint?: string | null,
): Promise<DynamoDBScanResponse> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (nextToken) params.set('exclusive_start_key', nextToken)
  return fetchJSON<DynamoDBScanResponse>(buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}/items`, endpoint, params))
}

/** Count a table's items with a scan, which reads the whole table. */
export async function fetchDynamoDBItemCount(name: string, endpoint?: string | null): Promise<DynamoDBItemCount> {
  return fetchJSON<DynamoDBItemCount>(buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}/item-count`, endpoint))
}

export async function queryDynamoDBTable(name: string, request: DynamoDBQueryRequest, endpoint?: string | null): Promise<DynamoDBQueryResponse> {
  const url = buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}/query`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function putDynamoDBItem(
  name: string,
  item: DynamoDBItem,
  itemFormat: DynamoDBItemFormat = 'dynamodb',
  endpoint?: string | null,
  method: 'POST' | 'PUT' = 'POST',
): Promise<DynamoDBWriteResponse> {
  const url = buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}/items`, endpoint)
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item, item_format: itemFormat }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<DynamoDBWriteResponse>
}

export async function updateDynamoDBItem(
  name: string,
  item: DynamoDBItem,
  itemFormat: DynamoDBItemFormat = 'dynamodb',
  endpoint?: string | null,
): Promise<DynamoDBWriteResponse> {
  return putDynamoDBItem(name, item, itemFormat, endpoint, 'PUT')
}

export async function deleteDynamoDBItem(
  name: string,
  key: DynamoDBItem,
  itemFormat: DynamoDBItemFormat = 'dynamodb',
  endpoint?: string | null,
): Promise<DynamoDBWriteResponse> {
  const url = buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}/items`, endpoint)
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, item_format: itemFormat }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<DynamoDBWriteResponse>
}

export async function batchWriteDynamoDBItems(
  name: string,
  operations: DynamoDBBatchOperation[],
  itemFormat: DynamoDBItemFormat = 'dynamodb',
  endpoint?: string | null,
): Promise<DynamoDBWriteResponse> {
  const url = buildUrl(`/dynamodb/tables/${encodeURIComponent(name)}/items/batch`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item_format: itemFormat, operations }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json() as Promise<DynamoDBWriteResponse>
}

// --- Lambda ---

export async function fetchLambdaFunctions(endpoint?: string | null): Promise<{ functions: LambdaFunction[] }> {
  return fetchJSON<{ functions: LambdaFunction[] }>(buildUrl('/lambda/functions', endpoint))
}

export async function fetchLambdaFunction(functionName: string, endpoint?: string | null): Promise<LambdaFunctionDetail> {
  return fetchJSON<LambdaFunctionDetail>(buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}`, endpoint))
}

export function getLambdaCodeDownloadUrl(functionName: string, endpoint?: string | null): string {
  return buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}/code`, endpoint)
}

export async function invokeLambdaFunction(functionName: string, payload: LambdaInvokeRequest, endpoint?: string | null): Promise<LambdaInvokeResponse> {
  const url = buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}/invoke`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchLambdaEventSources(functionName: string, endpoint?: string | null): Promise<{ eventSourceMappings: LambdaEventSourceMapping[] }> {
  return fetchJSON<{ eventSourceMappings: LambdaEventSourceMapping[] }>(buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}/event-sources`, endpoint))
}

export async function fetchLambdaAliases(functionName: string, endpoint?: string | null): Promise<{ aliases: LambdaAlias[] }> {
  return fetchJSON<{ aliases: LambdaAlias[] }>(buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}/aliases`, endpoint))
}

export async function fetchLambdaVersions(functionName: string, endpoint?: string | null): Promise<{ versions: LambdaVersion[] }> {
  return fetchJSON<{ versions: LambdaVersion[] }>(buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}/versions`, endpoint))
}

export async function updateLambdaConfiguration(functionName: string, config: LambdaUpdateConfigRequest, endpoint?: string | null): Promise<{ configuration: LambdaFunction }> {
  const url = buildUrl(`/lambda/functions/${encodeURIComponent(functionName)}/configuration`, endpoint)
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- SQS ---

export async function fetchSQSQueues(endpoint?: string | null): Promise<{ queues: SQSQueue[] }> {
  return fetchJSON<{ queues: SQSQueue[] }>(buildUrl('/sqs/queues', endpoint))
}

export async function fetchSQSQueueDetail(queueName: string, endpoint?: string | null): Promise<SQSQueueDetail> {
  return fetchJSON<SQSQueueDetail>(buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}`, endpoint))
}

export async function sendSQSMessage(queueName: string, request: SQSSendMessageRequest, endpoint?: string | null): Promise<SQSSendMessageResponse> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/messages`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function receiveSQSMessages(
  queueName: string,
  maxMessages = 10,
  visibilityTimeout = 0,
  endpoint?: string | null,
): Promise<{ messages: SQSMessage[] }> {
  const params = new URLSearchParams({
    max_messages: String(maxMessages),
    visibility_timeout: String(visibilityTimeout),
  })
  return fetchJSON<{ messages: SQSMessage[] }>(
    buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/messages`, endpoint, params),
  )
}

export async function deleteSQSMessage(queueName: string, receiptHandle: string, endpoint?: string | null): Promise<void> {
  const params = new URLSearchParams({ receipt_handle: receiptHandle })
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/messages`, endpoint, params)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
}

export async function purgeSQSQueue(queueName: string, endpoint?: string | null): Promise<{ success: boolean; message: string }> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/purge`, endpoint)
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function createSQSQueue(request: SQSCreateQueueRequest, endpoint?: string | null): Promise<SQSCreateQueueResponse> {
  const url = buildUrl('/sqs/queues', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteSQSQueue(queueName: string, endpoint?: string | null): Promise<void> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
}

export async function updateSQSQueueAttributes(
  queueName: string,
  request: SQSUpdateAttributesRequest,
  endpoint?: string | null,
): Promise<{ success: boolean; message: string }> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/attributes`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function sendSQSMessagesBatch(
  queueName: string,
  request: SQSBatchSendRequest,
  endpoint?: string | null,
): Promise<SQSBatchSendResponse> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/messages/batch`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteSQSMessagesBatch(queueName: string, request: SQSBatchDeleteRequest, endpoint?: string | null): Promise<void> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/messages/batch`, endpoint)
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
}

export async function updateSQSRedrivePolicy(
  queueName: string,
  policy: RedrivePolicy | null,
  endpoint?: string | null,
): Promise<{ success: boolean; message: string }> {
  const url = buildUrl(`/sqs/queues/${encodeURIComponent(queueName)}/redrive-policy`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(policy || { deadLetterTargetArn: null, maxReceiveCount: null }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchIAMUsers(endpoint?: string | null): Promise<{ users: IAMUser[] }> {
  return fetchJSON<{ users: IAMUser[] }>(buildUrl('/iam/users', endpoint))
}

export async function fetchIAMUserDetail(userName: string, endpoint?: string | null): Promise<IAMUserDetail> {
  return fetchJSON<IAMUserDetail>(buildUrl(`/iam/users/${encodeURIComponent(userName)}`, endpoint))
}

export async function fetchIAMRoles(endpoint?: string | null): Promise<{ roles: IAMRole[] }> {
  return fetchJSON<{ roles: IAMRole[] }>(buildUrl('/iam/roles', endpoint))
}

export async function fetchIAMRoleDetail(roleName: string, endpoint?: string | null): Promise<IAMRoleDetail> {
  return fetchJSON<IAMRoleDetail>(buildUrl(`/iam/roles/${encodeURIComponent(roleName)}`, endpoint))
}

export async function fetchIAMGroups(endpoint?: string | null): Promise<{ groups: IAMGroup[] }> {
  return fetchJSON<{ groups: IAMGroup[] }>(buildUrl('/iam/groups', endpoint))
}

export async function fetchIAMGroupDetail(groupName: string, endpoint?: string | null): Promise<IAMGroupDetail> {
  return fetchJSON<IAMGroupDetail>(buildUrl(`/iam/groups/${encodeURIComponent(groupName)}`, endpoint))
}

export async function fetchIAMPolicies(scope = 'Local', endpoint?: string | null): Promise<{ policies: IAMPolicy[] }> {
  const params = new URLSearchParams({ scope })
  return fetchJSON<{ policies: IAMPolicy[] }>(buildUrl('/iam/policies', endpoint, params))
}

export async function fetchIAMPolicyDetail(policyArn: string, endpoint?: string | null): Promise<IAMPolicyDetail> {
  return fetchJSON<IAMPolicyDetail>(buildUrl(`/iam/policies/${encodeURIComponent(policyArn)}`, endpoint))
}

// --- EC2 ---

export async function fetchEC2Instances(endpoint?: string | null): Promise<{ instances: EC2Instance[] }> {
  return fetchJSON<{ instances: EC2Instance[] }>(buildUrl('/ec2/instances', endpoint))
}

export async function fetchEC2InstanceDetail(instanceId: string, endpoint?: string | null): Promise<EC2InstanceDetail> {
  return fetchJSON<EC2InstanceDetail>(buildUrl(`/ec2/instances/${encodeURIComponent(instanceId)}`, endpoint))
}

export async function fetchEC2AutoscalingGroups(endpoint?: string | null): Promise<EC2AutoScalingGroup[]> {
  const asg_list = await fetchJSON<EC2ListASGsResponse>(buildUrl(`/ec2/asgs`, endpoint))
  return asg_list.auto_scaling_groups
}

export async function startEC2Instance(instanceId: string, endpoint?: string | null): Promise<EC2ActionResponse> {
  const url = buildUrl(`/ec2/instances/${encodeURIComponent(instanceId)}/start`, endpoint)
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function stopEC2Instance(instanceId: string, endpoint?: string | null): Promise<EC2ActionResponse> {
  const url = buildUrl(`/ec2/instances/${encodeURIComponent(instanceId)}/stop`, endpoint)
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function rebootEC2Instance(instanceId: string, endpoint?: string | null): Promise<EC2ActionResponse> {
  const url = buildUrl(`/ec2/instances/${encodeURIComponent(instanceId)}/reboot`, endpoint)
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function terminateEC2Instance(instanceId: string, endpoint?: string | null): Promise<EC2ActionResponse> {
  const url = buildUrl(`/ec2/instances/${encodeURIComponent(instanceId)}/terminate`, endpoint)
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchEC2SecurityGroups(endpoint?: string | null): Promise<{ securityGroups: EC2SecurityGroup[] }> {
  return fetchJSON<{ securityGroups: EC2SecurityGroup[] }>(buildUrl('/ec2/security-groups', endpoint))
}

export async function fetchEC2SecurityGroupInboundRules(groupId: string, endpoint?: string | null): Promise<{ groupId: string; groupName: string; inboundRules: Array<{ ruleId: string; ipVersion: "IPv4" | "IPv6"; type: "Inbound" | "Outbound"; protocol: string; portRange: string; source: string; description: string }> }> {
  return fetchJSON(buildUrl(`/ec2/security-groups/${encodeURIComponent(groupId)}/inbound`, endpoint))
}

export async function fetchEC2SecurityGroupOutboundRules(groupId: string, endpoint?: string | null): Promise<{ groupId: string; groupName: string; outboundRules: Array<{ ruleId: string; ipVersion: "IPv4" | "IPv6"; type: "Inbound" | "Outbound"; protocol: string; portRange: string; source: string; description: string }> }> {
  return fetchJSON(buildUrl(`/ec2/security-groups/${encodeURIComponent(groupId)}/outbound`, endpoint))
}

export async function fetchEC2VPCs(endpoint?: string | null): Promise<{ vpcs: EC2VPC[] }> {
  return fetchJSON<{ vpcs: EC2VPC[] }>(buildUrl('/ec2/vpcs', endpoint))
}

export async function fetchEC2KeyPairs(endpoint?: string | null): Promise<{ keyPairs: EC2KeyPair[] }> {
  return fetchJSON<{ keyPairs: EC2KeyPair[] }>(buildUrl('/ec2/key-pairs', endpoint))
}

// --- Secrets Manager ---

export async function fetchSecrets(endpoint?: string | null): Promise<{ secrets: Secret[] }> {
  return fetchJSON<{ secrets: Secret[] }>(buildUrl('/secretsmanager/secrets', endpoint))
}

export async function fetchSecretDetail(secretId: string, endpoint?: string | null): Promise<SecretDetail> {
  return fetchJSON<SecretDetail>(buildUrl(`/secretsmanager/secrets/${encodeURIComponent(secretId)}`, endpoint))
}

export async function createSecret(
  data: {
    name: string
    description?: string
    secretString?: string
    secretBinary?: string
    tags?: Record<string, string>
  },
  endpoint?: string | null
): Promise<{ name: string; arn: string; versionId: string }> {
  const url = buildUrl('/secretsmanager/secrets', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function updateSecretValue(
  secretId: string,
  data: { secretString?: string; secretBinary?: string },
  endpoint?: string | null
): Promise<{ name: string; arn: string; versionId: string }> {
  const url = buildUrl(`/secretsmanager/secrets/${encodeURIComponent(secretId)}/value`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function updateSecretMetadata(
  secretId: string,
  data: { description?: string; tags?: Record<string, string> },
  endpoint?: string | null
): Promise<{ success: boolean; message: string }> {
  const url = buildUrl(`/secretsmanager/secrets/${encodeURIComponent(secretId)}/metadata`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteSecret(
  secretId: string,
  force: boolean,
  endpoint?: string | null
): Promise<{ name: string; arn: string; deletionDate: string }> {
  const params = new URLSearchParams()
  if (force) params.set('force', 'true')
  const url = buildUrl(`/secretsmanager/secrets/${encodeURIComponent(secretId)}`, endpoint, params)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function restoreSecret(
  secretId: string,
  endpoint?: string | null
): Promise<{ name: string; arn: string }> {
  const url = buildUrl(`/secretsmanager/secrets/${encodeURIComponent(secretId)}/restore`, endpoint)
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- CloudWatch Logs ---

export async function fetchLogGroups(prefix = '', nextToken = '', endpoint?: string | null): Promise<LogGroupsResponse> {
  const params = new URLSearchParams()
  if (prefix) params.set('prefix', prefix)
  if (nextToken) params.set('next_token', nextToken)
  return fetchJSON<LogGroupsResponse>(buildUrl('/logs/groups', endpoint, params))
}

export async function fetchLogStreams(
  logGroupName: string,
  prefix = '',
  orderBy = 'LastEventTime',
  descending = true,
  limit = 50,
  nextToken = '',
  endpoint?: string | null,
): Promise<LogStreamsResponse> {
  const params = new URLSearchParams({
    order_by: orderBy,
    descending: String(descending),
    limit: String(limit),
  })
  if (prefix) params.set('prefix', prefix)
  if (nextToken) params.set('next_token', nextToken)
  return fetchJSON<LogStreamsResponse>(
    buildUrl(`/logs/groups/${encodeURIComponent(logGroupName)}/streams`, endpoint, params),
  )
}

export async function fetchLogEvents(
  logGroupName: string,
  logStreamName: string,
  startTime = 0,
  endTime = 0,
  filterPattern = '',
  limit = 100,
  nextToken = '',
  endpoint?: string | null,
): Promise<LogEventsResponse> {
  const params = new URLSearchParams({
    start_time: String(startTime),
    end_time: String(endTime),
    limit: String(limit),
  })
  if (filterPattern) params.set('filter_pattern', filterPattern)
  if (nextToken) params.set('next_token', nextToken)
  return fetchJSON<LogEventsResponse>(
    buildUrl(`/logs/groups/${encodeURIComponent(logGroupName)}/streams/${encodeURIComponent(logStreamName)}/events`, endpoint, params),
  )
}

export async function createLogGroup(
  name: string,
  retentionInDays?: number | null,
  tags?: Record<string, string>,
  endpoint?: string | null,
): Promise<{ name: string; retention_in_days: number | null }> {
  const url = buildUrl('/logs/groups', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, retentionInDays: retentionInDays ?? null, tags: tags ?? {} }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteLogGroup(
  logGroupName: string,
  endpoint?: string | null,
): Promise<{ success: boolean; message: string }> {
  const url = buildUrl(`/logs/groups/${encodeURIComponent(logGroupName)}`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function setLogGroupRetention(
  logGroupName: string,
  retentionInDays: number | null,
  endpoint?: string | null,
): Promise<{ name: string; retention_in_days: number | null }> {
  const url = buildUrl(`/logs/groups/${encodeURIComponent(logGroupName)}/retention`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ retentionInDays }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteLogStream(
  logGroupName: string,
  logStreamName: string,
  endpoint?: string | null,
): Promise<{ success: boolean; message: string }> {
  const url = buildUrl(`/logs/groups/${encodeURIComponent(logGroupName)}/streams/${encodeURIComponent(logStreamName)}`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Tag and Bulk Operations ---

export async function fetchTagsSupported(endpoint?: string | null): Promise<TagsSupportedResponse> {
  return fetchJSON<TagsSupportedResponse>(buildUrl('/tags/supported', endpoint))
}

export async function fetchResourceTags(
  service: string,
  resourceType: string,
  resourceId: string,
  endpoint?: string | null,
): Promise<ResourceTagsResponse> {
  return fetchJSON<ResourceTagsResponse>(
    buildUrl(`/tags/${service}/${resourceType}/${encodeURIComponent(resourceId)}`, endpoint),
  )
}

export async function updateResourceTags(
  service: string,
  resourceType: string,
  resourceId: string,
  tags: Record<string, string>,
  endpoint?: string | null,
): Promise<{ success: boolean }> {
  const url = buildUrl(`/tags/${service}/${resourceType}/${encodeURIComponent(resourceId)}`, endpoint)
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function bulkTag(request: BulkTagRequest, endpoint?: string | null): Promise<BulkOperationResponse> {
  const url = buildUrl('/bulk/tag', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function bulkDelete(request: BulkDeleteRequest, endpoint?: string | null): Promise<BulkOperationResponse> {
  const url = buildUrl('/bulk/delete', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Step Functions ---

export async function fetchStepFunctionsStateMachines(
  endpoint?: string | null
): Promise<{ stateMachines: StepFunctionsStateMachine[] }> {
  return fetchJSON<{ stateMachines: StepFunctionsStateMachine[] }>(
    buildUrl('/stepfunctions/state-machines', endpoint)
  )
}

export async function fetchStepFunctionsStateMachineDetail(
  arn: string,
  endpoint?: string | null
): Promise<StepFunctionsStateMachineDetail> {
  return fetchJSON<StepFunctionsStateMachineDetail>(
    buildUrl(`/stepfunctions/state-machines/${encodeURIComponent(arn)}`, endpoint)
  )
}

export async function fetchStepFunctionsExecutions(
  stateMachineArn: string,
  statusFilter?: string,
  maxResults = 50,
  endpoint?: string | null
): Promise<{ executions: StepFunctionsExecution[] }> {
  const params = new URLSearchParams({ max_results: String(maxResults) })
  if (statusFilter) params.set('status_filter', statusFilter)
  return fetchJSON<{ executions: StepFunctionsExecution[] }>(
    buildUrl(`/stepfunctions/state-machines/${encodeURIComponent(stateMachineArn)}/executions`, endpoint, params)
  )
}

export async function startStepFunctionsExecution(
  stateMachineArn: string,
  request: StartExecutionRequest,
  endpoint?: string | null
): Promise<StartExecutionResponse> {
  const url = buildUrl(`/stepfunctions/state-machines/${encodeURIComponent(stateMachineArn)}/executions`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchStepFunctionsExecutionDetail(
  arn: string,
  endpoint?: string | null
): Promise<StepFunctionsExecutionDetail> {
  return fetchJSON<StepFunctionsExecutionDetail>(
    buildUrl(`/stepfunctions/executions/${encodeURIComponent(arn)}`, endpoint)
  )
}

export async function fetchStepFunctionsExecutionHistory(
  arn: string,
  maxResults = 100,
  reverseOrder = false,
  endpoint?: string | null
): Promise<{ events: StepFunctionsHistoryEvent[] }> {
  const params = new URLSearchParams({
    max_results: String(maxResults),
    reverse_order: String(reverseOrder),
  })
  return fetchJSON<{ events: StepFunctionsHistoryEvent[] }>(
    buildUrl(`/stepfunctions/executions/${encodeURIComponent(arn)}/history`, endpoint, params)
  )
}

export async function stopStepFunctionsExecution(
  arn: string,
  request: StopExecutionRequest,
  endpoint?: string | null
): Promise<StopExecutionResponse> {
  const url = buildUrl(`/stepfunctions/executions/${encodeURIComponent(arn)}/stop`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchRDSInstances(endpoint?: string | null): Promise<{ instances: RDSInstance[] }> {
  return fetchJSON<{ instances: RDSInstance[] }>(buildUrl('/rds/instances', endpoint))
}

export async function fetchRDSInstanceDetail(instanceId: string, endpoint?: string | null): Promise<RDSInstanceDetail> {
  return fetchJSON<RDSInstanceDetail>(buildUrl(`/rds/instances/${encodeURIComponent(instanceId)}`, endpoint))
}

export async function fetchRDSClusters(endpoint?: string | null): Promise<{ clusters: RDSCluster[] }> {
  return fetchJSON<{ clusters: RDSCluster[] }>(buildUrl('/rds/clusters', endpoint))
}

export async function fetchRDSClusterDetail(clusterId: string, endpoint?: string | null): Promise<RDSClusterDetail> {
  return fetchJSON<RDSClusterDetail>(buildUrl(`/rds/clusters/${encodeURIComponent(clusterId)}`, endpoint))
}

export async function fetchRDSSnapshots(
  instanceId?: string | null,
  clusterId?: string | null,
  snapshotType?: string | null,
  endpoint?: string | null
): Promise<{ snapshots: RDSSnapshot[] }> {
  const params = new URLSearchParams()
  if (instanceId) params.set('instance_id', instanceId)
  if (clusterId) params.set('cluster_id', clusterId)
  if (snapshotType) params.set('snapshot_type', snapshotType)
  return fetchJSON<{ snapshots: RDSSnapshot[] }>(buildUrl('/rds/snapshots', endpoint, params))
}

export async function fetchRDSParameterGroups(
  source?: string,
  endpoint?: string | null
): Promise<{ parameterGroups: RDSParameterGroupInfo[] }> {
  const params = new URLSearchParams()
  if (source) params.set('source', source)
  return fetchJSON<{ parameterGroups: RDSParameterGroupInfo[] }>(buildUrl('/rds/parameter-groups', endpoint, params))
}

export async function fetchRDSParameterGroupDetail(
  groupName: string,
  source?: string,
  endpoint?: string | null
): Promise<RDSParameterGroupDetail> {
  const params = new URLSearchParams()
  if (source) params.set('source', source)
  return fetchJSON<RDSParameterGroupDetail>(buildUrl(`/rds/parameter-groups/${encodeURIComponent(groupName)}`, endpoint, params))
}

// --- CloudWatch Monitoring (#123) ---

export async function fetchCloudWatchDashboards(endpoint?: string | null): Promise<{ dashboards: CloudWatchDashboardEntry[] }> {
  return fetchJSON<{ dashboards: CloudWatchDashboardEntry[] }>(buildUrl('/monitoring/dashboards', endpoint))
}

export async function fetchCloudWatchDashboard(name: string, endpoint?: string | null): Promise<CloudWatchDashboardDetail> {
  return fetchJSON<CloudWatchDashboardDetail>(buildUrl(`/monitoring/dashboards/${encodeURIComponent(name)}`, endpoint))
}

export async function fetchCloudWatchAlarms(endpoint?: string | null): Promise<{ alarms: CloudWatchAlarm[] }> {
  return fetchJSON<{ alarms: CloudWatchAlarm[] }>(buildUrl('/monitoring/alarms', endpoint))
}

export async function fetchMetricData(
  queries: MetricDataQueryInput[],
  startMinutes: number,
  endpoint?: string | null,
): Promise<{ results: MetricSeries[] }> {
  const url = buildUrl('/monitoring/metric-data', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries, startMinutes }),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- SNS (#75) ---

export async function fetchSNSTopics(endpoint?: string | null): Promise<{ topics: SNSTopic[] }> {
  return fetchJSON<{ topics: SNSTopic[] }>(buildUrl('/sns/topics', endpoint))
}

export async function fetchSNSTopic(arn: string, endpoint?: string | null): Promise<SNSTopicDetail> {
  return fetchJSON<SNSTopicDetail>(buildUrl(`/sns/topics/${encodeURIComponent(arn)}`, endpoint))
}

export async function createSNSTopic(
  body: { name: string; displayName?: string; fifo?: boolean; contentBasedDeduplication?: boolean },
  endpoint?: string | null,
): Promise<{ arn: string; name: string }> {
  const url = buildUrl('/sns/topics', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function deleteSNSTopic(arn: string, endpoint?: string | null): Promise<{ deleted: boolean }> {
  const url = buildUrl(`/sns/topics/${encodeURIComponent(arn)}`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function subscribeSNSTopic(
  arn: string,
  body: { protocol: string; endpoint: string; filterPolicy?: Record<string, unknown>; rawMessageDelivery?: boolean },
  endpoint?: string | null,
): Promise<{ subscriptionArn: string }> {
  const url = buildUrl(`/sns/topics/${encodeURIComponent(arn)}/subscriptions`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function unsubscribeSNS(subscriptionArn: string, endpoint?: string | null): Promise<{ deleted: boolean }> {
  const url = buildUrl(`/sns/subscriptions/${encodeURIComponent(subscriptionArn)}`, endpoint)
  const res = await fetch(url, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function publishSNSMessage(
  arn: string,
  body: {
    message: string
    subject?: string
    messageGroupId?: string
    messageDeduplicationId?: string
    messageAttributes?: Record<string, { dataType: string; stringValue: string }>
  },
  endpoint?: string | null,
): Promise<{ messageId: string }> {
  const url = buildUrl(`/sns/topics/${encodeURIComponent(arn)}/publish`, endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Bedrock ---

export async function fetchBedrockModels(endpoint?: string | null): Promise<BedrockModelsResponse> {
  return fetchJSON<BedrockModelsResponse>(buildUrl('/bedrock/models', endpoint))
}

export async function converseBedrock(
  body: BedrockConverseRequest,
  endpoint?: string | null,
): Promise<BedrockConverseResponse> {
  const url = buildUrl('/bedrock/converse', endpoint)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Learn ---

async function postLearn<T>(path: string, body: Record<string, unknown>, endpoint?: string | null): Promise<T> {
  const res = await fetch(buildUrl(path, endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

export async function fetchLearnTrails(): Promise<{ trails: LearnTrailSummary[] }> {
  return fetchJSON<{ trails: LearnTrailSummary[] }>(`${API_BASE}/learn/trails`)
}

export async function fetchLearnTrail(trailId: string, endpoint?: string | null): Promise<LearnTrailResponse> {
  return fetchJSON<LearnTrailResponse>(buildUrl(`/learn/trails/${encodeURIComponent(trailId)}`, endpoint))
}

/** Null for emulators whose plain command works as written. */
export async function fetchLearnCliSetup(endpoint?: string | null): Promise<LearnCliSetup | null> {
  const data = await fetchJSON<{ cliSetup: LearnCliSetup | null }>(buildUrl('/learn/cli-setup', endpoint))
  return data.cliSetup
}

export async function verifyLearnStep(
  trailId: string,
  lessonId: string,
  stepId: string,
  endpoint?: string | null,
): Promise<LearnVerifyResponse> {
  return postLearn<LearnVerifyResponse>('/learn/verify', { trailId, lessonId, stepId }, endpoint)
}

export async function markLearnStep(
  trailId: string,
  lessonId: string,
  stepId: string,
  force = false,
): Promise<LearnProgressResponse> {
  return postLearn<LearnProgressResponse>('/learn/progress', { trailId, lessonId, stepId, force })
}

export async function setLearnVariable(
  trailId: string,
  lessonId: string,
  name: string,
  value: string,
): Promise<{ variables: Record<string, string> }> {
  return postLearn<{ variables: Record<string, string> }>('/learn/variables', { trailId, lessonId, name, value })
}

export async function resetLearnProgress(trailId?: string): Promise<{ completed: Record<string, LearnCompleted> }> {
  return postLearn<{ completed: Record<string, LearnCompleted> }>('/learn/progress/reset', { trailId: trailId ?? null })
}

export async function fetchKMSKeys(endpoint?: string | null): Promise<{ keys: KMSKey[] }> {
  return fetchJSON<{ keys: KMSKey[] }>(buildUrl('/kms/keys', endpoint))
}

export async function fetchKMSKeyDetail(id: string, endpoint?: string | null): Promise<KMSKeyDetail> {
  return fetchJSON<KMSKeyDetail>(buildUrl(`/kms/keys/${encodeURIComponent(id)}`, endpoint))
}

export async function fetchKMSKeyPolicy(id: string, endpoint?: string | null): Promise<object> {
  return fetchJSON<object>(buildUrl(`/kms/keys/${encodeURIComponent(id)}/policy`, endpoint))
}

export async function fetchKMSKeyGrants(id: string, endpoint?: string | null): Promise<KMSKeyGrant[]> {
  return fetchJSON<KMSKeyGrant[]>(buildUrl(`/kms/keys/${encodeURIComponent(id)}/grants`, endpoint))
}

export async function fetchKMSKeyAliases(id: string, endpoint?: string | null): Promise<KMSKeyAlias[]> {
  return fetchJSON<KMSKeyAlias[]>(buildUrl(`/kms/keys/${encodeURIComponent(id)}/aliases`, endpoint))
}

export async function fetchKMSAliases(endpoint?: string | null): Promise<{ aliases: KMSAlias[] }> {
  return fetchJSON<{ aliases: KMSAlias[] }>(buildUrl('/kms/aliases', endpoint))
}

// --- API Explorer ---

const EXPLORER_SERVICES = '/explorer/services'

export async function fetchExplorerServices(): Promise<ExplorerServicesResponse> {
  return fetchJSON<ExplorerServicesResponse>(buildUrl(EXPLORER_SERVICES))
}

export async function fetchExplorerService(service: string): Promise<ExplorerService> {
  return fetchJSON<ExplorerService>(buildUrl(`${EXPLORER_SERVICES}/${encodeURIComponent(service)}`))
}

export async function fetchExplorerOperation(service: string, operation: string): Promise<ExplorerOperation> {
  return fetchJSON<ExplorerOperation>(
    buildUrl(`${EXPLORER_SERVICES}/${encodeURIComponent(service)}/operations/${encodeURIComponent(operation)}`),
  )
}

/** The shell setup copied commands need for this endpoint's emulator, or null when they need none. */
export async function fetchExplorerCliSetup(endpoint?: string | null): Promise<LearnCliSetup | null> {
  const data = await fetchJSON<{ cliSetup: LearnCliSetup | null }>(buildUrl('/explorer/cli-setup', endpoint))
  return data.cliSetup
}

/** Run an operation against the endpoint. Endpoint errors reject with an ApiError carrying the endpoint's status. */
export async function runExplorerOperation(
  service: string,
  operation: string,
  request: ExplorerRunRequest,
  endpoint?: string | null,
): Promise<ExplorerRunResponse> {
  const path = `${EXPLORER_SERVICES}/${encodeURIComponent(service)}/operations/${encodeURIComponent(operation)}/run`
  const res = await fetch(buildUrl(path, endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Activity ---

/** One LookupEvents call: a page of events, newest first. */
export async function fetchActivityEvents(query: ActivityQuery, endpoint?: string | null): Promise<ActivityPage> {
  const params = new URLSearchParams({ start_time: query.startTime })
  if (query.endTime) params.set('end_time', query.endTime)
  if (query.lookup) {
    params.set('attribute', query.lookup.attribute)
    params.set('value', query.lookup.value)
  }
  if (query.nextToken) params.set('next_token', query.nextToken)
  return fetchJSON<ActivityPage>(buildUrl('/activity/events', endpoint, params))
}

// --- Try it ---

const TRY_IT = '/try-it'

export async function fetchTryItStages(
  kind: 'rest-stage' | 'http-stage',
  apiId: string,
  endpoint?: string | null,
): Promise<TryItTargets<TryItStageTarget>> {
  const apis = kind === 'rest-stage' ? 'rest-apis' : 'http-apis'
  return fetchJSON<TryItTargets<TryItStageTarget>>(buildUrl(`${TRY_IT}/${apis}/${encodeURIComponent(apiId)}`, endpoint))
}

export async function fetchTryItFunctionUrls(
  functionName: string,
  endpoint?: string | null,
): Promise<TryItTargets<TryItFunctionUrlTarget>> {
  return fetchJSON<TryItTargets<TryItFunctionUrlTarget>>(
    buildUrl(`${TRY_IT}/functions/${encodeURIComponent(functionName)}`, endpoint),
  )
}

/** Send one request to a stage or function URL, through StackPort. */
export async function sendTryItRequest(
  target: TryItTarget,
  request: TryItRequest,
  endpoint?: string | null,
): Promise<TryItResponse> {
  let url: string
  if (target.kind === 'function-url') {
    const params = new URLSearchParams()
    if (target.qualifier) params.set('qualifier', target.qualifier)
    url = buildUrl(`${TRY_IT}/functions/${encodeURIComponent(target.functionName)}/send`, endpoint, params)
  } else {
    const apis = target.kind === 'rest-stage' ? 'rest-apis' : 'http-apis'
    url = buildUrl(
      `${TRY_IT}/${apis}/${encodeURIComponent(target.apiId)}/stages/${encodeURIComponent(target.stage)}/send`,
      endpoint,
    )
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw await apiErrorFrom(res)
  return res.json()
}

// --- Connection details ---

export async function fetchConnectionDetails(
  service: string,
  resourceType: string,
  resourceId: string,
  endpoint?: string | null,
): Promise<ConnectionDetailsResponse> {
  const path = `/connection-details/${encodeURIComponent(service)}/${encodeURIComponent(resourceType)}/${encodeURIComponent(resourceId)}`
  return fetchJSON<ConnectionDetailsResponse>(buildUrl(path, endpoint))
}

// --- Cognito ---

export async function fetchCognitoUserPools(endpoint?: string | null): Promise<{ userPools: CognitoUserPool[] }> {
  return fetchJSON<{ userPools: CognitoUserPool[] }>(buildUrl('/cognito/user-pools', endpoint))
}

export async function fetchCognitoUserPool(id: string, endpoint?: string | null): Promise<CognitoUserPoolDetail> {
  return fetchJSON<CognitoUserPoolDetail>(buildUrl(`/cognito/user-pools/${encodeURIComponent(id)}`, endpoint))
}

export async function fetchCognitoUsers(id: string, endpoint?: string | null): Promise<{ users: CognitoUser[] }> {
  return fetchJSON<{ users: CognitoUser[] }>(buildUrl(`/cognito/user-pools/${encodeURIComponent(id)}/users`, endpoint))
}

export async function fetchCognitoUser(id: string, username: string, endpoint?: string | null): Promise<CognitoUserDetail> {
  return fetchJSON<CognitoUserDetail>(
    buildUrl(`/cognito/user-pools/${encodeURIComponent(id)}/users/${encodeURIComponent(username)}`, endpoint),
  )
}

export async function fetchCognitoGroups(id: string, endpoint?: string | null): Promise<{ groups: CognitoGroup[] }> {
  return fetchJSON<{ groups: CognitoGroup[] }>(buildUrl(`/cognito/user-pools/${encodeURIComponent(id)}/groups`, endpoint))
}

export async function fetchCognitoGroup(id: string, name: string, endpoint?: string | null): Promise<CognitoGroupDetail> {
  return fetchJSON<CognitoGroupDetail>(
    buildUrl(`/cognito/user-pools/${encodeURIComponent(id)}/groups/${encodeURIComponent(name)}`, endpoint),
  )
}

/** Failed per-client lookups keep the summary with detailsAvailable=false. Secrets are never returned. */
export async function fetchCognitoClients(id: string, endpoint?: string | null): Promise<{ clients: CognitoUserPoolClient[] }> {
  return fetchJSON<{ clients: CognitoUserPoolClient[] }>(
    buildUrl(`/cognito/user-pools/${encodeURIComponent(id)}/clients`, endpoint),
  )
}

export async function fetchCognitoIdentityPools(endpoint?: string | null): Promise<{ identityPools: CognitoIdentityPool[] }> {
  return fetchJSON<{ identityPools: CognitoIdentityPool[] }>(buildUrl('/cognito/identity-pools', endpoint))
}

export async function fetchCognitoIdentityPool(id: string, endpoint?: string | null): Promise<CognitoIdentityPoolDetail> {
  return fetchJSON<CognitoIdentityPoolDetail>(buildUrl(`/cognito/identity-pools/${encodeURIComponent(id)}`, endpoint))
}
