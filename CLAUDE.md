# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Serverless Node.js application deployed on DigitalOcean Functions that publishes Notion database pages to Ghost CMS with AI-powered enhancements using Claude. Single TypeScript entry point (`index.ts`) with three external API integrations.

## Commands

```bash
# Build
npm run build       # Compile TypeScript to dist/

# Lint
npm run lint        # Check for issues
npm run lint:fix    # Auto-fix issues

# Run CLI - Sync Mode (default)
node dist/index.js              # Process all draft pages
node dist/index.js -v           # Verbose logging
node dist/index.js -n           # Dry run (no changes)
node dist/index.js -p <id>      # Process specific page
node dist/index.js -h           # Show help

# Run CLI - Outline Mode
node dist/index.js -m outline              # Generate outlines for Status="Outline" pages
node dist/index.js -m outline -p <id>      # Generate outline for specific page
node dist/index.js -m outline -n           # Dry run

# Run CLI - Brainstorm Mode
node dist/index.js -m brainstorm           # Draft content for Status="Brainstorm" pages
node dist/index.js -m brainstorm -p <id>   # Draft content for specific page
node dist/index.js -m brainstorm -v        # Verbose logging

# Deploy to DigitalOcean
doctl serverless deploy . --remote-build

# Invoke deployed function
doctl serverless functions invoke publisher/notion-ghost
doctl serverless functions invoke publisher/notion-ghost --param pageId:abc123
doctl serverless functions invoke publisher/notion-ghost --param mode:outline
doctl serverless functions invoke publisher/notion-ghost --param mode:brainstorm --param pageId:abc123

# View deployment logs
doctl serverless activations list
doctl serverless activations logs <activation-id>
```

## Architecture

**Processing Modes:**

The application supports three processing modes:

1. **Sync Mode** (default): Syncs Notion "Draft" pages to Ghost CMS
2. **Outline Mode**: Generates creative outlines from initial notes (Status="Outline")
3. **Brainstorm Mode**: Drafts full content section-by-section from outlines (Status="Brainstorm")

**Content Creation Workflow:**
```
[Outline] → outline mode → [Brainstorm] → brainstorm mode → [Draft] → sync mode → [Ghost]
```

**Outline Mode Flow:**
1. Find Notion pages with Status = "Outline"
2. Verify page has content to generate outline from
3. Generate divergent creative outline with Claude
4. Append outline to page with separator
5. Update status to "Brainstorm"

**Brainstorm Mode Flow:**
1. Find Notion pages with Status = "Brainstorm"
2. Check for numbered list (outline) - skip if missing
3. Extract outline sections
4. Draft each section with Claude, saving after each
5. Update status to "Draft"

**Sync Mode Flow (Bidirectional):**
1. Find Notion pages with Status = "Draft"
2. For each page, check "Ghost ID" column:
   - If Ghost ID exists: fetch Ghost post, compare timestamps
     - Notion newer → update Ghost (notion-to-ghost)
     - Ghost newer → skip (ghost-to-notion not yet implemented)
     - Same → no action needed
   - If no Ghost ID: create new Ghost draft, save Ghost ID to Notion

**Code Organization (index.ts):**
- `Logger` - Configurable logging with debug/info/warn/error levels
- `parseArgs()` / `printHelp()` - CLI argument parsing
- `NotionClient` - Fetches draft pages, converts blocks to HTML, manages Ghost ID
- `ClaudeEnhancer` - Generates cover image suggestions, SEO metadata, image placements
- `GhostClient` - Creates/updates/fetches Ghost posts
- `processPage()` / `processAllDrafts()` - Orchestration with sync logic and logging
- `main()` - DigitalOcean Function entry point
- `runCLI()` - CLI entry point with argument handling

**Entry Points:**
- CLI: `node dist/index.js [options]` - local execution with options
- HTTP POST with `{pageId: "..."}` - process single page (serverless)
- HTTP POST with `{processAll: true}` or empty body - process all drafts (serverless)
- Scheduled trigger (cron) - process all drafts (serverless)

## Key Types

- `BlockWithChildren` - Notion block with optional nested children
- `NotionPage` - id, title, content HTML, blocks, ghostId, lastEditedTime
- `GhostPost` - id, uuid, slug, title, html, updated_at
- `ClaudeEnhancements` - coverImageSuggestion, summary, metaDescription, enhancedContent
- `ProcessResult` - Per-page tracking with syncDirection ('notion-to-ghost' | 'ghost-to-notion' | 'created' | 'none')
- `OutlineResult` - Outline mode result with outlineGenerated, statusUpdated
- `BrainstormResult` - Brainstorm mode result with sectionsCompleted, totalSections

## Environment Variables

Required: `NOTION_API_KEY`, `NOTION_DATABASE_ID`, `GHOST_URL`, `GHOST_ADMIN_API_KEY`, `ANTHROPIC_API_KEY`

Optional with defaults:
- `NOTION_TITLE_PROPERTY` (Title)
- `NOTION_STATUS_PROPERTY` (Status)
- `NOTION_DRAFT_STATUS` (Draft)
- `NOTION_GHOST_ID_PROPERTY` (Ghost ID)
- `GHOST_API_VERSION` (v5.0)
- `ANTHROPIC_MODEL` (claude-sonnet-4-20250514)

## Notion Database Schema

Expected columns:
- **Title** (title) - page title
- **Status** (status) - workflow status
- **Ghost ID** (rich_text) - stores Ghost post ID for linking

Status values for content workflow:
- **Outline** - Initial notes/ideas ready for outline generation
- **Brainstorm** - Outline generated, ready for content drafting
- **Draft** - Content drafted, ready for Ghost sync

## Constraints

- Sequential page processing (no parallelization)
- 5-15 minute timeout per invocation
- Ghost character limits: meta description (500), excerpt (300)
- Posts created as drafts requiring manual review
- Ghost → Notion sync logs direction but doesn't update Notion content
