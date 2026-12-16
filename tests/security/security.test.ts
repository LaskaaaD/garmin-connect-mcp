import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GarminError } from '../../src/garmin/errors.js';
import { detectFormat, resolveExportDir, writeActivityFile } from '../../src/security/export-fs.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import { mountAll, ROUTES } from '../helpers/garmin-routes.js';
import { testApp } from '../helpers/test-app.js';

const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
const FIT = new Uint8Array([14, 0x10, 0, 0, 0, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54, 0, 0]);
const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'gcm-export-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof GarminError ? e.code : String(e);
  }
};
const errorOf = (r: { content: { text: string }[] }) =>
  (JSON.parse(r.content[0]?.text ?? '{}') as { error: { code: string; message: string } }).error;

/** Creating symlinks needs privileges on some Windows setups. */
function trySymlink(target: string, link: string, type: 'dir' | 'file'): boolean {
  try {
    symlinkSync(target, link, type === 'dir' ? 'junction' : 'file');
    return true;
  } catch {
    return false;
  }
}

describe('activity file export', () => {
  it('detects ZIP and FIT content only', () => {
    expect(detectFormat(ZIP)).toBe('zip');
    expect(detectFormat(FIT)).toBe('fit');
    expect(detectFormat(new TextEncoder().encode('<html>'))).toBeNull();
    expect(detectFormat(new Uint8Array())).toBeNull();
  });

  it('writes a server-named file with owner-only permissions and a checksum', async () => {
    const dir = tempDir();
    const saved = await writeActivityFile(dir, '123', ZIP, 1024);
    expect(saved.fileName).toBe('activity-123.zip');
    expect(path.dirname(saved.path)).toBe(await resolveExportDir(dir));
    expect(readFileSync(saved.path)).toEqual(Buffer.from(ZIP));
    expect(saved.sha256).toMatch(/^[0-9a-f]{64}$/);
    if (process.platform !== 'win32') expect(statSync(saved.path).mode & 0o777).toBe(0o600);
  });

  it('never overwrites an existing file', async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'activity-7.zip'), 'keep me');
    expect(await codeOf(writeActivityFile(dir, '7', ZIP, 1024))).toBe('EXPORT_FAILED');
    expect(readFileSync(path.join(dir, 'activity-7.zip'), 'utf8')).toBe('keep me');
  });

  it.each(['../evil', '1/../../x', '..', '1\\..\\x', 'C:\\x', '/etc/passwd', '12a', ''])(
    'rejects unsafe id %j',
    async (id) => {
      expect(await codeOf(writeActivityFile(tempDir(), id, ZIP, 1024))).toBe('EXPORT_FAILED');
    },
  );

  it('enforces size and format limits', async () => {
    const dir = tempDir();
    expect(await codeOf(writeActivityFile(dir, '1', ZIP, 3))).toBe('EXPORT_FAILED');
    expect(await codeOf(writeActivityFile(dir, '1', new Uint8Array(), 10))).toBe('EXPORT_FAILED');
    expect(await codeOf(writeActivityFile(dir, '1', new TextEncoder().encode('MZ executable'), 100))).toBe(
      'UPSTREAM_INVALID_RESPONSE',
    );
  });

  it('rejects relative, missing and non-directory export paths', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'file.txt');
    writeFileSync(file, 'x');
    expect(await codeOf(resolveExportDir('relative/dir'))).toBe('EXPORT_FAILED');
    expect(await codeOf(resolveExportDir(path.join(dir, 'missing')))).toBe('EXPORT_FAILED');
    expect(await codeOf(resolveExportDir(file))).toBe('EXPORT_FAILED');
  });

  it('rejects a symlinked export directory', async () => {
    const real = tempDir();
    const link = path.join(tempDir(), 'link');
    if (!trySymlink(real, link, 'dir')) return;
    expect(await codeOf(resolveExportDir(link))).toBe('EXPORT_FAILED');
  });

  it('does not follow a symlink planted at the target file name', async () => {
    const dir = tempDir();
    const outside = path.join(tempDir(), 'victim.txt');
    writeFileSync(outside, 'original');
    if (!trySymlink(outside, path.join(dir, 'activity-9.zip'), 'file')) return;
    expect(await codeOf(writeActivityFile(dir, '9', ZIP, 1024))).toBe('EXPORT_FAILED');
    expect(readFileSync(outside, 'utf8')).toBe('original');
  });

  it('works end to end through the tool and is not registered without an export dir', async () => {
    const dir = tempDir();
    const t = testApp({ env: { GARMIN_EXPORT_DIR: dir } });
    t.garmin.on(
      ROUTES.activityFile,
      () => new Response(ZIP, { status: 200, headers: { 'content-type': 'application/x-zip-compressed' } }),
    );
    const env = await t.data('export_activity_file', { activityId: '55' });
    expect(env['data']).toMatchObject({ fileName: 'activity-55.zip', bytes: ZIP.length, format: 'zip' });
    const again = await t.call('export_activity_file', { activityId: '55' });
    expect(errorOf(again).code).toBe('EXPORT_FAILED');
    expect((await t.call('export_activity_file', { activityId: '../55' })).isError).toBe(true);

    const off = testApp();
    off.app.createServer();
    expect(off.app.lastRegistration()?.disabled.map((d) => d.name)).toContain('export_activity_file');
  });
});

