# Notion → Ghost Publisher

Bidirectional sync between Notion database and Ghost CMS with AI-powered enhancements using Claude.

## Features

- 🔄 Bidirectional sync between Notion and Ghost using "Ghost ID" column
- 📝 Fetch draft pages from Notion database (Status = "Draft")
- 🤖 AI-powered content enhancement via Claude:
  - Cover image suggestions
  - SEO meta descriptions
  - Article summaries/excerpts
  - Strategic image placement suggestions
- 👻 Create or update Ghost CMS posts based on timestamp comparison
- ⏰ Optional scheduled triggers (cron) for DigitalOcean Functions
- 🌐 HTTP endpoint for on-demand invocation
- 💻 Local CLI execution for development and testing

## DigitalOcean Functions (Optional)

This tool can be deployed as a serverless function on DigitalOcean for scheduled/automated syncing.

| Feature | Value |
|---------|-------|
| **Runtime** | Node.js 18 |
| **Timeout** | 5 minutes (configurable up to 15 min) |
| **Memory** | 512 MB (configurable up to 1 GB) |
| **Max Package Size** | 48 MB |
| **Free Tier** | 90,000 GiB-seconds/month |
| **Pricing** | $0.0000185 per GiB-second after free tier |

### Cost Estimate

For this function (512 MB, ~30 sec average runtime):
- Per invocation: ~15 GiB-seconds
- Free tier allows: ~6,000 invocations/month
- After free tier: ~$0.00028 per invocation

## Prerequisites

1. **Node.js 18+** for local development
2. **API Keys**:
   - Notion Integration API key (with access to your database)
   - Ghost Admin API key
   - Anthropic API key
3. **Notion Database** with columns: Title, Status (with "Draft" option), Ghost ID (text)
4. *(Optional)* **DigitalOcean Account** with Functions enabled for serverless deployment
5. *(Optional)* **doctl CLI** installed and authenticated

## Quick Start

### 1. Install Dependencies

```bash
git clone <repository-url>
cd notion-ghost-publisher
npm install
```

### 2. Configure Environment

```bash
# Create environment file with your API keys
cat > .env << 'EOF'
NOTION_API_KEY=your_notion_api_key
NOTION_DATABASE_ID=your_database_id
GHOST_URL=https://your-ghost-blog.com
GHOST_ADMIN_API_KEY=your_ghost_admin_key
ANTHROPIC_API_KEY=your_anthropic_key
EOF
```

### 3. Build & Run

```bash
# Build TypeScript
npm run build

# Run sync (process all draft pages)
node dist/index.js

# Show help
node dist/index.js --help
```

### 4. (Optional) Deploy to DigitalOcean Functions

```bash
# Install doctl CLI (macOS)
brew install doctl

# Authenticate and connect
doctl auth init
doctl serverless connect

# Deploy
doctl serverless deploy . --remote-build

# Test deployment
doctl serverless functions invoke publisher/notion-ghost
```

## CLI Options

```bash
node dist/index.js [options]
```

| Option | Description |
|--------|-------------|
| `-p, --page-id <id>` | Process a specific Notion page by ID |
| `-v, --verbose` | Enable debug logging |
| `-n, --dry-run` | Show what would be synced without making changes |
| `-h, --help` | Show help message |

### Examples

```bash
# Process all draft pages
node dist/index.js

# Process all with verbose logging
node dist/index.js -v

# Process specific page
node dist/index.js -p 22fc2cd0-faf7-800d-9437-f9726a1a6212

# Dry run with verbose output (see what would happen)
node dist/index.js -n -v
```

### Logging Levels

By default, the CLI runs with `info` level logging. Use `-v` or `--verbose` to enable `debug` level logging for detailed output.

| Level | Description |
|-------|-------------|
| `info` | Default. Shows sync progress, page titles, and results |
| `debug` | Verbose. Shows API calls, timestamps, content sizes, and sync decisions |

**Debug mode output includes:**
- Configuration details (database ID, Ghost URL, model)
- Page metadata (status, last edited time, content length, block count)
- Timestamp comparisons for sync direction decisions
- Claude enhancement details (summary length, meta description)
- Ghost API responses (post ID, slug)

