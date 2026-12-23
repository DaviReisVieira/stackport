/** What went wrong talking to an endpoint, in terms of what fixes it (backend/aws_errors.py). */
export type ErrorKind = 'not_implemented' | 'credentials' | 'forbidden' | 'tls' | 'unreachable' | 'other'

/** A failure the backend classified. `message` is a sentence; `cause` is the original error text. */
export interface ClassifiedError {
  kind: ErrorKind
  message: string
  hint?: string
  code?: string
  operation?: string
  cause?: string
}

/** Where StackPort's credentials for an endpoint come from (backend/connection.py). */
export type CredentialsSource =
  | 'endpoint-profile'
  | 'endpoint-keys'
  | 'aws-emulator'
  | 'environment'
  | 'placeholder'
  | 'default-chain'

/** Which certificates StackPort trusts for an endpoint (backend/connection.py). */
export type TlsTrustSource = 'endpoint' | 'disabled' | 'aws-emulator' | 'environment' | 'system'

/** How StackPort connects to an endpoint. Never contains key material. */
export interface ConnectionDescription {
  credentials_source: CredentialsSource
  tls_trust_source: TlsTrustSource
  /** CA bundle in use, with `~` for the home directory, or null for the system store. */
  ca_bundle: string | null
  /** AWS Emulator's files folder for this endpoint, when StackPort found one. */
  aws_emulator_dir: string | null
  /**
   * Where StackPort looks for AWS Emulator's files for this endpoint, found or not
   * (null when the URL can't be an AWS Emulator, or the lookup is turned off).
   */
  aws_emulator_lookup_dir?: string | null
}

/** Something an emulator refuses that AWS would accept (backend/emulator_profiles.py). */
export interface EmulatorLimit {
  /** The service it concerns ('s3', 'lambda'), or null when it applies to every request. */
  service: string | null
  /** A sentence naming the emulator. */
  text: string
}

/** What StackPort knows about an emulator beyond its name. */
export interface EmulatorProfile {
  docs_url: string
  /** The emulator can wipe its state with one request, which StackPort sends for it. */
  reset: boolean
  limits: EmulatorLimit[]
}

/** The emulator StackPort recognised behind an endpoint. */
export interface EmulatorInfo {
  id: string
  name: string
  version?: string | null
  /** False when the emulator was only identified with certificate checks off. */
  tls_trusted?: boolean
  /** Null for an emulator this version of StackPort has no profile for. */
  profile?: EmulatorProfile | null
}

/** The answer to resetting the emulator behind a saved endpoint. */
export interface EmulatorResetResponse {
  name: string
  url: string
  emulator: { id: string; name: string }
}

export interface HealthResponse {
  status: string
  version: string
  uptime_seconds: number
  endpoint_url: string | null
  region: string
  services_count: number
  connection_type: 'local' | 'aws'
  writes_enabled: boolean
  learn_enabled?: boolean
  connection?: ConnectionDescription | null
  emulator?: EmulatorInfo | null
}

export type AuthType = 'default' | 'profile' | 'credentials'

export interface Endpoint {
  name: string
  url: string | null
  health: 'healthy' | 'unhealthy' | 'unknown'
  active: boolean
  connection_type: 'local' | 'aws'
  region: string
  source: 'env' | 'user'
  auth_type: AuthType
  tls_verify: boolean
  ca_bundle: string | null
}

export interface EndpointsResponse {
  endpoints: Endpoint[]
}

/** Auth and TLS settings sent when adding, updating, or testing an endpoint. */
export interface EndpointConnectionSettings {
  auth_type?: AuthType
  auth_profile?: string | null
  auth_access_key_id?: string | null
  auth_secret_access_key?: string | null
  /** False turns certificate verification off. Omit to keep the current value. */
  tls_verify?: boolean
  /** PEM CA bundle path on the machine that runs StackPort; null clears it. */
  ca_bundle?: string | null
}

/** Result of testing an endpoint, saved or not. */
export interface ConnectionCheck {
  url: string | null
  health: 'healthy' | 'unhealthy'
  /** A sentence describing the failure, or null when healthy. */
  error: string | null
  error_detail: ClassifiedError | null
  /** Null only when StackPort couldn't work out how to connect at all. */
  connection: ConnectionDescription | null
  emulator?: EmulatorInfo | null
}

export interface SavedEndpoint {
  name: string
  url: string | null
  source: string
  region: string
  auth_type: string
  tls_verify: boolean
  ca_bundle: string | null
}

export interface ServiceStats {
  /**
   * `unsupported`: every list call returned NotImplemented (the endpoint lacks the service).
   * `unavailable`: every list call failed for another reason, described in `error`.
   */
  status: 'available' | 'unavailable' | 'unsupported'
  resources: Record<string, number>
  /** Why the service is unsupported or unavailable. */
  error?: ClassifiedError
  /** Resource types that failed while others worked (they count 0). */
  errors?: Record<string, ClassifiedError>
}

export interface StatsResponse {
  services: Record<string, ServiceStats>
  total_resources: number
  uptime_seconds: number
  /** An endpoint-wide failure (credentials, TLS, unreachable) when no service answered. */
  problem?: ClassifiedError | null
}

export interface ResourceItem {
  id: string
  [key: string]: unknown
}

export interface ResourceListResponse {
  service: string
  resources: Record<string, ResourceItem[]>
}

export interface ResourceDetailResponse {
  service: string
  type: string
  id: string
  detail: unknown
}

export interface S3Bucket {
  name: string
  created: string
  region: string
  object_count: number
  total_size: number
  versioning: string
  encryption: string
  tags: Record<string, string>
}

export interface S3File {
  key: string
  name: string
  size: number
  /** Always null: listing objects doesn't return their type, `S3ObjectDetail` has it. */
  content_type: null
  etag: string
  last_modified: string
}

