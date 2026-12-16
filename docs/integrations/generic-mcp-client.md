# Any MCP client (stdio)

The server is a standard MCP stdio server. Any client that can launch a local process and speak MCP over stdin/stdout can use it.

- **Command:** `npx -y @SCOPE/garmin-connect-mcp` (or `node /path/to/garmin-connect-mcp/dist/index.js` from a source checkout)
- **Arguments:** none (`serve` is the default command)
- **Environment:** `GARMIN_API_KEY_FILE` (recommended) or `GARMIN_API_KEY`, plus any options from [configuration.md](../configuration.md)
- **Protocol:** MCP over stdio; JSON-RPC messages on stdout, logs on stderr. The server supports clients of both current MCP protocol eras.
- **Capabilities:** tools (with `outputSchema` and `structuredContent`), resources, prompts, server instructions.

Many clients use a configuration of this shape:

```json
{
  "mcpServers": {
    "garmin": {
      "command": "npx",
      "args": ["-y", "@SCOPE/garmin-connect-mcp"],
      "env": { "GARMIN_API_KEY_FILE": "/absolute/path/to/api-key" }
    }
  }
}
```

Check your client's documentation for the exact file location and format.

## Testing with the MCP Inspector

```sh
npx @modelcontextprotocol/inspector node dist/index.js
```

Without a key, `get_capabilities`, resources and prompts work and data tools return `GARMIN_KEY_MISSING`.

## Clients that only read `content`

Every tool result has both `structuredContent` and a text block containing the same JSON, so clients that ignore structured content still receive the full envelope.
