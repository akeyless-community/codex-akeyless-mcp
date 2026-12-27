# Akeyless ARA MCP for OpenAI Codex

SDK-based MCP server that brings [Akeyless Agentic Runtime Authority (ARA)](https://docs.akeyless.io/docs/agentic-runtime-authority) to [OpenAI Codex](https://developers.openai.com/codex/) — without installing the Akeyless CLI.

This package exposes **only** the ARA MCP tools (`list-secrets`, `query-db`, `service-execute`, `list-sub-tools`), matching `akeyless mcp-runtime-authority`. It does **not** include static-secret or environment-variable tools.

Codex orchestrates. Akeyless holds the credentials. **Secret values never enter the model context.**

## Install

```bash
npm install -g @akeyless-community/codex-mcp
```

Or run without installing:

```bash
npx -y @akeyless-community/codex-mcp
```

## Quick start

### 1. Configure auth

Set credentials in the MCP server process environment (not in Codex prompts):

```bash
export AKEYLESS_ACCESS_ID="p-xxxxx"
export AKEYLESS_ACCESS_KEY="your-access-key"
export AKEYLESS_GATEWAY_URL="https://your-gateway.example.com:8000"
export AKEYLESS_AGENT_ID="codex-agent"
```

`AKEYLESS_GATEWAY_URL` is the only gateway setting required. The SDK API base (`/api/v2`) and ARA execution base are derived automatically — same pattern as the [Claude connector](https://github.com/akeyless-community/claude-akeyless-connector).

See [`.env.example`](.env.example) for JWT, Universal Identity, cloud IAM, and token auth.

With `azure_ad`, the identity comes from Azure's [`DefaultAzureCredential`](https://learn.microsoft.com/azure/developer/javascript/sdk/authentication/credential-chains) chain, which reads the server process environment:

- No `AZURE_*` variables: the VM's default managed identity.
- `AZURE_CLIENT_ID` alone: managed identity requests select that user-assigned identity.
- `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET`: that service principal is used instead, with no fallback to managed identity if it fails.

Make sure the identity that results is the one your Akeyless auth method allows.

### 2. Connect Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.akeyless-ara]
command = "npx"
args = ["-y", "@akeyless-community/codex-mcp"]
enabled = true
default_tools_approval_mode = "prompt"
startup_timeout_sec = 20
tool_timeout_sec = 120

[mcp_servers.akeyless-ara.env]
AKEYLESS_ACCESS_ID = "p-xxxxx"
AKEYLESS_ACCESS_KEY = "your-access-key"
AKEYLESS_GATEWAY_URL = "https://your-gateway.example.com:8000"
AKEYLESS_AGENT_ID = "codex-agent"

[mcp_servers.akeyless-ara.tools.query-db]
approval_mode = "prompt"

[mcp_servers.akeyless-ara.tools.service-execute]
approval_mode = "prompt"

[mcp_servers.akeyless-ara.tools.list-secrets]
approval_mode = "auto"
```

Or use the CLI:

```bash
codex mcp add akeyless-ara \
  --env AKEYLESS_ACCESS_ID=p-xxxxx \
  --env AKEYLESS_ACCESS_KEY=your-key \
  --env AKEYLESS_GATEWAY_URL=https://your-gateway.example.com:8000 \
  -- npx -y @akeyless-community/codex-mcp
```

Project-scoped config: copy [`examples/.codex/config.toml`](examples/.codex/config.toml).

### 3. Ask Codex

> "List my Akeyless ARA secrets."

> "Run `SELECT count(*) FROM users` against `/prod/db/postgres-readonly`."

> "Use service-execute on `/prod/aws/devops` to list S3 buckets."

## MCP tools (ARA only)

| Tool | Purpose |
|---|---|
| `list-secrets` | List dynamic, rotated, and custom-MCP secrets and SSH certificate issuers with `ara_allow_access` |
| `query-db` | Run database queries (MySQL, PostgreSQL, MSSQL, Oracle, Snowflake, etc.) |
| `service-execute` | Run AWS, GCP, Azure, Kubernetes, GitHub, or custom-MCP actions, or a remote command on an SSH, Windows, or LDAP host |
| `list-sub-tools` | (Optional) Discover sub-tools on a service secret or remote item before `service-execute` |

### Remote commands (SSH, Windows, LDAP)

`service-execute` also runs one non-interactive command on a remote host, with the credentials of the item you name. The Gateway decides how to run it from the item's target type:

| Item | `target_type` in list-secrets | Runs over |
|---|---|---|
| Rotated secret on an SSH target | `ssh` | SSH |
| Rotated secret on a Windows target | `windows` | WinRM |
| Rotated secret on a linked target | `linked` | SSH or WinRM, on one of the linked hosts |
| RDP dynamic secret | `rdp` | SSH or WinRM, as the temporary user |
| LDAP (Active Directory) rotated or dynamic secret | `ldap` | WinRM over HTTPS, as the domain user |
| SSH certificate issuer (`secret_type: ssh-cert-issuer`) | `ssh` | SSH, with a short-lived certificate signed for the call |

The payload is either a plain command line (`uptime`, `Get-Service`) or a sub-tool call for anything else:

```json
{"tool":"run","arguments":{"command":"systemctl status nginx","host":"web1.corp","cwd":"/var/log"}}
```

- `run` takes `command`, plus optional `host` (required when the item has more than one host; the error lists them), `cwd`, `shell` (`powershell` or `cmd`, WinRM only), `host_key_fingerprint` (`SHA256:<base64>`, SSH only), and `remote_user` (SSH certificate issuers only).
- `upload` (`remote_path`, base64 `content`, at most 512 KB) and `download` (`remote_path`) move one file.
- A run returns `stdout`, `stderr`, `exit_code`, `truncated`, and, when sent with `cwd` or run in PowerShell, the `cwd` the command ended in. Codex passes that `cwd` back on the next call, so a series of commands behaves like one shell session.
- `list-sub-tools` on a remote item returns this catalog without connecting to the host.

The same ARA gates apply as for databases: `ara_allow_access`, input rules (the Gateway ships default rules per target type), AI validation, output rules, and an ARA session record. Remote commands need Gateway 5.6.0 or later; an older Gateway answers `unsupported secret type`. A remote call can take up to 3.5 minutes on the Gateway.

## Architecture

```mermaid
sequenceDiagram
    participant Codex as OpenAI Codex
    participant MCP as akeyless-codex-ara
    participant API as Akeyless API
    participant GW as Akeyless Gateway
    participant Target as Database / Cloud

    Codex->>MCP: list-secrets
    MCP->>API: list-items (ara-only: true)
    API-->>MCP: secret paths + target types
    MCP-->>Codex: metadata only
    Codex->>MCP: query-db / service-execute
    MCP->>GW: /config/target_query
    GW->>Target: action with JIT credentials
    Target-->>GW: results
    GW-->>MCP: JSON results
    MCP-->>Codex: results (no credentials)
```

## Requirements

- [Akeyless Gateway](https://docs.akeyless.io/docs/about-akeyless-gateway) with Runtime Authority and AI Insights configured
- ARA role rules with **Allow Access** on secret paths
- Dynamic secrets with **Agentic Runtime Authority** enabled in the Console

When `list-secrets` returns zero results, check the `diagnostics.troubleshooting` hints in the response.

## Install as a Codex plugin

```bash
codex plugin marketplace add akeyless-community/codex-akeyless-mcp
```

Then in Codex: `/plugins` → **Akeyless Community** → install **Akeyless ARA**.

See [Marketplace guide](docs/MARKETPLACE.md).

## Security model

- **Secretless by design** — list tools return metadata only; execute tools use credentials server-side via the Gateway
- **Codex approval** — set `prompt` or `approve` for `query-db` and `service-execute`
- **Least privilege** — scope RBAC to ARA-enabled secret paths only
- **Single gateway URL** — point `AKEYLESS_GATEWAY_URL` at your organization's gateway

See [SECURITY.md](SECURITY.md).

## Development

```bash
cd codex-akeyless-integration
npm install
npm test
npm run build
npm start
```

## Related projects

- [claude-akeyless-connector](https://github.com/akeyless-community/claude-akeyless-connector) — same ARA surface for Claude Desktop
- [Akeyless ARA docs](https://docs.akeyless.io/docs/agentic-runtime-authority)

## License

Apache-2.0