export interface S3ObjectsResponse {
  bucket: string
  prefix: string
  delimiter: string
  folders: string[]
  files: S3File[]
}

export interface S3ObjectDetail {
  bucket: string
  key: string
  size: number
  content_type: string
  content_encoding: string | null
  etag: string
  last_modified: string
  version_id: string | null
  metadata: Record<string, string>
  preserved_headers: Record<string, string>
  tags: Record<string, string>
}

export interface S3UploadResponse {
  bucket: string
  key: string
  size: number
  content_type: string
}

export interface S3UploadConfig {
  max_upload_bytes: number
}

export interface S3DeleteObjectResponse {
  bucket: string
  deleted: boolean
  key: string
}

export interface S3DeleteBatchResponse {
  bucket: string
  deleted: number
  keys: string[]
}

export interface S3CreateFolderResponse {
  bucket: string
  prefix: string
}

export interface DynamoDBTable {
  name: string
  status: string
  item_count: number
  size_bytes: number
  partition_key: string | null
  sort_key: string | null
  billing_mode: string
  created: string | null
}

export interface DynamoDBTableDetail {
  name: string
  status: string
  item_count: number
  size_bytes: number
  partition_key: string | null
  partition_key_type: string | null
  sort_key: string | null
  sort_key_type: string | null
  billing_mode: string
  created: string | null
  attribute_definitions: Record<string, string>
  key_schema: Array<{ AttributeName: string; KeyType: string }>
  global_secondary_indexes: unknown[]
  local_secondary_indexes: unknown[]
}

export interface DynamoDBItem {
  [key: string]: unknown
}

/** Every item counted with a scan, unlike the approximate `item_count` of a table. */
export interface DynamoDBItemCount {
  table: string
  count: number
}

export interface DynamoDBScanResponse {
  table: string
  items: DynamoDBItem[]
  count: number
  scanned_count: number
  next_token: string | null
}

export interface DynamoDBQueryRequest {
  partition_key_value: string
  sort_key_value?: string | null
  sort_key_operator?: string
  limit?: number
}

export interface DynamoDBQueryResponse {
  table: string
  items: DynamoDBItem[]
  count: number
  scanned_count: number
}

export type DynamoDBItemFormat = 'dynamodb' | 'plain'

export interface DynamoDBWriteResponse {
  ok: boolean
  table: string
  unprocessed?: unknown
  message?: string
}

export type DynamoDBBatchOperation =
  | { op: 'put'; item: DynamoDBItem }
  | { op: 'delete'; key: DynamoDBItem }

export interface LambdaFunction {
  FunctionName: string
  FunctionArn: string
  Runtime?: string
  Role: string
  Handler?: string
  CodeSize: number
  Description?: string
  Timeout: number
  MemorySize: number
  LastModified: string
  CodeSha256: string
  Version: string
  State?: string
  StateReason?: string
  StateReasonCode?: string
  LastUpdateStatus?: string
  PackageType?: string
  Architectures?: string[]
  Environment?: {
    Variables?: Record<string, string>
  }
  Layers?: Array<{
    Arn: string
    CodeSize: number
  }>
}

export interface LambdaFunctionDetail {
  configuration: {
    FunctionName: string
    FunctionArn: string
    Runtime?: string
    Role: string
    Handler?: string
    CodeSize: number
    Description?: string
    Timeout: number
    MemorySize: number
    LastModified: string
    CodeSha256: string
    Version: string
    State?: string
    StateReason?: string
    StateReasonCode?: string
    PackageType?: string
    Architectures?: string[]
    Environment?: {
      Variables?: Record<string, string>
    }
    Layers?: Array<{
      Arn: string
      CodeSize: number
    }>
    VpcConfig?: {
      SubnetIds?: string[]
      SecurityGroupIds?: string[]
      VpcId?: string
    }
    LoggingConfig?: {
      LogFormat?: string
      ApplicationLogLevel?: string
      SystemLogLevel?: string
      LogGroup?: string
    }
    TracingConfig?: {
      Mode?: string
    }
  }
  code: {
    Location?: string
    RepositoryType?: string
  }
  tags: Record<string, string>
  concurrency?: {
    ReservedConcurrentExecutions?: number
  }
}

export interface LambdaInvokeRequest {
  payload: Record<string, unknown>
}

export interface LambdaInvokeResponse {
  statusCode: number
  functionError?: string
  executedVersion: string
  payload: unknown
  logs?: string
}

export interface LambdaUpdateConfigRequest {
  description?: string
  handler?: string
  runtime?: string
  memorySize?: number
  timeout?: number
  environment?: Record<string, string>
  layers?: string[]
}

export interface LambdaEventSourceMapping {
  UUID: string
  EventSourceArn: string
  FunctionArn: string
  State: string
  StateTransitionReason?: string
  LastModified: string
  LastProcessingResult?: string
  BatchSize?: number
  MaximumBatchingWindowInSeconds?: number
  ParallelizationFactor?: number
}

export interface LambdaAlias {
  AliasArn: string
  Name: string
  FunctionVersion: string
  Description?: string
  RoutingConfig?: {
    AdditionalVersionWeights?: Record<string, number>
  }
  RevisionId: string
}

export interface LambdaVersion {
  FunctionName: string
  FunctionArn: string
  Version: string
  Description?: string
  CodeSize: number
  CodeSha256: string
  LastModified: string
  State?: string
  StateReason?: string
}

