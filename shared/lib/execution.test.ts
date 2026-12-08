import { describe, expect, it } from 'vitest';
import {
  buildStepInputs,
  encodeStepInputs,
  encodeStepOutputTypes,
  isListParameter,
  normalizeStepInputs,
  type StepParameter,
  toListStepInputValue,
  toStepInputValue,
} from './execution.js';

const scalar = (name: string, dataType = 'string'): StepParameter => ({
  name,
  data_type: dataType,
});

const list = (name: string, dataType = 'string'): StepParameter => ({
  name,
  data_type: dataType,
  is_list: true,
});

describe('toStepInputValue', () => {
  it('treats an untouched field as absent', () => {
    expect(toStepInputValue(undefined)).toBe(null);
    expect(toStepInputValue(null)).toBe(null);
  });

  it('treats an empty field as absent', () => {
    expect(toStepInputValue('')).toBe(null);
  });

  it('treats a whitespace-only field as absent', () => {
    expect(toStepInputValue('   ')).toBe(null);
    expect(toStepInputValue('\t\n')).toBe(null);
  });

  it('passes a supplied value through untrimmed', () => {
    expect(toStepInputValue('1')).toBe('1');
    expect(toStepInputValue(' padded ')).toBe(' padded ');
  });

  it('keeps values that are falsy as strings', () => {
    expect(toStepInputValue('0')).toBe('0');
    expect(toStepInputValue('false')).toBe('false');
  });
});

describe('buildStepInputs', () => {
  it('includes every declared input even when nothing was entered', () => {
    expect(buildStepInputs([scalar('header_row'), scalar('sheet_name')], {})).toEqual({
      header_row: null,
      sheet_name: null,
    });
  });

  it('sends null rather than empty string for a blank input', () => {
    expect(buildStepInputs([scalar('header_row')], { header_row: '' })).toEqual({
      header_row: null,
    });
  });

  it('keeps supplied values', () => {
    expect(
      buildStepInputs([scalar('header_row'), scalar('sheet_name')], { header_row: '2' }),
    ).toEqual({
      header_row: '2',
      sheet_name: null,
    });
  });

  it('ignores stored values for inputs the step no longer declares', () => {
    expect(buildStepInputs([scalar('kept')], { kept: 'a', removed: 'b' })).toEqual({ kept: 'a' });
  });

  it('builds a list input from one value per line, keeping commas inside a value', () => {
    expect(
      buildStepInputs([list('issue_keys'), scalar('project')], {
        issue_keys: 'KZN-1\nKZN-2, with comma',
        project: 'KZN',
      }),
    ).toEqual({ issue_keys: ['KZN-1', 'KZN-2, with comma'], project: 'KZN' });
  });

  it('keeps a multi-line scalar value as one string', () => {
    expect(buildStepInputs([scalar('body')], { body: 'a\nb' })).toEqual({ body: 'a\nb' });
  });
});

describe('isListParameter', () => {
  it('treats only is_list === true as a list', () => {
    expect(isListParameter(list('a'))).toBe(true);
    expect(isListParameter(scalar('a'))).toBe(false);

    for (const isList of [false, 'true', 1, null, undefined, {}]) {
      expect(isListParameter({ name: 'a', data_type: 'string', is_list: isList })).toBe(false);
    }
  });
});

describe('toListStepInputValue', () => {
  it('drops blank lines and trims values', () => {
    expect(toListStepInputValue('  KZN-1 \n\n\t\nKZN-2\r\n   \n KZN-3')).toEqual([
      'KZN-1',
      'KZN-2',
      'KZN-3',
    ]);
  });

  it('treats a list with no values as unset, like the backend sends an unmapped or null list', () => {
    expect(toListStepInputValue(undefined)).toBe(null);
    expect(toListStepInputValue(null)).toBe(null);
    expect(toListStepInputValue('')).toBe(null);
    expect(toListStepInputValue(' \n\t\n  ')).toBe(null);
  });
});

