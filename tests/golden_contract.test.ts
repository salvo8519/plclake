import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SimulationRunManager } from '../src/simulationRunner.ts';
import type { MlFeatureRow } from '../src/types/pipeline.ts';

interface GoldenFixtureCase {
  id: string;
  windowMinutes: 1 | 5 | 15;
  events: Array<Record<string, unknown>>;
  expected: {
    accepted: number;
    quarantined: number;
    minOutOfOrder?: number;
    quarantineReasonIncludes?: string;
    featureCount: number;
    feature?: Partial<MlFeatureRow>;
  };
}

interface GoldenFixtureFile {
  contractVersion: string;
  cases: GoldenFixtureCase[];
}

describe('Golden Telemetry Contract Fixtures (v2)', async () => {
  // The fixtures are recorded data with fixed dates: the age limit for live gateways
  // (INGEST_MAX_EVENT_AGE_DAYS) does not apply to them.
  beforeAll(() => {
    vi.stubEnv('INGEST_MAX_EVENT_AGE_DAYS', '0');
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  const fixturePath = path.join(process.cwd(), 'tests', 'fixtures', 'golden-telemetry-v2.json');
  const raw = await fs.readFile(fixturePath, 'utf8');
  const fixture = JSON.parse(raw) as GoldenFixtureFile;

  for (const tc of fixture.cases) {
    it(`satisfies golden contract case: ${tc.id}`, async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `plclake-golden-${tc.id}-`));
      const manager = new SimulationRunManager(tmpDir);
      await manager.init();

      try {
        const result = manager.ingestExternalBatch(tc.events, { windowMinutes: tc.windowMinutes });
        expect(result.accepted).toBe(tc.expected.accepted);
        expect(result.quarantined).toBe(tc.expected.quarantined);

        const snapshot = manager.getIngestSnapshot();
        expect(snapshot).not.toBeNull();

        if (tc.expected.minOutOfOrder !== undefined) {
          expect(snapshot!.outOfOrderCount).toBeGreaterThanOrEqual(tc.expected.minOutOfOrder);
        }

        if (tc.expected.quarantineReasonIncludes) {
          expect(
            snapshot!.quarantineRecords.some((q) =>
              q.error_reason.includes(tc.expected.quarantineReasonIncludes!)
            )
          ).toBe(true);
        }

        expect(snapshot!.features).toHaveLength(tc.expected.featureCount);

        if (tc.expected.feature && snapshot!.features[0]) {
          const row = snapshot!.features[0] as unknown as Record<string, unknown>;
          for (const [key, expectedValue] of Object.entries(tc.expected.feature)) {
            if (typeof expectedValue === 'number') {
              expect(row[key]).toBeCloseTo(expectedValue, 3);
            } else {
              expect(row[key]).toEqual(expectedValue);
            }
          }
        }
      } finally {
        manager.stopAllRuns();
        await manager.flush();
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });
  }
});