export interface SQSQueue {
  name: string
  url: string
  type: 'Standard' | 'FIFO'
  approximateNumberOfMessages: number
  approximateNumberOfMessagesNotVisible: number
  approximateNumberOfMessagesDelayed: number
  visibilityTimeout: number
  messageRetentionPeriod: number
  delaySeconds: number
  redrivePolicy?: {
    deadLetterTargetArn: string
    maxReceiveCount: number
  } | null
  tags: Record<string, string>
}

export interface SQSQueueDetail extends SQSQueue {
  arn: string
  maximumMessageSize: number
  receiveMessageWaitTime: number
  contentBasedDeduplication: boolean
}

export interface SQSMessage {
  messageId: string
  receiptHandle: string
  body: string
  md5OfBody: string
  attributes: Record<string, string>
  messageAttributes: Record<string, {
    StringValue?: string
    BinaryValue?: string
    DataType: string
  }>
}

export interface SQSSendMessageRequest {
  messageBody: string
  delaySeconds?: number
  messageAttributes?: Record<string, {
    stringValue: string
    dataType: string
  }>
  messageDeduplicationId?: string
  messageGroupId?: string
}

export interface SQSSendMessageResponse {
  messageId: string
  md5OfMessageBody: string
  sequenceNumber?: string
}

export interface RedrivePolicy {
  deadLetterTargetArn: string
  maxReceiveCount: number
}

export interface SQSCreateQueueRequest {
  queueName: string
  queueType: 'Standard' | 'FIFO'
  contentBasedDeduplication?: boolean
  visibilityTimeout?: number
  messageRetentionPeriod?: number
  delaySeconds?: number
  maximumMessageSize?: number
  receiveMessageWaitTime?: number
  // Advanced settings
  dlqEnabled?: boolean
  maxReceiveCount?: number
  redrivePolicy?: RedrivePolicy
  kmsMasterKeyId?: string
  sqsManagedSseEnabled?: boolean
  tags?: Record<string, string>
}

export interface SQSCreateQueueResponse {
  queueName: string
  queueUrl: string
  queueArn: string
  dlqQueueName?: string  // Name of the auto-created DLQ, if any
}

export interface SQSBatchSendMessageEntry {
  id: string
  messageBody: string
  delaySeconds?: number
  messageDeduplicationId?: string
  messageGroupId?: string
}

export interface SQSBatchSendRequest {
  entries: SQSBatchSendMessageEntry[]
}

export interface SQSBatchSendResponse {
  successful: Array<{ id: string; messageId: string }>
  failed: Array<{ id: string; code: string; message: string }>
}

export interface SQSBatchDeleteRequest {
  receiptHandles: string[]
}

export interface SQSUpdateAttributesRequest {
  visibilityTimeout?: number
  messageRetentionPeriod?: number
  delaySeconds?: number
  maximumMessageSize?: number
  receiveMessageWaitTime?: number
}

export interface SQSFavoriteMessage {
  id: string                    // Unique favorite ID (UUID)
  name: string                  // User-defined name for the favorite
  messageBody: string           // Message content
  delaySeconds?: number         // Optional delay
  messageGroupId?: string       // For FIFO queues
  messageDeduplicationId?: string  // For FIFO queues
  messageAttributes?: Record<string, {
    stringValue: string
    dataType: string
  }>
  createdAt: string             // ISO timestamp
  sourceQueue?: string          // Original queue (optional)
  originalMessageId?: string    // Original message ID (optional)
  isBatch?: boolean             // True if this is a batch message template
}

export interface SQSFavoriteMessages {
  messages: SQSFavoriteMessage[]
}

export interface IAMUser {
  UserName: string
  UserId: string
  Arn: string
  Path: string
  CreateDate: string
}

export interface IAMRole {
  RoleName: string
  RoleId: string
  Arn: string
  Path: string
  CreateDate: string
  MaxSessionDuration?: number
}

export interface IAMGroup {
  GroupName: string
  GroupId: string
  Arn: string
  Path: string
  CreateDate: string
}

export interface IAMPolicy {
  PolicyName: string
  PolicyId: string
  Arn: string
  Path: string
  DefaultVersionId?: string
  AttachmentCount: number
  CreateDate: string
  UpdateDate: string
}

export interface IAMAttachedPolicy {
  PolicyName: string
  PolicyArn: string
}

export interface IAMInlinePolicy {
  name: string
  document: Record<string, unknown>
}

export interface IAMAccessKey {
  UserName: string
  AccessKeyId: string
  Status: string
  CreateDate: string
}

export interface IAMUserDetail {
  user: {
    UserName: string
    UserId: string
    Arn: string
    Path: string
    CreateDate: string
    PasswordLastUsed?: string | null
  }
  attached_policies: IAMAttachedPolicy[]
  inline_policies: IAMInlinePolicy[]
  groups: IAMGroup[]
  access_keys: IAMAccessKey[]
  tags: Record<string, string>
}

export interface IAMRoleDetail {
  role: {
    RoleName: string
    RoleId: string
    Arn: string
    Path: string
    CreateDate: string
    MaxSessionDuration?: number
  }
  trust_policy: Record<string, unknown>
  attached_policies: IAMAttachedPolicy[]
  inline_policies: IAMInlinePolicy[]
  tags: Record<string, string>
}

export interface IAMGroupDetail {
  group: {
    GroupName: string
    GroupId: string
    Arn: string
    Path: string
    CreateDate: string
  }
  users: IAMUser[]
  attached_policies: IAMAttachedPolicy[]
  inline_policies: IAMInlinePolicy[]
}

export interface IAMPolicyDetail {
  policy: {
    PolicyName: string
    PolicyId: string
    Arn: string
    Path: string
    DefaultVersionId?: string
    AttachmentCount: number
    CreateDate: string
    UpdateDate: string
  }
  document: Record<string, unknown>
  attached_to: {
    users: Array<{ UserName: string }>
    roles: Array<{ RoleName: string }>
    groups: Array<{ GroupName: string }>
  }
  tags: Record<string, string>
}