describe('encodeStepInputs', () => {
  it('encodes a list string input as an array with the array type code', () => {
    expect(encodeStepInputs([list('issue_keys')], { issue_keys: ['KZN-1', 'KZN-2'] })).toEqual({
      issue_keys: { t: 'a[s]', v: ['KZN-1', 'KZN-2'] },
    });
  });

  it('encodes a list uuid input as an array with the array type code', () => {
    const ids = ['3b241101-e2bb-4255-8caf-4136c566a962', '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b'];

    expect(encodeStepInputs([list('record_ids', 'uuid')], { record_ids: ids })).toEqual({
      record_ids: { t: 'a[u]', v: ids },
    });
  });

  it('encodes an empty list input as null with the array type code', () => {
    const parameters = [list('issue_keys')];

    expect(
      encodeStepInputs(parameters, buildStepInputs(parameters, { issue_keys: '\n  \n' })),
    ).toEqual({ issue_keys: { t: 'a[s]', v: null } });
  });

  it('leaves scalar encoding unchanged', () => {
    expect(
      encodeStepInputs([scalar('name'), scalar('count', 'number'), scalar('owner', 'employee')], {
        name: 'Ada',
        count: '3',
        owner: null,
      }),
    ).toEqual({
      name: { t: 's', v: 'Ada' },
      count: { t: 'n', v: '3' },
      owner: { t: 'u', v: null },
    });
  });

  it('encodes a parameter whose is_list is not exactly true as a scalar', () => {
    const parameters = [
      { name: 'a', data_type: 'string', is_list: 'true' },
      { name: 'b', data_type: 'uuid', is_list: 1 },
      { name: 'c', data_type: 'string', is_list: false },
    ] satisfies StepParameter[];
    const inputs = buildStepInputs(parameters, { a: 'x\ny', b: 'id', c: 'z' });

    expect(encodeStepInputs(parameters, inputs)).toEqual({
      a: { t: 's', v: 'x\ny' },
      b: { t: 'u', v: 'id' },
      c: { t: 's', v: 'z' },
    });
  });

  it('sends no inputs when the step declares none', () => {
    expect(encodeStepInputs([], {})).toBe(null);
  });

  it('rejects an unknown data_type naming the input', () => {
    expect(() => encodeStepInputs([list('bad', 'widget')], { bad: ['x'] })).toThrow(
      'Input "bad" has data_type "widget"',
    );
  });
});

describe('encodeStepOutputTypes', () => {
  it('declares list output types with the array code', () => {
    expect(encodeStepOutputTypes([list('keys'), list('ids', 'uuid'), scalar('summary')])).toEqual({
      keys: 'a[s]',
      ids: 'a[u]',
      summary: 's',
    });
  });

  it('declares a parameter whose is_list is not exactly true as a scalar', () => {
    expect(encodeStepOutputTypes([{ name: 'keys', data_type: 'string', is_list: 'yes' }])).toEqual({
      keys: 's',
    });
  });

  it('declares no output types when the step declares none', () => {
    expect(encodeStepOutputTypes([])).toBe(null);
  });
});

describe('normalizeStepInputs', () => {
  it('returns an empty map when the body carried no inputs', () => {
    expect(normalizeStepInputs(undefined)).toEqual({});
  });

  it('converts a blank value posted by a non-viewer caller to null', () => {
    expect(normalizeStepInputs({ header_row: '' })).toEqual({ header_row: null });
    expect(normalizeStepInputs({ header_row: '  ' })).toEqual({ header_row: null });
  });

  it('passes null through', () => {
    expect(normalizeStepInputs({ header_row: null })).toEqual({ header_row: null });
  });

  it('renders non-string scalars as text', () => {
    expect(normalizeStepInputs({ n: 5, b: false })).toEqual({ n: '5', b: 'false' });
  });

  it('keeps a list of strings as a list so the script receives a Python list', () => {
    expect(normalizeStepInputs({ issue_keys: ['KZN-1', 'KZN-2'] })).toEqual({
      issue_keys: ['KZN-1', 'KZN-2'],
    });
  });

  it('serializes objects and non-string arrays rather than stringifying them badly', () => {
    expect(normalizeStepInputs({ rows: [1, 2] })).toEqual({ rows: '[1,2]' });
    expect(normalizeStepInputs({ o: { a: 1 } })).toEqual({ o: '{"a":1}' });
  });
});
