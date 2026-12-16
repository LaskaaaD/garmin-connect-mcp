import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_API_KEY } from '../helpers/fake-garmin.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(here, 'server-entry.ts');
const ROOT = path.resolve(here, '../..');

interface Started {
  client: Client;
  transport: StdioClientTransport;
  stderr: () => string;
}
const open: Started[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.client.close().catch(() => undefined);
});

async function start(env: Record<string, string> = {}): Promise<Started> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', ENTRY],
    cwd: ROOT,
    env: {
      ...getDefaultEnvironment(),
      GARMIN_API_KEY: TEST_API_KEY,
      GARMIN_TIMEZONE: 'Europe/Warsaw',
      GARMIN_LOG_LEVEL: 'debug',
      ...env,
    },
    stderr: 'pipe',
  });
  let err = '';
  transport.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  const client = new Client({ name: 'integration-test', version: '0.0.0' });
  await client.connect(transport);
  const s = { client, transport, stderr: () => err };
  open.push(s);
  return s;
}

const text = (r: { content?: unknown }) => (r.content as { type: string; text: string }[])[0]?.text ?? '';

describe('MCP over stdio', () => {
  it('initializes and lists tools, resources and prompts', async () => {
    const { client } = await start();
    expect(client.getServerVersion()?.name).toBe('garmin-connect-mcp');
    expect(client.getInstructions()).toMatch(/Garmin/);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain('get_morning_briefing');
    expect(names).toContain('get_capabilities');
    expect(names).not.toContain('get_menstrual_cycle');
    expect(names).not.toContain('export_activity_file');
    const sleep = tools.find((t) => t.name === 'get_sleep')!;
    expect(sleep.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: true,
    });
    // The shared envelope is described in the instructions, not repeated per tool.
    expect(sleep.outputSchema).toBeUndefined();
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain('garmin://docs/overview');
    const caps = await client.readResource({ uri: 'garmin://docs/capabilities' });
    expect(JSON.stringify(caps)).not.toContain(TEST_API_KEY);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain('morning-briefing');
    const prompt = await client.getPrompt({ name: 'morning-briefing', arguments: {} });
    expect(JSON.stringify(prompt.messages)).toMatch(/get_morning_briefing/);
  });

  it('calls tools with structured content and validation errors', async () => {
    const { client, stderr } = await start();
    const ok = await client.callTool({ name: 'get_sleep', arguments: { date: '2026-03-14' } });
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent).toMatchObject({ tool: 'get_sleep', status: 'ok' });
    const briefing = await client.callTool({ name: 'get_morning_briefing', arguments: {} });
    // server-entry.ts replaces the daily summary with { totalSteps }, so the wake section has
    // no values: it must be no_data (not ok with nulls), which makes the report partial.
    expect(briefing.structuredContent).toMatchObject({
      status: 'partial',
      reportType: 'morning_briefing',
      sections: { sleep: { status: 'ok' }, wake: { status: 'no_data' } },
    });
    const bad = await client.callTool({ name: 'get_sleep', arguments: { date: '2026-02-30' } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/calendar date/);
    const extra = await client.callTool({
      name: 'get_sleep',
      arguments: { date: '2026-03-14', url: 'http://evil.invalid' },
    });
    expect(extra.isError).toBe(true);
    const logs = stderr();
    expect(logs).not.toContain(TEST_API_KEY);
    expect(logs).not.toMatch(/eyJ[A-Za-z0-9_-]{4,}\./);
  });

  it('handles parallel calls', async () => {
    const { client } = await start();
    const results = await Promise.all(
      ['get_sleep', 'get_hrv', 'get_daily_summary', 'get_stress', 'get_recovery_overview'].map((name) =>
        client.callTool({ name, arguments: {} }),
      ),
    );
    for (const r of results) expect(r.isError, text(r)).toBeFalsy();
  });

  it('cancels a slow call and stays usable', async () => {
    const { client } = await start();
    const controller = new AbortController();
    const slow = client.callTool(
      { name: 'get_daily_summary', arguments: { date: '2026-01-01' } },
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort(), 200);
    await expect(slow).rejects.toThrow();
    const after = await client.callTool({ name: 'get_capabilities', arguments: {} });
    expect(after.isError).toBeFalsy();
  });

  it('starts without a key and explains how to configure one', async () => {
    const { client } = await start({ GARMIN_API_KEY: '' });
    const r = await client.callTool({ name: 'get_sleep', arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/GARMIN_KEY_MISSING/);
    const caps = await client.callTool({ name: 'get_capabilities', arguments: {} });
    expect(caps.isError).toBeFalsy();
  });

  it('applies tool policy from the environment', async () => {
    const { client } = await start({ GARMIN_TOOLSETS: 'composite', GARMIN_ENABLE_SENSITIVE_HEALTH: 'true' });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain('get_menstrual_cycle');
    expect(names).not.toContain('get_sleep');
    // A disabled tool is not registered at all, so calling it is a protocol error.
    await expect(client.callTool({ name: 'get_sleep', arguments: {} })).rejects.toThrow(/not found/);
  });
});

describe('process behaviour', () => {
  it('writes only JSON-RPC frames to stdout and exits when stdin closes', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', ENTRY], {
      cwd: ROOT,
      env: { ...getDefaultEnvironment(), GARMIN_API_KEY: TEST_API_KEY, GARMIN_LOG_LEVEL: 'debug' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    const send = (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_sleep', arguments: { date: '2026-03-14' } },
    });
    const deadline = Date.now() + 20_000;
    while (!out.includes('"id":2') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    child.stdin.end();
    const code = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve(null);
      }, 10_000);
      child.once('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    const lines = out.split('\n').filter((l) => l.trim() !== '');
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) expect((JSON.parse(line) as { jsonrpc: string }).jsonrpc).toBe('2.0');
    expect(err).not.toContain(TEST_API_KEY);
    expect(code).not.toBeNull();
  });
});