export interface EC2Instance {
  instanceId: string
  name: string
  state: string
  instanceType: string
  imageId?: string
  launchTime?: string | null
  publicIpAddress?: string
  privateIpAddress?: string
  vpcId?: string
  subnetId?: string
  keyName?: string
  platform?: string
  securityGroups: Array<{ GroupId: string; GroupName: string }>
  tags: Array<{ Key: string; Value: string }>
}

export interface EC2InstanceDetail {
  instance: {
    instanceId: string
    name: string
    state: string
    stateCode: number
    instanceType: string
    imageId?: string
    launchTime?: string | null
    publicIpAddress?: string
    privateIpAddress?: string
    vpcId?: string
    subnetId?: string
    keyName?: string
    platform?: string
    securityGroups: Array<{ GroupId: string; GroupName: string }>
    networkInterfaces: Array<Record<string, unknown>>
    blockDeviceMappings: Array<Record<string, unknown>>
    tags: Array<{ Key: string; Value: string }>
    userData?: string | null
  }
}

export interface EC2SecurityGroup {
  groupId: string
  groupName: string
  description: string
  vpcId?: string
  ipPermissions: Array<Record<string, unknown>>
  ipPermissionsEgress: Array<Record<string, unknown>>
  tags: Array<{ Key: string; Value: string }>
}

export interface EC2ASGInstance {
  instanceId: string
  instanceType?: string
  lifecycleState: string
  healthStatus: string
  availabilityZone: string
}

export interface EC2AutoScalingGroup {
  autoScalingGroupARN: string
  autoScalingGroupName: string
  createdTime: string
  desiredCapacity: number
  maxSize: number
  minSize: number
  availabilityZones: string[]
  healthCheckGracePeriod: number
  instanceCount: number
  instances: EC2ASGInstance[]
  loadBalancerNames: string[]
  tags: Array<{ Key: string; Value: string }>
}

export interface EC2ListASGsResponse {
  auto_scaling_groups: EC2AutoScalingGroup[]
}

export interface EC2VPC {
  vpcId: string
  cidrBlock: string
  state: string
  isDefault: boolean
  tags: Array<{ Key: string; Value: string }>
  subnets: EC2Subnet[]
}

export interface EC2Subnet {
  subnetId: string
  cidrBlock: string
  availabilityZone: string
  availableIpAddressCount: number
  state: string
  tags: Array<{ Key: string; Value: string }>
}

export interface EC2KeyPair {
  keyPairId?: string
  keyName: string
  keyFingerprint?: string
  keyType: string
  tags: Array<{ Key: string; Value: string }>
}

export interface EC2ActionResponse {
  success: boolean
  state?: {
    previous: string
    current: string
  }
  message?: string
}

export interface Secret {
  name: string
  arn: string
  description: string
  createdDate: string | null
  lastChangedDate: string | null
  lastAccessedDate: string | null
  rotationEnabled: boolean
  tags: Record<string, string>
}

export interface SecretDetail extends Secret {
  rotationRules: {
    AutomaticallyAfterDays?: number
    Duration?: string
    ScheduleExpression?: string
  } | null
  rotationLambdaARN: string | null
  deletedDate: string | null
  versionId: string | null
  versionStages: string[] | null
  secretValue: string | null
  secretBinary: string | null
}

export interface LogGroup {
  name: string
  arn: string
  creation_time: string | null
  retention_days: number | null
  stored_bytes: number
  metric_filter_count: number
}

export interface LogGroupsResponse {
  log_groups: LogGroup[]
  next_token: string | null
}

export interface LogStream {
  name: string
  creation_time: string | null
  first_event_time: string | null
  last_event_time: string | null
  last_ingestion_time: string | null
  stored_bytes: number
}

export interface LogStreamsResponse {
  log_group: string
  log_streams: LogStream[]
  next_token: string | null
}

export interface LogEvent {
  timestamp: string
  timestamp_millis: number
  message: string
  ingestion_time: string | null
  event_id: string
}

export interface LogEventsResponse {
  log_group: string
  log_stream: string
  events: LogEvent[]
  next_token: string | null
}

export interface TagsSupportedEntry {
  service: string
  type: string
  writable: boolean
}

export interface TagsSupportedResponse {
  supported: TagsSupportedEntry[]
}

export interface ResourceTagsResponse {
  service: string
  type: string
  id: string
  tags: Record<string, string>
}

export interface BulkTagRequest {
  action: 'add' | 'remove'
  tags: Record<string, string>
  resources: Array<{ service: string; type: string; id: string }>
}

export interface BulkDeleteRequest {
  resources: Array<{ service: string; type: string; id: string }>
}

export interface BulkOperationResult {
  service: string
  type: string
  id: string
  success: boolean
  error?: string
}

export interface BulkOperationResponse {
  results: BulkOperationResult[]
  succeeded: number
  failed: number
}

export interface StepFunctionsStateMachine {
  name: string
  stateMachineArn: string
  type: 'STANDARD' | 'EXPRESS'
  status: string
  creationDate: string
}

export interface StepFunctionsStateMachineDetail {
  stateMachineArn: string
  name: string
  status: string
  definition: Record<string, unknown> | string
  roleArn: string
  type: 'STANDARD' | 'EXPRESS'
  creationDate: string
  loggingConfiguration?: {
    level?: string
    includeExecutionData?: boolean
    destinations?: Array<{ cloudWatchLogsLogGroup?: { logGroupArn: string } }>
  }
}

export interface StepFunctionsExecution {
  executionArn: string
  stateMachineArn: string
  name: string
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMED_OUT' | 'ABORTED'
  startDate: string
  stopDate?: string
}

