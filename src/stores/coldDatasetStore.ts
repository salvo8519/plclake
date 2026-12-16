import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger, resolveSiteId } from '../logger.ts';
import type { ColdDatasetDescriptor, ColdDatasetsResponse, MlFeatureRow } from '../types/pipeline.ts';
import { atomicWriteJson, sanitizeCsvCell } from '../utils/persistence.ts';

const MAX_LOCAL_SNAPSHOTS = 200;
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const INTERNAL_CATALOG_FILE = 'catalog.json';
const SAFE_DATASET_ID_RE = /^[a-zA-Z0-9._-]+$/;
const SUPPORTED_EXT_FORMAT: Record<string, ColdDatasetDescriptor['format']> = {
  '.parquet': 'parquet',
  '.ndjson': 'ndjson',
  '.jsonl': 'ndjson',
  '.csv': 'csv',
  '.json': 'json',
};

/** Raised when a cold dataset exceeds the in-memory proxy transfer limit. */
export class DatasetTooLargeError extends Error {
  readonly maxBytes: number;
  readonly actualBytes: number;

  constructor(actualBytes: number, maxBytes = MAX_DOWNLOAD_BYTES) {
    super(`Dataset size (${actualBytes} bytes) exceeds maximum transfer limit (${maxBytes} bytes).`);
    this.name = 'DatasetTooLargeError';
    this.actualBytes = actualBytes;
    this.maxBytes = maxBytes;
  }
}

export interface S3ColdConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  prefix: string;
}

export interface ColdDatasetStoreOptions {
  rootDir: string;
  archiveDir?: string;
  s3Config?: S3ColdConfig | null;
  fetchImpl?: typeof fetch;
}

export interface ColdDatasetDownloadPayload {
  descriptor: ColdDatasetDescriptor;
  filename: string;
  contentType: string;
  data: Buffer;
}

interface LocalCatalogEntry {
  id: string;
  name: string;
  fileName: string;
  format: ColdDatasetDescriptor['format'];
  siteId: string;
  sizeBytes: number;
  rowCount: number | null;
  fromDate: string | null;
  toDate: string | null;
  createdAt: string;
  datasetVersion: string | null;
  /** Rows from simulation runs. Absent in catalogs written before 1.3.0: unknown. */
  simulatedRowCount?: number;
}

/** Catalog entry as returned by the API; size taken from the file on disk. */
function localEntryToDescriptor(entry: LocalCatalogEntry, sizeBytes: number): ColdDatasetDescriptor {
  return {
    id: entry.id,
    name: entry.name,
    source: 'local-archive',
    format: entry.format,
    siteId: entry.siteId,
    sizeBytes,
    rowCount: entry.rowCount,
    simulatedRowCount: entry.simulatedRowCount ?? null,
    fromDate: entry.fromDate,
    toDate: entry.toDate,
    createdAt: entry.createdAt,
    datasetVersion: entry.datasetVersion,
    downloadPath: `/api/v1/datasets/${encodeURIComponent(entry.id)}/download`,
  };
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Resolves Garage / S3-compatible cold storage settings strictly from server environment variables.
 * Never accepts user-supplied URLs.
 */
export function resolveS3ColdConfigFromEnv(env: NodeJS.ProcessEnv = process.env): S3ColdConfig | null {
  const endpointRaw = (env.S3_COLD_ENDPOINT ?? '').trim();
  const bucket = (env.S3_COLD_BUCKET ?? '').trim();
  const accessKeyId = (env.S3_COLD_ACCESS_KEY ?? '').trim();
  const secretAccessKey = (env.S3_COLD_SECRET_KEY ?? '').trim();
  if (!endpointRaw || !bucket || !accessKeyId || !secretAccessKey) return null;

  let parsed: URL;
  try {
    parsed = new URL(endpointRaw);
  } catch {
    logger.warn('database', 'Ignoring invalid S3_COLD_ENDPOINT URL', { endpoint: endpointRaw });
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    logger.warn('database', 'Ignoring S3_COLD_ENDPOINT with unsupported protocol', { protocol: parsed.protocol });
    return null;
  }

  return {
    endpoint: parsed.origin,
    bucket,
    region: (env.S3_COLD_REGION ?? '').trim() || 'garage',
    accessKeyId,
    secretAccessKey,
    prefix: (env.S3_COLD_PREFIX ?? '').trim().replace(/^\/+/, ''),
  };
}

/**
 * Signs an S3 HTTP request with AWS Signature Version 4 (path-style compatible with Garage S3).
 */
export function signS3Request(params: {
  method: 'GET' | 'PUT' | 'HEAD';
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  payloadHash?: string;
  now?: Date;
}): Record<string, string> {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = params.payloadHash ?? sha256Hex('');

  const canonicalUri = params.url.pathname
    .split('/')
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join('/');

  const sortedQuery = Array.from(params.url.searchParams.entries())
    .sort(([aKey, aVal], [bKey, bVal]) => (aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey)))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const host = params.url.host;
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    params.method,
    canonicalUri || '/',
    sortedQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    Host: host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** Parses flat `<Contents>` entries from an S3 ListObjectsV2 XML response without external XML parsers. */
/** Continuation token of a truncated ListObjectsV2 page, or null on the last page. */
export function parseS3NextContinuationToken(xml: string): string | null {
  if (!/<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml)) return null;
  const token = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
  return token ? decodeXmlEntities(token[1].trim()) || null : null;
}

