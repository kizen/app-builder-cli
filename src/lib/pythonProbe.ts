/**
 * Finding a system Python: probe each candidate binary for its version and pick one that's new
 * enough. Used by the kizen venv (`kizenVenv.ts`).
 */
import { spawn } from 'node:child_process';

export type PythonVersion = readonly [major: number, minor: number];

export interface FoundPython {
  bin: string;
  version: PythonVersion;
}

function meetsMinimum([major, minor]: PythonVersion, minimum: PythonVersion): boolean {
  return major > minimum[0] || (major === minimum[0] && minor >= minimum[1]);
}

export function formatVersion(version: PythonVersion): string {
  return `${String(version[0])}.${String(version[1])}`;
}

const newer = (a: PythonVersion, b: PythonVersion): boolean =>
  a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

// Probe an interpreter for its (major, minor) version. Resolves null if the
// binary is missing or can't run, so callers can try the next candidate.
export function probePython(bin: string): Promise<[number, number] | null> {
  return new Promise((resolve) => {
    const proc = spawn(bin, ['-c', "import sys; print('%d.%d' % sys.version_info[:2])"], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });

    let out = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf-8');
    });
    proc.on('error', () => {
      resolve(null);
    });
    proc.on('close', (code) => {
      const match = /(\d+)\.(\d+)/.exec(out);

      if (code !== 0 || !match) {
        resolve(null);

        return;
      }

      resolve([Number(match[1]), Number(match[2])]);
    });
  });
}

interface FindPythonResult {
  /** Undefined when no candidate meets the minimum. */
  found: FoundPython | undefined;
  /** One `<bin>: not found` or `<bin>: <x.y> (too old)` per candidate rejected. */
  tried: string[];
}

/**
 * Probes every one of `candidates` against `minimum` and picks the newest that meets it (the
 * earlier candidate on a tie).
 */
export async function findPython(
  candidates: readonly string[],
  minimum: PythonVersion,
  probe: (bin: string) => Promise<PythonVersion | null> = probePython,
): Promise<FindPythonResult> {
  const tried: string[] = [];
  let found: FoundPython | undefined;

  for (const bin of candidates) {
    const version = await probe(bin);

    if (!version) {
      tried.push(`${bin}: not found`);

      continue;
    }

    if (!meetsMinimum(version, minimum)) {
      tried.push(`${bin}: ${formatVersion(version)} (too old)`);

      continue;
    }

    if (found === undefined || newer(version, found.version)) {
      found = { bin, version };
    }
  }

  return { found, tried };
}