**Example debug output:**
```
2026-01-20T08:47:55.361Z DEBUG Configuration loaded {"notionDatabase":"444af...","ghostUrl":"https://your-blog.com"}
2026-01-20T08:47:57.000Z DEBUG [processPage] Page details {"lastEditedTime":"2026-01-18T09:27:00.000Z","contentLength":5655,"blockCount":46,"status":"Draft"}
2026-01-20T08:47:57.000Z DEBUG [processPage] Comparing timestamps {"notionLastEdited":"2026-01-18T09:27:00.000Z","ghostUpdatedAt":"2026-01-17T12:00:00.000Z"}
```

## Invocation Methods

### HTTP (Web Function)

```bash
# Get your function URL
FUNC_URL=$(doctl serverless functions get publisher/notion-ghost --url)

# Process all drafts
curl -X POST "$FUNC_URL"

# Process specific page
curl -X POST "$FUNC_URL" \
  -H "Content-Type: application/json" \
  -d '{"pageId": "your-notion-page-id"}'
```

### Scheduled Trigger (Cron)

Edit `project.yml` and uncomment the triggers section:

```yaml
triggers:
  - name: daily-publish
    sourceType: scheduler
    sourceDetails:
      cron: "0 6 * * *"  # Daily at 6 AM UTC
    withBody:
      processAll: true
```

Then redeploy:

```bash
doctl serverless deploy . --remote-build
```

**Cron Examples:**
| Schedule | Cron Expression |
|----------|-----------------|
| Every hour | `0 * * * *` |
| Daily at 6 AM UTC | `0 6 * * *` |
| Weekdays at 9 AM UTC | `0 9 * * 1-5` |
| Every 6 hours | `0 */6 * * *` |
| First of month | `0 0 1 * *` |

### CLI (doctl)

```bash
# List functions
doctl serverless functions list

# Invoke function
doctl serverless functions invoke publisher/notion-ghost

# View activation logs
doctl serverless activations list
doctl serverless activations logs <activation-id>

# Get function details
doctl serverless functions get publisher/notion-ghost
```

### API

```bash
# Using DigitalOcean API
curl -X POST "https://api.digitalocean.com/v2/functions/namespaces/{namespace_id}/actions/publisher/notion-ghost" \
  -H "Authorization: Bearer $DO_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

## Project Structure

```
notion-ghost-publisher/
├── index.ts                 # TypeScript source
├── package.json             # Dependencies and scripts
├── tsconfig.json            # TypeScript configuration
├── eslint.config.js         # ESLint configuration
├── project.yml              # DO Functions configuration
├── .env                     # Environment variables (git-ignored)
├── types/
│   └── tryghost-admin-api.d.ts  # Ghost API type declarations
└── dist/                    # Compiled output (after build)
    └── index.js
```

## Configuration Reference

### project.yml Options

```yaml
packages:
  - name: publisher
    environment:
      # Environment variables available to all functions
      
    functions:
      - name: notion-ghost
        runtime: "nodejs:18"       # Runtime version
        web: true                  # HTTP accessible
        limits:
          timeout: 300000          # Max 900000 (15 min)
          memory: 512              # Max 1024 MB
        main: index.js             # Entry point
```

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NOTION_API_KEY` | ✅ | - | Notion integration secret |
| `NOTION_DATABASE_ID` | ✅ | - | Database to query |
| `NOTION_TITLE_PROPERTY` | ❌ | `Title` | Title property name |
| `NOTION_STATUS_PROPERTY` | ❌ | `Status` | Status property name |
| `NOTION_DRAFT_STATUS` | ❌ | `Draft` | Status value that triggers sync |
| `NOTION_GHOST_ID_PROPERTY` | ❌ | `Ghost ID` | Property to store Ghost post ID |
| `NOTION_TAGS_PROPERTY` | ❌ | `Tags` | Tags property name (multi-select) |
| `GHOST_URL` | ✅ | - | Ghost blog URL |
| `GHOST_ADMIN_API_KEY` | ✅ | - | Ghost Admin API key |
| `GHOST_API_VERSION` | ❌ | `v5.0` | Ghost API version |
| `ANTHROPIC_API_KEY` | ✅ | - | Claude API key |
| `ANTHROPIC_MODEL` | ❌ | `claude-sonnet-4-20250514` | Claude model |

### Notion Database Schema