export interface StepFunctionsExecutionDetail {
  executionArn: string
  stateMachineArn: string
  name: string
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMED_OUT' | 'ABORTED'
  startDate: string
  stopDate?: string
  input: Record<string, unknown> | string
  output?: Record<string, unknown> | string
  error?: string
  cause?: string
}

export interface StepFunctionsHistoryEvent {
  timestamp: string
  type: string
  id: number
  previousEventId?: number
  [key: string]: unknown
}

export interface StartExecutionRequest {
  name?: string
  input?: Record<string, unknown>
}

export interface StartExecutionResponse {
  executionArn: string
  startDate: string
}

export interface StopExecutionRequest {
  error?: string
  cause?: string
}

export interface StopExecutionResponse {
  stopDate: string
}

export interface RDSSecurityGroup {
  VpcSecurityGroupId: string
  Status: string
}

export interface RDSSubnet {
  SubnetIdentifier: string
  SubnetAvailabilityZone: {
    Name: string
  }
  SubnetStatus: string
}

export interface RDSSubnetGroup {
  DBSubnetGroupName: string
  DBSubnetGroupDescription: string
  VpcId: string
  Subnets: RDSSubnet[]
  SubnetGroupStatus: string
}

export interface RDSParameterGroup {
  DBParameterGroupName: string
  ParameterApplyStatus: string
}

export interface RDSInstance {
  dbInstanceIdentifier: string
  dbInstanceClass: string
  engine: string
  engineVersion: string
  status: string
  masterUsername: string
  endpoint: string
  port: number
  multiAz: boolean
  availabilityZone: string
  storageType: string
  allocatedStorage: number
  storageEncrypted: boolean
  publiclyAccessible: boolean
  vpcSecurityGroups: RDSSecurityGroup[]
  dbSubnetGroup: RDSSubnetGroup
  parameterGroup: RDSParameterGroup
  tags: Array<{ Key: string; Value: string }>
  createdTime: string | null
  readReplicaSourceIdentifier: string | null
  readReplicaIdentifiers: string[]
}

export interface RDSInstanceDetail {
  instance: {
    dbInstanceIdentifier: string
    dbInstanceClass: string
    engine: string
    engineVersion: string
    status: string
    masterUsername: string
    endpoint: string
    port: number
    multiAz: boolean
    availabilityZone: string
    storageType: string
    allocatedStorage: number
    iops?: number
    storageEncrypted: boolean
    kmsKeyId?: string
    publiclyAccessible: boolean
    vpcSecurityGroups: RDSSecurityGroup[]
    dbSubnetGroup: RDSSubnetGroup
    dbParameterGroups: RDSParameterGroup[]
    optionGroupMemberships: Array<{ OptionGroupName: string; Status: string }>
    tags: Array<{ Key: string; Value: string }>
    createdTime: string | null
    backupRetentionPeriod: number
    preferredBackupWindow: string
    preferredMaintenanceWindow: string
    readReplicaSourceIdentifier: string | null
    readReplicaIdentifiers: string[]
    certificateDetails: {
      CAIdentifier?: string
      ValidTill?: string
    }
    pendingModifiedValues: Record<string, unknown>
    latestRestorableTime: string | null
    earliestRestorableTime: string | null
  }
}

export interface RDSClusterMember {
  DBInstanceIdentifier: string
  IsClusterWriter: boolean
  DBClusterParameterGroupStatus: string
  PromotionTier: number
}

export interface RDSCluster {
  dbClusterIdentifier: string
  engine: string
  engineVersion: string
  status: string
  masterUsername: string
  endpoint: string
  readerEndpoint: string
  port: number
  multiAz: boolean
  storageType: string
  allocatedStorage: number
  storageEncrypted: boolean
  vpcSecurityGroups: RDSSecurityGroup[]
  dbSubnetGroup: string
  parameterGroup: string
  tags: Array<{ Key: string; Value: string }>
  createdTime: string | null
  earliestRestorableTime: string | null
  latestRestorableTime: string | null
  backupRetentionPeriod: number
  preferredBackupWindow: string
  preferredMaintenanceWindow: string
  readReplicaIdentifiers: string[]
  dbClusterMembers: RDSClusterMember[]
  serverlessV2ScalingConfiguration: Record<string, unknown>
}

export interface RDSClusterDetail {
  cluster: {
    dbClusterIdentifier: string
    engine: string
    engineVersion: string
    status: string
    masterUsername: string
    endpoint: string
    readerEndpoint: string
    port: number
    multiAz: boolean
    storageType: string
    allocatedStorage: number
    storageEncrypted: boolean
    kmsKeyId?: string
    vpcSecurityGroups: RDSSecurityGroup[]
    dbSubnetGroup: string
    dbClusterParameterGroup: string
    optionGroupMemberships: Array<{ OptionGroupName: string; Status: string }>
    tags: Array<{ Key: string; Value: string }>
    createdTime: string | null
    earliestRestorableTime: string | null
    latestRestorableTime: string | null
    backupRetentionPeriod: number
    preferredBackupWindow: string
    preferredMaintenanceWindow: string
    readReplicaIdentifiers: string[]
    dbClusterMembers: RDSClusterMember[]
    serverlessV2ScalingConfiguration: Record<string, unknown>
    scalingConfigurationInfo: Record<string, unknown>
    pendingModifiedValues: Record<string, unknown>
  }
}

export interface RDSSnapshot {
  snapshotIdentifier: string
  snapshotType: string
  status: string
  sourceType: 'instance' | 'cluster'
  sourceIdentifier: string
  engine: string
  engineVersion: string
  allocatedStorage: number
  snapshotCreateTime: string | null
  snapshotSize: number
  encrypted: boolean
  kmsKeyId?: string
  tags: Array<{ Key: string; Value: string }>
}