/** ListObjectsV2 pages read per listing: 1000 keys each, 20000 datasets at most. */
const S3_LIST_MAX_PAGES = 20;

export function parseS3ListObjectsXml(xml: string): Array<{ key: string; size: number; lastModified: string }> {
  const results: Array<{ key: string; size: number; lastModified: string }> = [];
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
  let match: RegExpExecArray | null = contentsRegex.exec(xml);
  while (match) {
    const block = match[1];
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
    const modMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block);
    if (keyMatch) {
      results.push({
        key: decodeXmlEntities(keyMatch[1].trim()),
        size: sizeMatch ? Number(sizeMatch[1]) : 0,
        lastModified: modMatch ? modMatch[1].trim() : new Date().toISOString(),
      });
    }
    match = contentsRegex.exec(xml);
  }
  return results;
}

function inferFormatFromName(name: string): ColdDatasetDescriptor['format'] | null {
  const lower = name.toLowerCase();
  for (const [ext, format] of Object.entries(SUPPORTED_EXT_FORMAT)) {
    if (lower.endsWith(ext)) return format;
  }
  return null;
}

function contentTypeForFormat(format: ColdDatasetDescriptor['format']): string {
  if (format === 'parquet') return 'application/vnd.apache.parquet';
  if (format === 'csv') return 'text/csv; charset=utf-8';
  if (format === 'ndjson') return 'application/x-ndjson; charset=utf-8';
  return 'application/json; charset=utf-8';
}

function extractDateFromKey(key: string): string | null {
  const match = /dt=(\d{4}-\d{2}-\d{2})/.exec(key) ?? /(\d{4}-\d{2}-\d{2})/.exec(key);
  return match ? match[1] : null;
}

function extractSiteFromKey(key: string): string {
  const match = /site_id=([^/]+)/.exec(key) ?? /site=([^/]+)/.exec(key);
  return match ? match[1] : resolveSiteId();
}

export function encodeS3DatasetId(key: string): string {
  return `s3_${Buffer.from(key, 'utf8').toString('base64url')}`;
}

