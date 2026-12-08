import type { useApi } from './api.js';
import {
  type KizenEncodedValue,
  type StepInputValue,
  type StepParameter,
  encodeStepInputs,
  encodeStepOutputTypes,
} from '@shared/lib/execution.js';
import type {
  ExecutionResult,
  HttpRequestEntry,
  HttpRequests,
} from './components/ExecutionResultPanel.js';

const SUPPORTED_RUNTIMES = ['python-3-12', 'python-3-13'] as const;
// Matches the remote code-runner default
const DEFAULT_RUNTIME = 'python-3-13';

export interface RemoteExecuteParams {
  script: string;
  scriptRuntime: string;
  inputs: Record<string, StepInputValue>;
  inputParameters: readonly StepParameter[];
  outputParameters: readonly StepParameter[];
  secretNames: string[];
}

interface KizenHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  requestSubmittedAt: string;
  session: boolean;
  responseStatusCode: number;
  responseHeaders: Record<string, string>;
  responseBody: string;
  requestErrorType: string | null;
  duration: number;
}

interface KizenHttpRequests {
  count: number;
  not_logged: number;
  requests: KizenHttpRequest[];
}

interface KizenRunResponse {
  request_id: string;
  duration_ms: number | null;
  values: Record<string, KizenEncodedValue> | null;
  logs: string[] | null;
  http_requests: KizenHttpRequests | null;
  error: { error: string; detail: string } | null;
}

function isSupportedRuntime(runtime: string): boolean {
  return (SUPPORTED_RUNTIMES as readonly string[]).includes(runtime);
}

function decodeOutputValues(
  values: Record<string, KizenEncodedValue> | null,
): Record<string, unknown> {
  if (!values) {
    return {};
  }

  const decoded: Record<string, unknown> = {};

  for (const [key, encoded] of Object.entries(values)) {
    decoded[key] = encoded.v;
  }

  return decoded;
}

function decodeHttpRequests(http: KizenHttpRequests | null): HttpRequests | undefined {
  if (!http) {
    return undefined;
  }

  const requests: HttpRequestEntry[] = http.requests.map((r) => ({
    method: r.method,
    url: r.url,
    headers: r.headers,
    body: r.body,
    requestSubmittedAt: r.requestSubmittedAt,
    session: r.session,
    responseStatusCode: r.responseStatusCode,
    responseHeaders: r.responseHeaders,
    responseBody: r.responseBody,
    requestErrorType: r.requestErrorType,
    duration: r.duration,
  }));

  return {
    count: http.count,
    notLogged: http.not_logged,
    requests,
  };
}

export async function executeRemoteStep(
  request: ReturnType<typeof useApi>,
  params: RemoteExecuteParams,
): Promise<ExecutionResult> {
  const start = Date.now();

  // A missing runtime falls back to the default; a present-but-unsupported one
  // is a config error and hard-fails (mirroring local execution) rather than
  // being silently coerced and run on a different interpreter than declared.
  const runtime = params.scriptRuntime || DEFAULT_RUNTIME;

  if (!isSupportedRuntime(runtime)) {
    return {
      success: false,
      outputValues: {},
      logs: [],
      stdout: '',
      stderr: '',
      error:
        `Unsupported runtime "${runtime}". Supported runtimes: ` +
        `${SUPPORTED_RUNTIMES.join(', ')}. Update the step's config.json "runtime" field ` +
        `(e.g. "python 3.13").`,
      exitCode: 1,
      durationMs: Date.now() - start,
    };
  }

  const body: Record<string, unknown> = {
    user_script: params.script,
    runtime,
    secrets: params.secretNames.length > 0 ? params.secretNames : undefined,
    inputs: encodeStepInputs(params.inputParameters, params.inputs),
    output_types: encodeStepOutputTypes(params.outputParameters),
  };

  try {
    const response = await request('/coderunner/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const durationMs = Date.now() - start;

    if (!response.ok) {
      const text = await response.text();

      return {
        success: false,
        outputValues: {},
        logs: [],
        stdout: '',
        stderr: '',
        error: `Remote runner returned ${String(response.status)}: ${text}`,
        exitCode: 1,
        durationMs,
      };
    }

    const data = (await response.json()) as KizenRunResponse;
    const hasError = data.error !== null;

    const httpRequests = decodeHttpRequests(data.http_requests);

    const result: ExecutionResult = {
      success: !hasError,
      outputValues: decodeOutputValues(data.values),
      logs: data.logs ?? [],
      stdout: '',
      stderr: '',
      exitCode: hasError ? 1 : 0,
      durationMs: data.duration_ms ?? durationMs,
      ...(httpRequests && { httpRequests }),
    };

    if (hasError && data.error) {
      result.error = data.error.detail
        ? `${data.error.error}\n${data.error.detail}`
        : data.error.error;
    }

    return result;
  } catch (err) {
    return {
      success: false,
      outputValues: {},
      logs: [],
      stdout: '',
      stderr: '',
      error: `Remote execution failed: ${err instanceof Error ? err.message : String(err)}`,
      exitCode: 1,
      durationMs: Date.now() - start,
    };
  }
}