export interface RDSParameterGroupInfo {
  name: string
  family: string
  description: string
  source: 'instance' | 'cluster'
  tags: Array<{ Key: string; Value: string }>
}

export interface RDSParameter {
  name: string
  value: string
  description: string
  dataType: string
  allowedValues: string
  isModifiable: boolean
  applyMethod: string
}

export interface RDSParameterGroupDetail {
  parameterGroup: {
    name: string
    family: string
    description: string
    source: 'instance' | 'cluster'
    parameters: RDSParameter[]
  }
}

export interface RDSInstancesResponse {
  instances: RDSInstance[]
}

export interface RDSClustersResponse {
  clusters: RDSCluster[]
}

export interface RDSSnapshotsResponse {
  snapshots: RDSSnapshot[]
}

export interface RDSParameterGroupsResponse {
  parameterGroups: RDSParameterGroupInfo[]
}
// --- CloudWatch Monitoring (#123) ---

export interface CloudWatchDashboardEntry {
  name: string
  lastModified: string | null
  size: number
}

export interface CloudWatchWidget {
  type?: string
  x?: number
  y?: number
  width?: number
  height?: number
  properties?: Record<string, unknown>
}

export interface CloudWatchDashboardDetail {
  name: string
  body: { widgets?: CloudWatchWidget[]; [key: string]: unknown }
}

export interface CloudWatchAlarm {
  name: string
  arn: string
  description: string | null
  state: 'OK' | 'ALARM' | 'INSUFFICIENT_DATA'
  stateReason: string | null
  stateUpdated: string | null
  namespace: string | null
  metricName: string | null
  statistic: string | null
  period: number | null
  evaluationPeriods: number | null
  threshold: number | null
  comparisonOperator: string | null
  dimensions: Array<{ name: string; value: string }>
}

export interface MetricDataQueryInput {
  id: string
  namespace: string
  metricName: string
  dimensions?: Array<{ name: string; value: string }>
  stat?: string
  period?: number
}

export interface MetricSeries {
  id: string
  label: string
  timestamps: string[]
  values: number[]
}

// --- SNS (#75) ---

export interface SNSTopic {
  arn: string
  name: string
  displayName: string | null
  fifo: boolean
  contentBasedDeduplication: boolean
  subscriptionsConfirmed: number
  subscriptionsPending: number
  owner: string | null
  kmsMasterKeyId: string | null
}

export interface SNSSubscription {
  arn: string
  protocol: string
  endpoint: string
  owner: string
  pending: boolean
  filterPolicy: Record<string, unknown> | string | null
  rawMessageDelivery: boolean
}

export interface SNSTopicDetail extends SNSTopic {
  attributes: Record<string, string>
  subscriptions: SNSSubscription[]
}

// --- Bedrock ---

export interface BedrockModel {
  modelId: string
  modelName: string
  providerName: string
  inputModalities: string[]
  outputModalities: string[]
}

export interface BedrockModelsResponse {
  models: BedrockModel[]
}

export interface BedrockConverseRequest {
  modelId: string
  prompt: string
  system?: string
  maxTokens?: number
  temperature?: number
  topP?: number
}

export interface BedrockConverseResponse {
  modelId: string
  text: string
  stopReason: string | null
  usage: { inputTokens: number; outputTokens: number; totalTokens: number }
  latencyMs: number | null
  roundTripMs: number
}

// --- Learn ---

export interface LearnStepCommands {
  cli?: string
}

/** One flag of a command, explained. */
export interface LearnCliNote {
  flag: string
  note: string
}

/** Where in StackPort this step is done, and what to type into it. */
export interface LearnConsolePath {
  hotspotId: string
  route: string
  label: string
  fields?: { label: string; value: string }[]
}

export interface LearnVerifySpec {
  type: string
  params: Record<string, unknown>
}

export interface LearnStep {
  id: string
  title: string
  instruction: string
  console?: LearnConsolePath
  commands?: LearnStepCommands
  cliNotes?: LearnCliNote[]
  verify: LearnVerifySpec | null
  autoVerify?: boolean
  hint?: string
  whyItMatters?: string
  docsUrl?: string
}

/** A resource name the learner picks, substituted into everything they see. */
export interface LearnVariableSpec {
  name: string
  label: string
  default: string
  description?: string
  pattern?: string
  patternMessage?: string
}

export interface LearnCompletion {
  title?: string
  summary: string
  takeaways?: string[]
  nextHint?: string
}

export interface LearnLesson {
  id: string
  title: string
  summary: string
  service?: string
  level?: string
  durationMinutes?: number
  docsUrl?: string
  variables?: LearnVariableSpec[]
  steps: LearnStep[]
  completion?: LearnCompletion
}

export interface LearnTrail {
  id: string
  title: string
  description: string
  lessons: LearnLesson[]
}

export interface LearnTrailSummary {
  id: string
  title: string
  description: string
  lessonCount: number
  totalSteps: number
  completedSteps: number
}

/** lessonId -> step ids */
export type LearnCompleted = Record<string, string[]>

/** lessonId -> variable name -> value */
export type LearnVariables = Record<string, Record<string, string>>

/** Shell setup the CLI needs for this endpoint's emulator, beyond --endpoint-url. */
export interface LearnCliSetup {
  emulator: string
  script: string
  note: string | null
}

export interface LearnTrailResponse {
  trail: LearnTrail
  completed: LearnCompleted
  skipped: LearnCompleted
  variables: LearnVariables
}

export interface LearnProgressResponse {
  completed: LearnCompleted
  skipped: LearnCompleted
}

export interface LearnVerifyResponse extends LearnProgressResponse {
  passed: boolean
  verifyStatus: 'ok' | 'service_unreachable' | 'error'
  message: string
}

