#!/usr/bin/env node
/**
 * garmin-connect-mcp: MCP server (stdio) for the Garmin Connect Personal API.
 * stdout carries MCP messages only; diagnostics go to stderr.
 */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createApp } from './app.js';
import { runDoctor } from './cli/doctor.js';
import { ConfigError, echo } from './config/env.js';
import { VERSION } from './version.js';

const HELP = `garmin-connect-mcp ${VERSION}
Unofficial MCP server for the Garmin Connect Personal API (read-only, stdio).

Usage:
  garmin-connect-mcp            Start the MCP server on stdio (used by MCP clients)
  garmin-connect-mcp doctor     Check configuration (add --check-connection to verify the key)
  garmin-connect-mcp --version  Print the version
  garmin-connect-mcp --help     Print this help

Configuration is read from environment variables only (GARMIN_API_KEY or GARMIN_API_KEY_FILE,
GARMIN_TOOLSETS, ...). Do not pass the API key as a command-line argument.
Documentation: see README.md and docs/configuration.md.
`;

function writeErr(text: string): void {
  process.stderr.write(text.endsWith('\n') ? text : `${text}\n`);
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (command === '--help' || command === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === 'doctor') {
    return runDoctor(
      { env: process.env, out: (line) => process.stdout.write(`${line}\n`) },
      { checkConnection: rest.includes('--check-connection') },
    );
  }
  if (command !== undefined && command !== 'serve') {
    writeErr(`Unknown command ${echo(command)}. Run garmin-connect-mcp --help.`);
    return 2;
  }

  let app;
  try {
    app = createApp({ env: process.env });
  } catch (error) {
    if (error instanceof ConfigError) {
      writeErr(error.message);
      return 1;
    }
    throw error;
  }
  const handle = serveStdio(() => app.createServer());
  const shutdown = (signal: string) => {
    app.logger.info('shutting down', { signal });
    void handle.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  app.logger.info('garmin-connect-mcp started', { version: VERSION });
  return -1;
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code;
  },
  () => {
    writeErr('garmin-connect-mcp failed to start (internal error).');
    process.exitCode = 1;
  },
);