describe('policy enforcement', () => {
  it('registers only enabled tools', () => {
    const t = testApp({ env: { GARMIN_TOOLSETS: 'composite', GARMIN_TOOLS_DENY: 'compare_periods' } });
    t.app.createServer();
    const report = t.app.lastRegistration()!;
    expect(report.enabled).toContain('get_morning_briefing');
    expect(report.enabled).toContain('get_capabilities');
    expect(report.enabled).not.toContain('compare_periods');
    expect(report.enabled).not.toContain('get_sleep');
    expect(report.enabled.length + report.disabled.length).toBe(ALL_TOOLS.length);
  });

  it('keeps reproductive health off by default', () => {
    const t = testApp({ env: { GARMIN_TOOLSETS: 'all' } });
    t.app.createServer();
    expect(t.app.lastRegistration()?.enabled).not.toContain('get_menstrual_cycle');
  });

  it('hides location search parameters unless location is allowed', () => {
    const search = ALL_TOOLS.find((x) => x.name === 'search_activities')!;
    const closed = testApp();
    expect(search.input(closed.app.config).safeParse({ upperLatitude: 1 }).success).toBe(false);
    const open = testApp({ env: { GARMIN_ALLOW_LOCATION: 'true' } });
    expect(
      search
        .input(open.app.config)
        .safeParse({ upperLatitude: 1, lowerLatitude: 0, leftLongitude: 0, rightLongitude: 1 }).success,
    ).toBe(true);
  });

  it('marks data tools read-only and the export tool as writing files', () => {
    for (const tool of ALL_TOOLS)
      expect(tool.writesFiles === true).toBe(tool.name === 'export_activity_file');
  });
});

describe('untrusted input and output', () => {
  it.each(['1/../../x', 'http://evil.invalid', '١٢٣', '12345678901234567890123', '0', '-5', '1e5', ' 1'])(
    'rejects activity id %j before any request',
    async (id) => {
      const t = testApp();
      mountAll(t.garmin);
      const result = await t.call('get_activity', { activityId: id });
      expect(result.isError).toBe(true);
      expect(t.garmin.requests).toHaveLength(0);
    },
  );

  it('strips control characters and bidi overrides from user text', async () => {
    const t = testApp();
    mountAll(t.garmin);
    t.garmin.on('/activitylist-service/activities/search/activities', [
      { activityId: 1, activityName: 'Run\u202E\u0007 evil\u200B', startTimeLocal: '2026-03-14 10:00:00' },
    ]);
    const env = await t.data('search_activities', { limit: 1 });
    expect(env['data'].activities[0].name).toBe('Run evil');
    expect(env['untrustedTextFields']).toEqual(['data.activities[].name']);
  });

  it('does not return upstream error bodies', async () => {
    const t = testApp();
    t.garmin.on(
      ROUTES.sleepDaily,
      () => new Response('{"message":"internal secret stack trace"}', { status: 400 }),
    );
    const result = await t.call('get_sleep', { date: '2026-03-14' });
    expect(result.content[0]?.text).not.toContain('secret stack trace');
  });

  it('only talks to the allowlisted host over HTTPS', async () => {
    const t = testApp({ env: { GARMIN_PERSONAL_API_BASE_URL: 'https://evil.invalid' } });
    mountAll(t.garmin);
    await t.call('get_sleep', { date: '2026-03-14' });
    expect(new Set(t.garmin.requests.map((r) => r.host))).toEqual(
      new Set(['personal.connectapi.garmin.com']),
    );
    const cn = testApp({ env: { GARMIN_REGION: 'cn' } });
    mountAll(cn.garmin);
    await cn.call('get_sleep', { date: '2026-03-14' });
    expect(new Set(cn.garmin.requests.map((r) => r.host))).toEqual(
      new Set(['personal.connectapi.garmin.cn']),
    );
  });

  it('only sends POST to the token endpoint', async () => {
    const t = testApp({ env: { GARMIN_TOOLSETS: 'all' } });
    mountAll(t.garmin);
    for (const tool of ['get_sleep', 'get_morning_briefing', 'search_activities', 'get_user_settings'])
      await t.call(tool, {});
    for (const req of t.garmin.requests) {
      expect(req.method === 'POST').toBe(req.path.includes('personalapitoken-service'));
    }
  });
});