export interface KMSKey {
  status: string
  creationDate: string
  keySpec: string
  keyUsage: string
  keyID: string
  keyArn: string
  aliases?: string[]
}

export type Tag = {
  TagKey: string;
  TagValue: string;
};

export interface KMSKeyDetail {
  keyId?: string
  arn?: string
  keySpec?: string
  keyUsage?: string
  creationDate?: string
  keyManager?: string
  status: string
  expiresAt?: string
  origin: string
  description?: string
  tags: Tag[] | []
  rotationStatus: {
    keyRotationEnabled?: boolean
    rotationPeriodInDays?: number
    nextRotationDate?: string
    onDemandRotationStartDate?: string
  }
}

export interface KMSKeyGrant {
  grantID: string
  grantee: string
  operations: string[]
  creationDate: string
}

export interface KMSKeyAlias {
  aliasName: string
  aliasArn: string
  creationDate?: string
}

export interface KMSAlias extends KMSKeyAlias {
  targetKeyId?: string | null
}

// --- API Explorer ---

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }

export type ExplorerAccess = 'read' | 'write'

export interface ExplorerServiceSummary {
  name: string
  fullName: string | null
}

export interface ExplorerServicesResponse {
  botocoreVersion: string
  services: ExplorerServiceSummary[]
}

export interface ExplorerOperationSummary {
  name: string
  summary: string
  access: ExplorerAccess
  paginated: boolean
  deprecated: boolean
  streaming: boolean
  eventStream: boolean
}

export interface ExplorerService {
  name: string
  fullName: string | null
  apiVersion: string
  protocol: string
  documentation: string
  operations: ExplorerOperationSummary[]
}

export interface ExplorerMember {
  name: string
  shape: string
  documentation?: string
  idempotencyToken?: boolean
}

interface ExplorerShapeBase {
  min?: number
  max?: number
  pattern?: string
  sensitive?: boolean
}

/** One shape of an operation's input. Members, list items and map entries name other shapes in the same graph. */
export type ExplorerShape = ExplorerShapeBase &
  (
    | { type: 'structure'; required: string[]; members: ExplorerMember[]; union?: boolean }
    | { type: 'list'; member: string }
    | { type: 'map'; key: string; value: string }
    | { type: 'string'; enum?: string[] }
    | { type: 'blob'; streaming?: boolean }
    | { type: 'integer' | 'long' | 'float' | 'double' | 'boolean' | 'timestamp' | 'document' }
  )

export interface ExplorerShapeGraph {
  root: string
  shapes: Record<string, ExplorerShape>
}

export interface ExplorerOperation {
  service: string
  name: string
  documentation: string
  access: ExplorerAccess
  deprecated: boolean
  methodName: string
  /** The AWS CLI command, such as `s3api list-objects-v2`, or null when the AWS CLI has none */
  cliCommand: string | null
  /** The AWS CLI option for each top-level input member, such as `--queue-name` */
  cliOptions: Record<string, string>
  pagination: { inputTokens: string[]; limitKey: string | null; resultKeys: string[] } | null
  streamingInput: boolean
  streamingOutput: boolean
  eventStreamInput: boolean
  eventStreamOutput: boolean
  input: ExplorerShapeGraph | null
}

export interface ExplorerRunRequest {
  params: JsonObject
  paginate: boolean
  maxPages: number
}

export interface ExplorerResponse {
  /** null when the response was too large to show */
  body: JsonObject | null
  metadata: {
    httpStatusCode: number | null
    requestId: string | null
    retryAttempts: number | null
  }
}

export interface ExplorerRunResponse {
  /** One per call: more than one when pages were followed */
  responses: ExplorerResponse[]
  durationMs: number
  /** The parameters that continue where this run stopped, when there's more */
  nextToken: JsonObject | null
  notices: string[]
}

// --- Activity (CloudTrail LookupEvents) ---

/** What CloudTrail's LookupEvents filters on. A lookup takes one of them, not a combination. */
export type LookupAttributeKey =
  | 'EventId'
  | 'EventName'
  | 'ReadOnly'
  | 'Username'
  | 'ResourceType'
  | 'ResourceName'
  | 'EventSource'
  | 'AccessKeyId'

export interface ActivityLookup {
  attribute: LookupAttributeKey
  value: string
}

export interface ActivityQuery {
  startTime: string
  /** null: up to now */
  endTime: string | null
  lookup: ActivityLookup | null
  nextToken?: string
}

export interface ActivityResource {
  type: string | null
  name: string | null
}

export interface ActivityEvent {
  eventId: string
  eventName: string
  eventSource: string
  eventTime: string | null
  username: string | null
  accessKeyId: string | null
  readOnly: boolean | null
  resources: ActivityResource[]
  errorCode: string | null
  errorMessage: string | null
  sourceIpAddress: string | null
  userAgent: string | null
  awsRegion: string | null
  /** CloudTrailEvent, parsed */
  record: JsonObject | null
  /** CloudTrailEvent as the endpoint sent it, when it isn't a JSON object */
  rawRecord: string | null
}

export interface ActivityPage {
  events: ActivityEvent[]
  nextToken: string | null
  /** The window the lookup used: the next page asks for the same one */
  startTime: string
  endTime: string | null
}

// --- Try it ---

export type TryItMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export interface TryItNameValue {
  name: string
  value: string
}

/** One request to a stage or function URL. Where it goes is worked out by the backend. */
export interface TryItRequest {
  method: TryItMethod
  /** Below the stage or function URL, as written in a URL */
  path: string
  query: TryItNameValue[]
  headers: TryItNameValue[]
  body: string | null
  /** Required on AWS: the person agreed to call a real resource */
  confirmed: boolean
}

