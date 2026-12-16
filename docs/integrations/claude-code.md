# Claude Code

Claude Code starts stdio MCP servers itself and passes environment variables from its configuration.

## Add the server

Store your key in a private file first (see the [README](../../README.md#quick-start)), then:

```sh
claude mcp add garmin --transport stdio \
  -e GARMIN_API_KEY_FILE="$HOME/.config/garmin-connect-mcp/api-key" \
  -- npx -y @SCOPE/garmin-connect-mcp
```

Windows (PowerShell):

```powershell
claude mcp add garmin --transport stdio -e GARMIN_API_KEY_FILE="$env:APPDATA\garmin-connect-mcp\api-key" '--' npx -y '@SCOPE/garmin-connect-mcp'
```

Put the server name right after `add`. `-e` takes several `KEY=value` pairs, so a name directly after it would be read as one more pair. Everything after `--` is the command. In PowerShell, quote `'--'`: otherwise PowerShell removes it when `claude` is installed through npm. The time zone is read from your Garmin settings; set `-e GARMIN_TIMEZONE=<IANA zone>` only to override it. Use `--scope user` to make it available in all projects, or `--scope project` to write a shared `.mcp.json` (do not put a key in a shared file).

## Project configuration (`.mcp.json`)

`.mcp.json` supports `${VAR}` and `${VAR:-default}` expansion, so the key path can come from your environment instead of the file:

```json
{
  "mcpServers": {
    "garmin": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@SCOPE/garmin-connect-mcp"],
      "env": {
        "GARMIN_API_KEY_FILE": "${GARMIN_API_KEY_FILE}",
        "GARMIN_TOOLSETS": "composite,sleep,recovery"
      }
    }
  }
}
```

A ready-to-copy file is in [examples/claude-code.mcp.json](../../examples/claude-code.mcp.json).

## Output size

Claude Code warns when a tool result is large and truncates very large results (configurable with `MAX_MCP_OUTPUT_TOKENS`). This server caps responses with `GARMIN_MAX_RESPONSE_CHARS` (default 40,000 characters) and reports shortened lists in `truncated`.

## Check

Run `/mcp` in Claude Code to see the server status, then ask: _"Use the garmin server to give me my morning briefing."_