Your Notion database should have these columns:

| Column | Type | Description |
|--------|------|-------------|
| `Title` | Title | Page title |
| `Status` | Status | Set to "Draft" to trigger sync |
| `Ghost ID` | Text (rich_text) | Stores Ghost post ID for linking |
| `Tags` | Multi-select | Tags synced bidirectionally with Ghost |

## Bidirectional Sync

The sync operates in both directions based on timestamp comparison:

| Scenario | Action |
|----------|--------|
| New Notion page (no Ghost ID) | Creates Ghost draft, saves Ghost ID to Notion |
| Notion newer than Ghost | Updates Ghost post with Notion content |
| Ghost newer than Notion | Updates Notion page with Ghost content and tags |
| Timestamps match | No action |

**Tag Sync:**
- Tags are synced from Ghost to Notion when Ghost is newer
- New tags are automatically created in Notion's multi-select options
- Tags sync uses the tag name (not slug) for matching

## Monitoring & Debugging

### View Logs

```bash
# List recent activations
doctl serverless activations list

# View specific activation logs
doctl serverless activations logs <activation-id>

# Stream logs (useful during testing)
doctl serverless activations logs --last --follow
```

### Check Function Status

```bash
# Function details
doctl serverless functions get publisher/notion-ghost

# Namespace info
doctl serverless namespaces list
```

### Common Issues

#### 413 Payload Too Large
The built function exceeds 48 MB limit. Solutions:
- Remove unused dependencies
- Use a bundler (esbuild, rollup) to tree-shake
- Split into multiple functions

#### Timeout Errors
Function taking too long. Solutions:
- Increase `timeout` in project.yml (max 900000ms)
- Process fewer pages per invocation
- Use async processing for large batches

#### Cold Start Latency
First invocation may be slow (~1-3 seconds). Solutions:
- Accept initial latency (normal behavior)
- Use scheduled triggers to keep function warm
- Optimize initialization code

## Local Development

### CLI Usage

```bash
# Install dependencies
npm install

# Create .env file with your API keys
cp .env.example .env
# Edit .env with your credentials

# Build TypeScript
npm run build

# Run locally (uses .env file automatically)
node dist/index.js

# Or run TypeScript directly
npx ts-node index.ts
```

### NPM Scripts

```bash
npm run build      # Compile TypeScript to dist/
npm run lint       # Check for linting issues
npm run lint:fix   # Auto-fix linting issues
```

### Sync Behavior

When you run the script:

1. Fetches all Notion pages with Status = "Draft"
2. For each page:
   - If **Ghost ID exists**: compares timestamps
     - Notion newer → updates Ghost post
     - Ghost newer → skips (logs direction)
     - Same → no action
   - If **no Ghost ID**: creates new Ghost draft, saves ID to Notion
3. Returns JSON with results for each page

## Security Best Practices

1. **Never commit `.env` files** - Add to `.gitignore`
2. **Use secure web functions** for production:
   ```yaml
   functions:
     - name: notion-ghost
       web:
         secure: true  # Requires auth token
   ```
3. **Rotate API keys** periodically
4. **Monitor activation logs** for suspicious activity

## Extending the Function

### Add Webhook Support

```typescript
// In index.ts, handle Notion webhooks
if (event.http?.headers["x-notion-signature"]) {
  // Verify webhook signature
  // Process webhook payload
}
```

### Add Error Notifications

```typescript
// Send alerts on failure
if (!result.success) {
  await sendSlackNotification(result.error);
}
```

### Split Into Multiple Functions

For very large databases, split processing:

```yaml
functions:
  - name: fetch-pages    # Lists pages to process
  - name: process-page   # Processes single page
  - name: orchestrator   # Coordinates the workflow
```

## Resources

- [DigitalOcean Functions Docs](https://docs.digitalocean.com/products/functions/)
- [doctl Serverless Reference](https://docs.digitalocean.com/reference/doctl/reference/serverless/)
- [Project Configuration Reference](https://docs.digitalocean.com/products/functions/reference/project-configuration/)
- [Notion API Docs](https://developers.notion.com/)
- [Ghost Admin API Docs](https://ghost.org/docs/admin-api/)
- [Anthropic API Docs](https://docs.anthropic.com/)

## License

MIT