export interface TryItResponse {
  request: { method: TryItMethod; url: string; headers: [string, string][] }
  status: number
  reason: string
  headers: [string, string][]
  /** The body when it is UTF-8 text; otherwise `bodyBase64` holds it */
  bodyText: string | null
  bodyBase64: string | null
  bodyBytes: number
  /** Only the beginning of a long body was read */
  truncated: boolean
  durationMs: number
  notices: string[]
}

/** A stage, and where Try it sends its requests (null when it can't) */
export interface TryItStageTarget {
  stage: string
  url: string | null
}

export interface TryItFunctionUrlTarget {
  /** The alias the URL belongs to, null for the function itself */
  qualifier: string | null
  /** As the endpoint returned it */
  functionUrl: string
  authType: string | null
  url: string | null
}

export interface TryItTargets<T> {
  realAws: boolean
  /** Why the targets have no address, said plainly */
  problem: string | null
  targets: T[]
}

/** What a request is sent to */
export type TryItTarget =
  | { kind: 'rest-stage' | 'http-stage'; apiId: string; stage: string }
  | { kind: 'function-url'; functionName: string; qualifier: string | null }

// --- Connection details ---

export interface ConnectionSnippet {
  label: string
  text: string
}

/** One way to connect: the address to use from this machine, and commands to copy. */
export interface ResourceConnection {
  label: string
  /** host:port, a broker list or a URL */
  address: string
  /** What the endpoint returned, when StackPort adjusted it */
  returned: string | null
  snippets: ConnectionSnippet[]
}

export interface ConnectionDetailsResponse {
  connections: ResourceConnection[]
  /** Why there is nothing to connect to yet */
  problem: string | null
  notes: string[]
  /** Shell setup the commands need first (AWS Emulator's keys and certificate) */
  cliSetup: LearnCliSetup | null
}

export interface CognitoUserPool {
  id: string
  name: string
  /** From describe_user_pool; null when the emulator omits it or the call fails. */
  estimatedNumberOfUsers?: number | null
  creationDate?: string | null
  lastModifiedDate?: string | null
}

export interface CognitoSchemaAttribute {
  Name?: string
  AttributeDataType?: string
  Required?: boolean
  Mutable?: boolean
  DeveloperOnlyAttribute?: boolean
}

export interface CognitoPasswordPolicy {
  MinimumLength?: number
  RequireUppercase?: boolean
  RequireLowercase?: boolean
  RequireNumbers?: boolean
  RequireSymbols?: boolean
  TemporaryPasswordValidityDays?: number
}

/** Raw describe_user_pool UserPool. EstimatedNumberOfUsers may be missing on emulators. */
export interface CognitoUserPoolDetail {
  Id: string
  Name: string
  Status?: string
  CreationDate?: string
  LastModifiedDate?: string
  EstimatedNumberOfUsers?: number
  MfaConfiguration?: string
  Policies?: { PasswordPolicy?: CognitoPasswordPolicy }
  SchemaAttributes?: CognitoSchemaAttribute[]
  UserPoolTags?: Record<string, string>
  LambdaConfig?: Record<string, string | Record<string, string>>
}

export interface CognitoUser {
  username: string
  status?: string | null
  enabled?: boolean | null
  created?: string | null
  modified?: string | null
  attributes: Record<string, string>
}

export interface CognitoUserDetail extends CognitoUser {
  /** Null when the groups could not be listed. */
  groups: string[] | null
}

export interface CognitoGroup {
  name: string
  description?: string | null
  precedence?: number | null
  roleArn?: string | null
}

export interface CognitoGroupMember {
  username: string
  status?: string | null
  enabled?: boolean | null
  email?: string | null
}

export interface CognitoGroupDetail extends CognitoGroup {
  created?: string | null
  modified?: string | null
  members: CognitoGroupMember[] | null
}

export interface CognitoUserPoolClient {
  clientId: string
  clientName?: string | null
  detailsAvailable: boolean
  hasSecret: boolean | null
  explicitAuthFlows: string[]
  allowedOAuthFlows: string[]
  callbackURLs: string[]
  tokenValidity: {
    accessToken?: number | null
    idToken?: number | null
    refreshToken?: number | null
    units?: { AccessToken?: string; IdToken?: string; RefreshToken?: string } | null
  }
}

export interface CognitoIdentityPool {
  id: string
  name: string
}

export interface CognitoIdentityProvider {
  ProviderName?: string
  ClientId?: string
  ServerSideTokenCheck?: boolean
}

export interface CognitoMappingRule {
  Claim?: string
  MatchType?: string
  Value?: string
  RoleARN?: string
}

export interface CognitoRoleMapping {
  Type?: string
  AmbiguousRoleResolution?: string
  RulesConfiguration?: { Rules?: CognitoMappingRule[] }
}

/** Raw describe_identity_pool response minus ResponseMetadata, plus get_identity_pool_roles output. */
export interface CognitoIdentityPoolDetail {
  IdentityPoolId: string
  IdentityPoolName: string
  AllowUnauthenticatedIdentities?: boolean
  AllowClassicFlow?: boolean
  CognitoIdentityProviders?: CognitoIdentityProvider[]
  SupportedLoginProviders?: Record<string, string>
  DeveloperProviderName?: string
  OpenIdConnectProviderARNs?: string[]
  SamlProviderARNs?: string[]
  /** Null when get_identity_pool_roles fails (some emulators lack it). */
  roles: ({ authenticated?: string; unauthenticated?: string } & Record<string, string>) | null
  /** Raw RoleMappings keyed by provider. Empty when none, null when get_identity_pool_roles fails. */
  roleMappings: Record<string, CognitoRoleMapping> | null
}
