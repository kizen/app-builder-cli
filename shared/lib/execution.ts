export interface HttpRequestEntry {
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

export interface HttpRequests {
  count: number;
  notLogged: number;
  requests: HttpRequestEntry[];
}

export interface ExecutionResult {
  success: boolean;
  outputValues: Record<string, unknown>;
  logs: string[];
  stdout: string;
  stderr: string;
  error?: string;
  exitCode: number;
  durationMs: number;
  httpRequests?: HttpRequests;
}

// A list input is an array of its non-blank values; null means the input is unset.
export type StepInputValue = string | string[] | null;

// A step input or output as packaged in automation_action_configs. `is_list` is
// read as `unknown` because the bundle on disk is an unchecked cast: only `true`
// marks a list parameter, and anything else (omitted, "true", 1) is a scalar.
export interface StepParameter {
  name: string;
  data_type: unknown;
  is_list?: unknown;
}

export function isListParameter(parameter: StepParameter): boolean {
  return parameter.is_list === true;
}

export function toStepInputValue(raw: string | null | undefined): StepInputValue {
  return raw === undefined || raw === null || raw.trim() === '' ? null : raw;
}

// List values are entered one per line, since a value can contain commas. Each
// line is trimmed and blank lines are dropped; no values at all means unset,
// matching how the backend sends an unmapped or null list input.
export function toListStepInputValue(raw: string | null | undefined): StepInputValue {
  const values = (raw ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

  return values.length === 0 ? null : values;
}

export function buildStepInputs(
  parameters: readonly StepParameter[],
  rawValues: Record<string, string>,
): Record<string, StepInputValue> {
  return Object.fromEntries(
    parameters.map((parameter) => [
      parameter.name,
      isListParameter(parameter)
        ? toListStepInputValue(rawValues[parameter.name])
        : toStepInputValue(rawValues[parameter.name]),
    ]),
  );
}

function coerceStepInputValue(value: unknown): StepInputValue {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string') {
    return toStepInputValue(value);
  }

  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }

  if (typeof value === 'function' || typeof value === 'symbol') {
    return null;
  }

  // A list input arrives as an array of strings and reaches the script as a list.
  if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
    return value;
  }

  return JSON.stringify(value);
}

export function normalizeStepInputs(
  inputs: Record<string, unknown> | undefined,
): Record<string, StepInputValue> {
  if (!inputs) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(inputs).map(([name, value]) => [name, coerceStepInputValue(value)]),
  );
}

// Wire encoding for the remote code runner (/coderunner/run). Types are Kizen
// minified codes; a list parameter uses the typed-array code `a[<code>]`
// (webapp apps/core/type_mappings.py parse_type).
type AutomationDataType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'phone_number'
  | 'uuid'
  | 'employee'
  | 'entity';

const DATA_TYPE_TO_KIZEN = {
  string: 's',
  number: 'n',
  boolean: 'b',
  date: 'd',
  datetime: 'dt',
  phone_number: 'p',
  uuid: 'u',
  employee: 'u',
  entity: 'u',
} satisfies Record<AutomationDataType, string>;

export interface KizenEncodedValue {
  t: string;
  v: unknown;
}

export function toKizenType(
  dataType: unknown,
  kind: 'Input' | 'Output',
  parameterName: string,
): string {
  const kizenType =
    typeof dataType === 'string'
      ? (DATA_TYPE_TO_KIZEN as Record<string, string | undefined>)[dataType.toLowerCase()]
      : undefined;

  if (kizenType === undefined) {
    const found = dataType === undefined ? 'missing' : JSON.stringify(dataType);

    throw new Error(
      `${kind} "${parameterName}" has data_type ${found}, which is not a valid automation ` +
        `data type. Valid values: ${Object.keys(DATA_TYPE_TO_KIZEN).join(', ')}. ` +
        `Rebuild the plugin to see the full validation report.`,
    );
  }

  return kizenType;
}

function toKizenParameterType(parameter: StepParameter, kind: 'Input' | 'Output'): string {
  const kizenType = toKizenType(parameter.data_type, kind, parameter.name);

  return isListParameter(parameter) ? `a[${kizenType}]` : kizenType;
}

export function encodeStepInputs(
  parameters: readonly StepParameter[],
  inputs: Record<string, StepInputValue>,
): Record<string, KizenEncodedValue> | null {
  if (parameters.length === 0) {
    return null;
  }

  return Object.fromEntries(
    parameters.map((parameter) => [
      parameter.name,
      { t: toKizenParameterType(parameter, 'Input'), v: inputs[parameter.name] ?? null },
    ]),
  );
}

export function encodeStepOutputTypes(
  parameters: readonly StepParameter[],
): Record<string, string> | null {
  if (parameters.length === 0) {
    return null;
  }

  return Object.fromEntries(
    parameters.map((parameter) => [parameter.name, toKizenParameterType(parameter, 'Output')]),
  );
}
