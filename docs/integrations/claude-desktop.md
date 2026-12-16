# Claude Desktop

Claude Desktop reads local MCP servers from `claude_desktop_config.json`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Open it from Claude Desktop → Settings → Developer → Edit Config.

## Configuration

Use a key file so the key itself is not stored in the client configuration:

```json
{
  "mcpServers": {
    "garmin": {
      "command": "npx",
      "args": ["-y", "@SCOPE/garmin-connect-mcp"],
      "env": {
        "GARMIN_API_KEY_FILE": "/Users/you/.config/garmin-connect-mcp/api-key",
        "GARMIN_TIMEZONE": "America/Chicago"
      }
    }
  }
}
```

On Windows use a path such as `C:\\Users\\you\\AppData\\Roaming\\garmin-connect-mcp\\api-key` (backslashes escaped in JSON). Environment variable expansion in this file is not documented, so use literal paths.

Restart Claude Desktop after editing. Example: [examples/claude-desktop.json](../../examples/claude-desktop.json).

## Notes

- Claude Desktop runs the model in the cloud: tool results, including health data, are sent to Anthropic under your account's terms. See [privacy](../privacy.md).
- If the server does not appear, check that Node.js 22.12+ is installed and on the `PATH` seen by Claude Desktop, and read the MCP logs from Settings → Developer.
- Claude Desktop also supports MCP prompts: try the `morning-briefing` prompt.
