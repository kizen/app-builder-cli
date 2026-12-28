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
  // The backend sends `{}` when it has no network log.
  http_requests: KizenHttpRequests | { requests?: never } | null;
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

function decodeHttpRequests(http: KizenRunResponse['http_requests']): HttpRequests | undefined {
  if (!http?.requests) {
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

// A failed run is a 400 with the same body as a 200. Other 400s (e.g. request
// validation) have a different shape and return undefined.
function parseFailedRun(text: string): KizenRunResponse | undefined {
  try {
    const data = JSON.parse(text) as { error?: { error?: unknown } | null } | null;

    return typeof data?.error?.error === 'string' ? (data as KizenRunResponse) : undefined;
  } catch {
    return undefined;
  }
}

export async function executeRemoteStep(
  request: ReturnType<typeof useApi>,
  params: RemoteExecuteParams,
): Promise<ExecutionResult> {
  const start = Date.now();

  // A missing runtime falls back to the default; a present-but-unsupported one
  // is a config error and hard-fails rather than being silently coerced and run
  // on a different interpreter than declared.
  const runtime = params.scriptRuntime || DEFAULT_RUNTIME;

  if (!isSupportedRuntime(runtime)) {
    return {
      success: false,
      outputValues: {},
      logs: [],
      error:
        `Unsupported runtime "${runtime}". Supported runtimes: ` +
        `${SUPPORTED_RUNTIMES.join(', ')}. Update the step's config.json "runtime" field ` +
        `(e.g. "python 3.13").`,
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

    let data: KizenRunResponse;

    if (response.ok) {
      data = (await response.json()) as KizenRunResponse;
    } else {
      const text = await response.text();
      const failedRun = response.status === 400 ? parseFailedRun(text) : undefined;

      if (!failedRun) {
        return {
          success: false,
          outputValues: {},
          logs: [],
          error: `Remote runner returned ${String(response.status)}: ${text}`,
          durationMs,
        };
      }

      data = failedRun;
    }

    const hasError = data.error !== null;

    const httpRequests = decodeHttpRequests(data.http_requests);

    const result: ExecutionResult = {
      success: !hasError,
      outputValues: decodeOutputValues(data.values),
      logs: data.logs ?? [],
      // A failed run's duration_ms is in seconds (or 0), so use the measured time.
      durationMs: response.ok ? (data.duration_ms ?? durationMs) : durationMs,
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
      error: `Remote execution failed: ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Date.now() - start,
    };
  }
}