export function decodeS3DatasetId(id: string): string | null {
  if (!id.startsWith('s3_')) return null;
  try {
    const decoded = Buffer.from(id.slice(3), 'base64url').toString('utf8');
    if (
      !decoded ||
      decoded.startsWith('/') ||
      decoded.includes('..') ||
      Array.from(decoded).some((ch) => {
        const code = ch.charCodeAt(0);
        return code <= 0x1f || code === 0x7f;
      })
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function serializeFeaturesAsCsv(rows: MlFeatureRow[]): string {
  const cols: Array<keyof MlFeatureRow> = [
    'site_id',
    'dt',
    'window_start',
    'window_minutes',
    'domain',
    'line_id',
    'machine_id',
    'machine_type',
    'sample_count',
    'valid_sample_ratio',
    'primary_metric_name',
    'primary_metric_unit',
    'primary_metric_mean',
    'primary_metric_p95',
    'primary_metric_max',
    'secondary_metric_name',
    'secondary_metric_unit',
    'secondary_metric_mean',
    'temp_mean',
    'temp_max',
    'vibration_mean',
    'vibration_p95',
    'vibration_max',
    'cycle_ms_mean',
    'cycle_ms_std',
    'error_count',
    'fault_count',
    'degraded_count',
    'state_transitions_count',
    'time_in_fault_sec',
    'missing_heartbeat_count',
    'availability_pct',
    'is_anomalous_window',
    'will_fail_next_window',
    'dataset_version',
  ];
  // Written on every row, also when false: a CSV snapshot must say which rows are simulated.
  const lines = [
    [...cols, 'is_simulated'].map((c) => sanitizeCsvCell(String(c))).join(','),
    ...rows.map((row) =>
      [...cols.map((c) => sanitizeCsvCell(row[c] ?? '')), String(row.is_simulated === true)].join(',')
    ),
  ];
  return lines.join('\n');
}

export function serializeFeaturesAsNdjson(rows: MlFeatureRow[]): string {
  return rows.map((row) => JSON.stringify(row)).join('\n');
}

/**
 * Hybrid Cold Dataset Store:
 * - Lists and streams Parquet/NDJSON/CSV objects from Garage S3 when S3_COLD_* env vars are set.
 * - Always maintains a confined local cold-archive directory (COLD_ARCHIVE_DIR, default
 *   `.state/cold-archive`) so operators can snapshot and download datasets even without Garage S3.
 */
export class ColdDatasetStore {
  private readonly archiveDir: string;
  private readonly catalogFile: string;
  private readonly s3Config: S3ColdConfig | null;
  private readonly fetchImpl: typeof fetch;
  private localEntries: LocalCatalogEntry[] = [];
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: ColdDatasetStoreOptions) {
    const configuredDir = options.archiveDir ?? (process.env.COLD_ARCHIVE_DIR ?? '').trim();
    this.archiveDir = configuredDir
      ? path.resolve(configuredDir)
      : path.resolve(options.rootDir, '.state', 'cold-archive');
    this.catalogFile = path.join(this.archiveDir, 'catalog.json');
    this.s3Config = options.s3Config !== undefined ? options.s3Config : resolveS3ColdConfigFromEnv();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async init(): Promise<void> {
    try {
      const raw = await fs.readFile(this.catalogFile, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        this.localEntries = parsed.filter(
          (item): item is LocalCatalogEntry =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as LocalCatalogEntry).id === 'string' &&
            typeof (item as LocalCatalogEntry).fileName === 'string'
        );
      }
    } catch {
      this.localEntries = [];
    }
  }

  isS3Configured(): boolean {
    return this.s3Config !== null;
  }

  getArchiveDir(): string {
    return this.archiveDir;
  }

  /** Resolves a local file name strictly confined inside `this.archiveDir`. */
  private resolveConfinedFilePath(fileName: string): string | null {
    if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
      return null;
    }
    const base = path.resolve(this.archiveDir);
    const resolved = path.resolve(base, fileName);
    if (!resolved.startsWith(`${base}${path.sep}`)) return null;
    return resolved;
  }

  private async listLocalArchive(): Promise<ColdDatasetDescriptor[]> {
    const byId = new Map<string, ColdDatasetDescriptor>();

    // 1. Cataloged snapshots created via POST /api/v1/datasets/snapshot
    for (const entry of this.localEntries) {
      const filePath = this.resolveConfinedFilePath(entry.fileName);
      if (!filePath) continue;
      try {
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) continue;
        byId.set(entry.id, localEntryToDescriptor(entry, stat.size));
      } catch {
        // File removed from disk; skip stale entry
      }
    }

    // 2. Also discover any externally dropped .parquet / .csv / .ndjson files in the archive dir
    try {
      const dirEntries = await fs.readdir(this.archiveDir, { withFileTypes: true });
      for (const dirent of dirEntries) {
        if (!dirent.isFile() || dirent.name === 'catalog.json') continue;
        const format = inferFormatFromName(dirent.name);
        if (!format) continue;
        const alreadyKnown = this.localEntries.some((e) => e.fileName === dirent.name);
        if (alreadyKnown) continue;
        if (!SAFE_DATASET_ID_RE.test(dirent.name)) continue;
        const filePath = this.resolveConfinedFilePath(dirent.name);
        if (!filePath) continue;
        const stat = await fs.stat(filePath);
        const dt = extractDateFromKey(dirent.name);
        byId.set(dirent.name, {
          id: dirent.name,
          name: dirent.name,
          source: 'local-archive',
          format,
          siteId: extractSiteFromKey(dirent.name),
          sizeBytes: stat.size,
          rowCount: null,
          simulatedRowCount: null,
          fromDate: dt,
          toDate: dt,
          createdAt: stat.mtime.toISOString(),
          datasetVersion: null,
          downloadPath: `/api/v1/datasets/${encodeURIComponent(dirent.name)}/download`,
        });
      }
    } catch {
      // Directory not created yet; empty local archive
    }

    return Array.from(byId.values());
  }

  private async listS3Datasets(): Promise<{
    status: 'connected' | 'unreachable' | 'not-configured';
    datasets: ColdDatasetDescriptor[];
  }> {
    if (!this.s3Config) {
      return { status: 'not-configured', datasets: [] };
    }
    const cfg = this.s3Config;

    try {
      // ListObjectsV2 returns keys in ascending order, one page at a time: reading only the
      // first page would show the oldest partitions and hide the newest ones.
      const objects: Array<{ key: string; size: number; lastModified: string }> = [];
      let continuationToken: string | null = null;
      for (let page = 0; page < S3_LIST_MAX_PAGES; page += 1) {
        const url = new URL(`/${encodeURIComponent(cfg.bucket)}`, cfg.endpoint);
        url.searchParams.set('list-type', '2');
        url.searchParams.set('max-keys', '1000');
        if (cfg.prefix) url.searchParams.set('prefix', cfg.prefix);
        if (continuationToken) url.searchParams.set('continuation-token', continuationToken);
        const headers = signS3Request({
          method: 'GET',
          url,
          region: cfg.region,
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        });
        const response = await this.fetchImpl(url.toString(), {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) {
          logger.warn('database', 'Garage S3 ListObjectsV2 failed', {
            status: response.status,
            bucket: cfg.bucket,
          });
          return { status: 'unreachable', datasets: [] };
        }
        const xml = await response.text();
        objects.push(...parseS3ListObjectsXml(xml));
        continuationToken = parseS3NextContinuationToken(xml);
        if (!continuationToken) break;
      }
      if (continuationToken) {
        logger.warn('database', 'Garage S3 listing stopped at the page limit: older keys after the limit are not listed', {
          bucket: cfg.bucket,
          listed: objects.length,
        });
      }
      const datasets: ColdDatasetDescriptor[] = [];
      for (const obj of objects) {
        const format = inferFormatFromName(obj.key);
        if (!format) continue;
        const id = encodeS3DatasetId(obj.key);
        const dt = extractDateFromKey(obj.key);
        datasets.push({
          id,
          name: path.posix.basename(obj.key),
          source: 'garage-s3',
          format,
          siteId: extractSiteFromKey(obj.key),
          sizeBytes: obj.size,
          rowCount: null,
          simulatedRowCount: null,
          fromDate: dt,
          toDate: dt,
          createdAt: obj.lastModified,
          datasetVersion: null,
          objectKey: obj.key,
          downloadPath: `/api/v1/datasets/${encodeURIComponent(id)}/download`,
        });
      }
      return { status: 'connected', datasets };
    } catch (err) {
      logger.warn('database', 'Garage S3 unreachable during dataset listing', {
        bucket: cfg.bucket,
        error: err instanceof Error ? err.message : String(err),
      });
      return { status: 'unreachable', datasets: [] };
    }
  }

  async listDatasets(filter?: {
    siteId?: string;
    source?: 'all' | 'garage-s3' | 'local-archive';
    format?: ColdDatasetDescriptor['format'];
  }): Promise<ColdDatasetsResponse> {
    const sourceFilter = filter?.source ?? 'all';
    const [s3Res, localDatasets] = await Promise.all([
      sourceFilter === 'local-archive'
        ? Promise.resolve({
            status: (this.s3Config ? 'connected' : 'not-configured') as 'connected' | 'unreachable' | 'not-configured',
            datasets: [] as ColdDatasetDescriptor[],
          })
        : this.listS3Datasets(),
      sourceFilter === 'garage-s3' ? Promise.resolve([] as ColdDatasetDescriptor[]) : this.listLocalArchive(),
    ]);

    let combined = [...s3Res.datasets, ...localDatasets];
    if (filter?.siteId) {
      combined = combined.filter((d) => d.siteId === filter.siteId);
    }
    if (filter?.format) {
      combined = combined.filter((d) => d.format === filter.format);
    }
    combined.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name));

    return {
      generatedAt: new Date().toISOString(),
      storage: {
        s3Configured: this.s3Config !== null,
        s3Status: s3Res.status,
        s3Bucket: this.s3Config?.bucket ?? null,
        localArchiveEnabled: true,
      },
      count: combined.length,
      datasets: combined,
    };
  }

  async createLocalSnapshot(
    rows: MlFeatureRow[],
    options: {
      format: 'ndjson' | 'csv';
      siteId?: string;
      datasetVersion?: string;
      label?: string;
    }
  ): Promise<ColdDatasetDescriptor> {
    const siteId = (options.siteId || resolveSiteId()).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48) || 'plant-01';
    const createdAt = new Date().toISOString();
    const stamp = createdAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '_');
    const suffix = crypto.randomBytes(3).toString('hex');
    const safeLabel = options.label
      ? `_${options.label.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32)}`
      : '';
    const id = `snap_${siteId}${safeLabel}_${stamp}_${suffix}`;
    const ext = options.format === 'csv' ? 'csv' : 'ndjson';
    const fileName = `${id}.${ext}`;
    const filePath = this.resolveConfinedFilePath(fileName);
    if (!filePath) {
      throw new Error('Refusing to write dataset outside configured cold archive directory.');
    }

    const content = options.format === 'csv' ? serializeFeaturesAsCsv(rows) : serializeFeaturesAsNdjson(rows);
    const buf = Buffer.from(content, 'utf8');

    await fs.mkdir(this.archiveDir, { recursive: true });
    await fs.writeFile(filePath, buf);

    const dates = rows.map((r) => r.dt).filter(Boolean).sort();
    const entry: LocalCatalogEntry = {
      id,
      name: fileName,
      fileName,
      format: options.format,
      siteId,
      sizeBytes: buf.byteLength,
      rowCount: rows.length,
      simulatedRowCount: rows.filter((r) => r.is_simulated === true).length,
      fromDate: dates[0] ?? null,
      toDate: dates[dates.length - 1] ?? null,
      createdAt,
      datasetVersion: options.datasetVersion ?? rows[0]?.dataset_version ?? null,
    };

    await this.enqueueCatalogWrite(async () => {
      this.localEntries.unshift(entry);
      // Prune oldest snapshots beyond MAX_LOCAL_SNAPSHOTS
      while (this.localEntries.length > MAX_LOCAL_SNAPSHOTS) {
        const removed = this.localEntries.pop();
        if (removed) {
          const oldPath = this.resolveConfinedFilePath(removed.fileName);
          if (oldPath) {
            await fs.unlink(oldPath).catch(() => {});
          }
        }
      }
      await atomicWriteJson(this.catalogFile, this.localEntries, false);
    });

    return localEntryToDescriptor(entry, entry.sizeBytes);
  }

  private enqueueCatalogWrite(task: () => Promise<void>): Promise<void> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.catch(() => {});
    return run;
  }

  async getDatasetForDownload(datasetId: string): Promise<ColdDatasetDownloadPayload | null> {
    if (!datasetId || !SAFE_DATASET_ID_RE.test(datasetId)) {
      return null;
    }

    // 1. Garage S3 object download (confined to configured bucket + S3_COLD_PREFIX)
    if (datasetId.startsWith('s3_')) {
      if (!this.s3Config) return null;
      const key = decodeS3DatasetId(datasetId);
      if (!key) return null;
      const cfg = this.s3Config;
      if (cfg.prefix && !key.startsWith(cfg.prefix)) {
        return null;
      }
      const format = inferFormatFromName(key);
      if (!format) return null;

      const encodedKey = key
        .split('/')
        .map((segment) => encodeRfc3986(segment))
        .join('/');
      const url = new URL(`/${encodeURIComponent(cfg.bucket)}/${encodedKey}`, cfg.endpoint);
      const headers = signS3Request({
        method: 'GET',
        url,
        region: cfg.region,
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      });

      const response = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error(`Garage S3 GetObject failed with status ${response.status}`);
      }
      const declaredSize = Number(response.headers.get('content-length') ?? '');
      if (Number.isFinite(declaredSize) && declaredSize > MAX_DOWNLOAD_BYTES) {
        throw new DatasetTooLargeError(declaredSize, MAX_DOWNLOAD_BYTES);
      }
      const data = Buffer.from(await response.arrayBuffer());
      if (data.byteLength > MAX_DOWNLOAD_BYTES) {
        throw new DatasetTooLargeError(data.byteLength, MAX_DOWNLOAD_BYTES);
      }
      const filename = path.posix.basename(key).replace(/[^a-zA-Z0-9._-]/g, '_');
      const dt = extractDateFromKey(key);
      return {
        descriptor: {
          id: datasetId,
          name: filename,
          source: 'garage-s3',
          format,
          siteId: extractSiteFromKey(key),
          sizeBytes: data.byteLength,
          rowCount: null,
          simulatedRowCount: null,
          fromDate: dt,
          toDate: dt,
          createdAt: new Date().toISOString(),
          datasetVersion: null,
          objectKey: key,
          downloadPath: `/api/v1/datasets/${encodeURIComponent(datasetId)}/download`,
        },
        filename,
        contentType: contentTypeForFormat(format),
        data,
      };
    }

    // 2. Local cold archive download (confined strictly to archiveDir, excluding internal manifest)
    if (datasetId.toLowerCase() === INTERNAL_CATALOG_FILE) {
      return null;
    }
    const entry = this.localEntries.find((e) => e.id === datasetId);
    const targetFileName = entry ? entry.fileName : datasetId;
    if (targetFileName.toLowerCase() === INTERNAL_CATALOG_FILE) {
      return null;
    }
    const format = entry ? entry.format : inferFormatFromName(targetFileName);
    if (!format) return null;

    const filePath = this.resolveConfinedFilePath(targetFileName);
    if (!filePath) return null;
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return null;
    }
    if (!stat.isFile()) return null;
    if (stat.size > MAX_DOWNLOAD_BYTES) {
      throw new DatasetTooLargeError(stat.size, MAX_DOWNLOAD_BYTES);
    }
    try {
      const data = await fs.readFile(filePath);
      const dt = entry?.fromDate ?? extractDateFromKey(targetFileName);
      return {
        descriptor: {
          id: entry?.id ?? targetFileName,
          name: targetFileName,
          source: 'local-archive',
          format,
          siteId: entry?.siteId ?? extractSiteFromKey(targetFileName),
          sizeBytes: data.byteLength,
          rowCount: entry?.rowCount ?? null,
          simulatedRowCount: entry?.simulatedRowCount ?? null,
          fromDate: dt,
          toDate: entry?.toDate ?? dt,
          createdAt: entry?.createdAt ?? stat.mtime.toISOString(),
          datasetVersion: entry?.datasetVersion ?? null,
          downloadPath: `/api/v1/datasets/${encodeURIComponent(entry?.id ?? targetFileName)}/download`,
        },
        filename: targetFileName,
        contentType: contentTypeForFormat(format),
        data,
      };
    } catch {
      return null;
    }
  }
}
