/**
 * Notion → Ghost Publisher with Claude AI Enhancement
 * Adapted for DigitalOcean Functions
 *
 * This function can be invoked:
 * - Via HTTP (web function)
 * - Via scheduled trigger (cron)
 * - Via doctl CLI
 * - Via command line
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { config } from 'dotenv';
import { Client } from '@notionhq/client';
import Anthropic from '@anthropic-ai/sdk';
import GhostAdminAPI from '@tryghost/admin-api';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import {
  PageObjectResponse,
  BlockObjectResponse,
  RichTextItemResponse,
} from '@notionhq/client/build/src/api-endpoints';

// Load environment variables from .env file
config();

// ============================================================================
// Logger
// ============================================================================

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LoggerOptions {
  level: LogLevel;
  prefix?: string;
}

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

class Logger {
  private level: number;
  private prefix: string;

  constructor(options: LoggerOptions = { level: 'info' }) {
    this.level = LOG_LEVELS[options.level];
    this.prefix = options.prefix || '';
  }

  private formatMessage(level: LogLevel, message: string, data?: unknown): string {
    const timestamp = new Date().toISOString();
    const prefix = this.prefix ? `[${this.prefix}] ` : '';
    const dataStr = data !== undefined ? ` ${JSON.stringify(data)}` : '';
    return `${timestamp} ${level.toUpperCase().padEnd(5)} ${prefix}${message}${dataStr}`;
  }

  debug(message: string, data?: unknown): void {
    if (this.level <= LOG_LEVELS.debug) {
      console.log(this.formatMessage('debug', message, data));
    }
  }

  info(message: string, data?: unknown): void {
    if (this.level <= LOG_LEVELS.info) {
      console.log(this.formatMessage('info', message, data));
    }
  }

  warn(message: string, data?: unknown): void {
    if (this.level <= LOG_LEVELS.warn) {
      console.warn(this.formatMessage('warn', message, data));
    }
  }

  error(message: string, data?: unknown): void {
    if (this.level <= LOG_LEVELS.error) {
      console.error(this.formatMessage('error', message, data));
    }
  }

  child(prefix: string): Logger {
    const childLogger = new Logger({ level: this.level <= LOG_LEVELS.debug ? 'debug' : 'info' });
    childLogger.prefix = this.prefix ? `${this.prefix}:${prefix}` : prefix;
    childLogger.level = this.level;
    return childLogger;
  }
}

// Global logger instance
let logger = new Logger({ level: 'info' });

function setLogLevel(level: LogLevel): void {
  logger = new Logger({ level });
}

// ============================================================================
// CLI
// ============================================================================

type ForceDirection = 'notion-to-ghost' | 'ghost-to-notion';

type ProcessingMode = 'sync' | 'outline' | 'brainstorm' | 'pull-ideas-from-ghost';

interface CLIOptions {
  pageId?: string;
  verbose: boolean;
  dryRun: boolean;
  help: boolean;
  allStatuses: boolean;
  status?: string;
  forceDirection?: ForceDirection;
  enhance: boolean;
  mode: ProcessingMode;
}

function buildCLI() {
  return yargs(hideBin(process.argv))
    .scriptName('notion-ghost')
    .usage('$0 <command> [options]\n\nSync Notion database pages to Ghost CMS with AI-powered enhancements.')
    .command('sync', 'Sync Notion pages to Ghost CMS')
    .command('outline', 'Generate outlines for pages with Status="Outline"')
    .command('brainstorm', 'Draft content for pages with Status="Brainstorm"')
    .command('pull-ideas-from-ghost', 'Import empty Ghost drafts as idea pages in Notion')
    .demandCommand(1, 'You must specify a command: sync, outline, brainstorm, or pull-ideas-from-ghost')
    .option('page-id', {
      alias: 'p',
      type: 'string',
      description: 'Process a specific Notion page by ID',
    })
    .option('status', {
      alias: 's',
      type: 'string',
      description: 'Filter by status value (default: Draft)',
    })
    .option('all', {
      alias: 'a',
      type: 'boolean',
      description: 'Process all pages regardless of status',
      default: false,
    })
    .option('to-ghost', {
      type: 'boolean',
      description: 'Force sync direction: Notion to Ghost',
      default: false,
    })
    .option('to-notion', {
      type: 'boolean',
      description: 'Force sync direction: Ghost to Notion',
      default: false,
    })
    .option('verbose', {
      alias: 'v',
      type: 'boolean',
      description: 'Enable debug logging',
      default: false,
    })
    .option('dry-run', {
      alias: 'n',
      type: 'boolean',
      description: 'Show what would be synced without making changes',
      default: false,
    })
    .option('enhance', {
      alias: 'e',
      type: 'boolean',
      description: 'Enhance content with Claude AI before syncing to Ghost',
      default: false,
    })
    .check((argv) => {
      if (argv['to-ghost'] && argv['to-notion']) {
        throw new Error('Cannot use both --to-ghost and --to-notion');
      }
      return true;
    })
    .help('h')
    .alias('h', 'help')
    .example('$0 sync', 'Process all draft pages')
    .example('$0 sync -v', 'Process all with verbose logging')
    .example('$0 sync -p abc123', 'Process specific page')
    .example('$0 sync -s Done', 'Process pages with status "Done"')
    .example('$0 sync --to-notion', 'Force sync from Ghost to Notion')
    .example('$0 sync -e', 'Sync with Claude AI enhancements')
    .example('$0 outline', 'Generate outlines for Status="Outline" pages')
    .example('$0 brainstorm', 'Draft content for Status="Brainstorm" pages')
    .example('$0 outline -p abc123', 'Generate outline for specific page')
    .example('$0 pull-ideas-from-ghost', 'Import empty Ghost drafts to Notion')
    .epilog(`Environment Variables:
  NOTION_API_KEY          Notion integration API key (required)
  NOTION_DATABASE_ID      Notion database ID (required)
  GHOST_URL               Ghost blog URL (required)
  GHOST_ADMIN_API_KEY     Ghost Admin API key (required)
  ANTHROPIC_API_KEY       Anthropic API key (required)
  NOTION_TITLE_PROPERTY   Title property name (default: Title)
  NOTION_STATUS_PROPERTY  Status property name (default: Status)
  NOTION_DRAFT_STATUS     Draft status value (default: Draft)
  NOTION_GHOST_ID_PROPERTY Ghost ID property name (default: Ghost ID)
  NOTION_TAGS_PROPERTY    Tags property name (default: Tags)`)
    .strict()
    .parseSync();
}

// ============================================================================
// Configuration
// ============================================================================

interface Config {
  notion: {
    apiKey: string;
    databaseId: string;
    titleProperty: string;
    statusProperty: string;
    draftStatusValue: string;
    ghostIdProperty: string;
    tagsProperty: string;
  };
  ghost: {
    url: string;
    adminApiKey: string;
    apiVersion: string;
  };
  anthropic: {
    apiKey: string;
    model: string;
  };
}

function loadConfig(): Config {
  const required = [
    'NOTION_API_KEY',
    'NOTION_DATABASE_ID',
    'GHOST_URL',
    'GHOST_ADMIN_API_KEY',
    'ANTHROPIC_API_KEY',
  ];

  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    notion: {
      apiKey: process.env.NOTION_API_KEY!,
      databaseId: process.env.NOTION_DATABASE_ID!,
      titleProperty: process.env.NOTION_TITLE_PROPERTY || 'Title',
      statusProperty: process.env.NOTION_STATUS_PROPERTY || 'Status',
      draftStatusValue: process.env.NOTION_DRAFT_STATUS || 'Draft',
      ghostIdProperty: process.env.NOTION_GHOST_ID_PROPERTY || 'Ghost ID',
      tagsProperty: process.env.NOTION_TAGS_PROPERTY || 'Tags',
    },
    ghost: {
      url: process.env.GHOST_URL!,
      adminApiKey: process.env.GHOST_ADMIN_API_KEY!,
      apiVersion: process.env.GHOST_API_VERSION || 'v5.0',
    },
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY!,
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
    },
  };
}

// ============================================================================
// Types
// ============================================================================

interface FunctionEvent {
  // HTTP request data (when invoked as web function)
  http?: {
    method: string;
    path: string;
    headers: Record<string, string>;
  };
  // Query parameters or POST body
  pageId?: string;
  processAll?: boolean;
  mode?: ProcessingMode;
  // Scheduled trigger payload
  __ow_headers?: Record<string, string>;
}

interface FunctionContext {
  functionName: string;
  functionVersion: string;
  activationId: string;
  deadline: number;
}

interface FunctionResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: unknown;
}

type BlockWithChildren = BlockObjectResponse & {
  children?: BlockWithChildren[];
};

interface NotionPage {
  id: string;
  title: string;
  status: string | null;
  tags: string[];
  content: string;
  draftContent: string;
  blocks: BlockObjectResponse[];
  ghostId: string | null;
  lastEditedTime: Date;
}

interface DraftSplit {
  outlineBlocks: BlockWithChildren[];
  draftBlocks: BlockWithChildren[];
  dividerBlockId: string | null;
  headingBlockId: string | null;
}

interface ClaudeEnhancements {
  coverImageSuggestion: string;
  summary: string;
  metaDescription: string;
  enhancedContent: string;
}

interface GhostTag {
  id: string;
  name: string;
  slug: string;
}

interface GhostPost {
  id: string;
  uuid: string;
  slug: string;
  title: string;
  html: string;
  updated_at: string;
  tags: GhostTag[];
  custom_excerpt?: string;
  meta_description?: string;
}

type SyncDirection = 'notion-to-ghost' | 'ghost-to-notion' | 'created' | 'none';

interface ProcessResult {
  pageId: string;
  title: string;
  ghostPostId: string;
  ghostSlug: string;
  success: boolean;
  syncDirection: SyncDirection;
  error?: string;
}

interface OutlineResult {
  pageId: string;
  title: string;
  success: boolean;
  outlineGenerated: boolean;
  statusUpdated: boolean;
  error?: string;
}

interface BrainstormResult {
  pageId: string;
  title: string;
  success: boolean;
  sectionsCompleted: number;
  totalSections: number;
  statusUpdated: boolean;
  error?: string;
}

interface PullIdeasResult {
  ghostDraftsFound: number;
  ideasCreated: number;
  skippedAlreadyLinked: number;
  results: Array<{
    ghostId: string;
    title: string;
    notionPageId?: string;
    skipped: boolean;
    error?: string;
  }>;
}

// Ghost character limits
const GHOST_LIMITS = {
  metaDescription: 500,
  excerpt: 300,
};

// ============================================================================
// AI Artifacts Filter
// ============================================================================

/**
 * Removes common AI-generated artifacts from content.
 * Handles artifacts from Claude, ChatGPT, and other LLMs.
 */
function filterAIArtifacts(text: string): string {
  if (!text || text.trim().length === 0) {
    return text;
  }

  const original = text;
  let filtered = text;

  // Remove zero-width characters and other invisible Unicode
  filtered = filtered.replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '');

  // Normalize fancy quotes to standard ASCII quotes
  filtered = filtered
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'") // Single quotes
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"') // Double quotes
    .replace(/[\u2032]/g, "'") // Prime
    .replace(/[\u2033]/g, '"'); // Double prime

  // Normalize dashes
  filtered = filtered
    .replace(/[\u2013]/g, '-') // En dash
    .replace(/[\u2014]/g, '--') // Em dash
    .replace(/[\u2212]/g, '-'); // Minus sign

  // Remove markdown code block markers that might leak through (only at boundaries)
  filtered = filtered.replace(/^```(?:html|json|javascript|typescript)?\n/gm, '');
  filtered = filtered.replace(/\n```$/gm, '');

  // Remove thinking/reasoning blocks that sometimes leak (must have both tags)
  filtered = filtered.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
  filtered = filtered.replace(/\[thinking\][\s\S]*?\[\/thinking\]/gi, '');

  // Remove ellipsis artifacts (multiple dots beyond three)
  filtered = filtered.replace(/\.{4,}/g, '...');

  // Remove multiple consecutive newlines (more than 2)
  filtered = filtered.replace(/\n{3,}/g, '\n\n');

  // Remove multiple consecutive spaces
  filtered = filtered.replace(/ {2,}/g, ' ');

  // Trim whitespace
  filtered = filtered.trim();

  // Safeguard: if filtering removed all content, return original trimmed
  if (filtered.length === 0 && original.trim().length > 0) {
    logger.warn('AI filter would have removed all content, keeping original');
    return original.trim();
  }

  return filtered;
}

// ============================================================================
// Retry Logic
// ============================================================================

interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffMultiplier?: number;
}

const DEFAULT_RETRY_OPTIONS: Required<RetryOptions> = {
  maxRetries: 3,
  initialDelayMs: 1000,
  maxDelayMs: 30000,
  backoffMultiplier: 2,
};

/**
 * Checks if an error is a retryable connection error.
 */
function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const message = error.message.toLowerCase();
  const retryablePatterns = [
    'econnreset',
    'econnrefused',
    'etimedout',
    'enotfound',
    'enetunreach',
    'ehostunreach',
    'epipe',
    'socket hang up',
    'network error',
    'fetch failed',
    'connect timeout',
    'read timeout',
    'request timeout',
    'connection reset',
    'connection refused',
    'getaddrinfo',
    'dns',
    '429', // Rate limit
    '502', // Bad Gateway
    '503', // Service Unavailable
    '504', // Gateway Timeout
    'overloaded',
  ];

  return retryablePatterns.some((pattern) => message.includes(pattern));
}

/**
 * Executes a function with retry logic for connection errors.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
  operationName?: string
): Promise<T> {
  const opts = { ...DEFAULT_RETRY_OPTIONS, ...options };
  const log = logger.child('retry');
  let lastError: Error | undefined;
  let delay = opts.initialDelayMs;

  for (let attempt = 1; attempt <= opts.maxRetries + 1; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      if (attempt > opts.maxRetries || !isRetryableError(error)) {
        throw lastError;
      }

      const opName = operationName || 'operation';
      log.warn(
        `${opName} failed (attempt ${attempt}/${opts.maxRetries + 1}), retrying in ${delay}ms`,
        { error: lastError.message }
      );

      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * opts.backoffMultiplier, opts.maxDelayMs);
    }
  }

  throw lastError;
}

// ============================================================================
// Notion Client
// ============================================================================

class NotionClient {
  private client: Client;
  private databaseId: string;
  private titleProperty: string;
  private statusProperty: string;
  private draftStatusValue: string;
  private ghostIdProperty: string;
  private tagsProperty: string;

  constructor(cfg: Config['notion']) {
    this.client = new Client({ auth: cfg.apiKey });
    this.databaseId = cfg.databaseId;
    this.titleProperty = cfg.titleProperty;
    this.statusProperty = cfg.statusProperty;
    this.draftStatusValue = cfg.draftStatusValue;
    this.ghostIdProperty = cfg.ghostIdProperty;
    this.tagsProperty = cfg.tagsProperty;
  }

  async getDraftPages(): Promise<PageObjectResponse[]> {
    return this.getPages({ status: this.draftStatusValue });
  }

  async getPages(options: { status?: string; all?: boolean } = {}): Promise<PageObjectResponse[]> {
    const { status, all = false } = options;

    // If all is true, don't filter by status
    // If status is provided, filter by that status
    // Otherwise, filter by the default draft status
    const queryOptions: Parameters<Client['databases']['query']>[0] = {
      database_id: this.databaseId,
    };

    if (!all && status !== undefined) {
      queryOptions.filter = {
        property: this.statusProperty,
        status: {
          equals: status,
        },
      };
    } else if (!all) {
      queryOptions.filter = {
        property: this.statusProperty,
        status: {
          equals: this.draftStatusValue,
        },
      };
    }

    const response = await this.client.databases.query(queryOptions);

    return response.results.filter(
      (page): page is PageObjectResponse => 'properties' in page
    );
  }

  async getPageContent(pageId: string): Promise<NotionPage> {
    const page = (await this.client.pages.retrieve({
      page_id: pageId,
    })) as PageObjectResponse;

    const blocks = await this.getAllBlocks(pageId);
    const title = this.extractTitle(page);
    const tags = this.extractTags(page);
    const content = await this.blocksToHtml(blocks);
    const ghostId = this.extractGhostId(page);
    const status = this.extractStatus(page);
    const lastEditedTime = new Date(page.last_edited_time);

    // Compute draftContent: only the content after the draft divider
    const split = this.splitBlocksAtDraftDivider(blocks);
    const draftContent = split.dividerBlockId
      ? await this.blocksToHtml(split.draftBlocks)
      : content; // No divider found — fall back to full content

    return { id: pageId, title, status, tags, content, draftContent, blocks, ghostId, lastEditedTime };
  }

  private extractGhostId(page: PageObjectResponse): string | null {
    const ghostIdProp = page.properties[this.ghostIdProperty];
    if (ghostIdProp?.type === 'rich_text' && ghostIdProp.rich_text.length > 0) {
      return ghostIdProp.rich_text.map((t) => t.plain_text).join('');
    }
    return null;
  }

  private extractStatus(page: PageObjectResponse): string | null {
    const statusProp = page.properties[this.statusProperty];
    if (statusProp?.type === 'status' && statusProp.status) {
      return statusProp.status.name;
    }
    return null;
  }

  async setGhostId(pageId: string, ghostId: string): Promise<void> {
    await this.client.pages.update({
      page_id: pageId,
      properties: {
        [this.ghostIdProperty]: {
          rich_text: [
            {
              type: 'text',
              text: { content: ghostId },
            },
          ],
        },
      },
    });
  }

  extractTags(page: PageObjectResponse): string[] {
    const tagsProp = page.properties[this.tagsProperty];
    if (tagsProp?.type === 'multi_select') {
      return tagsProp.multi_select.map((t) => t.name);
    }
    return [];
  }

  async setTags(pageId: string, tagNames: string[]): Promise<void> {
    // Multi-select properties automatically create new options when you set them
    await this.client.pages.update({
      page_id: pageId,
      properties: {
        [this.tagsProperty]: {
          multi_select: tagNames.map((name) => ({ name })),
        },
      },
    });
  }

  async setStatus(pageId: string, statusName: string): Promise<void> {
    await this.client.pages.update({
      page_id: pageId,
      properties: {
        [this.statusProperty]: {
          status: { name: statusName },
        },
      },
    });
  }

  async createIdeaPage(title: string, ghostId: string): Promise<string> {
    const response = await this.client.pages.create({
      parent: { database_id: this.databaseId },
      properties: {
        [this.titleProperty]: {
          title: [
            {
              type: 'text',
              text: { content: `[IDEA] ${title}` },
            },
          ],
        },
        [this.statusProperty]: {
          status: { name: 'Not started' },
        },
        [this.ghostIdProperty]: {
          rich_text: [
            {
              type: 'text',
              text: { content: ghostId },
            },
          ],
        },
      },
    });

    return response.id;
  }

  async getAllGhostIds(): Promise<Set<string>> {
    const ghostIds = new Set<string>();
    let cursor: string | undefined;

    do {
      const response = await this.client.databases.query({
        database_id: this.databaseId,
        start_cursor: cursor,
        filter: {
          property: this.ghostIdProperty,
          rich_text: {
            is_not_empty: true,
          },
        },
      });

      for (const page of response.results) {
        if ('properties' in page) {
          const ghostId = this.extractGhostId(page as PageObjectResponse);
          if (ghostId) {
            ghostIds.add(ghostId);
          }
        }
      }

      cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
    } while (cursor);

    return ghostIds;
  }

  async appendContent(pageId: string, html: string): Promise<void> {
    const log = logger.child('appendContent');
    log.debug('Converting HTML to Notion blocks', { htmlLength: html.length });

    const notionBlocks = this.htmlToNotionBlocks(html);
    log.debug(`Converted to ${notionBlocks.length} Notion blocks`);

    if (notionBlocks.length > 0) {
      // Notion API limits to 100 blocks per request
      for (let i = 0; i < notionBlocks.length; i += 100) {
        const batch = notionBlocks.slice(i, i + 100);
        log.debug(`Appending batch ${Math.floor(i / 100) + 1}: ${batch.length} blocks`);
        await this.client.blocks.children.append({
          block_id: pageId,
          children: batch,
        });
      }
      log.debug('All blocks appended successfully');
    } else {
      log.warn('No blocks generated from HTML');
    }
  }

  hasContent(notionPage: NotionPage): boolean {
    return notionPage.blocks.length > 0;
  }

  hasOutline(notionPage: NotionPage): boolean {
    return notionPage.blocks.some((block) => block.type === 'numbered_list_item');
  }

  extractOutlineSections(notionPage: NotionPage): string[] {
    const sections: string[] = [];
    for (const block of notionPage.blocks) {
      if (block.type === 'numbered_list_item' && 'numbered_list_item' in block) {
        const richText = block.numbered_list_item.rich_text;
        if (richText) {
          const text = richText.map((t: RichTextItemResponse) => t.plain_text).join('');
          if (text.trim()) {
            sections.push(text.trim());
          }
        }
      }
    }
    return sections;
  }

  splitBlocksAtDraftDivider(blocks: BlockWithChildren[]): DraftSplit {
    for (let i = 0; i < blocks.length - 1; i++) {
      const block = blocks[i];
      const nextBlock = blocks[i + 1];

      if (block.type !== 'divider') continue;
      if (nextBlock.type !== 'heading_2') continue;

      const headingText = nextBlock.heading_2.rich_text
        .map((t: RichTextItemResponse) => t.plain_text)
        .join('')
        .trim();

      if (headingText === 'Draft Content' || headingText === 'Drafted Content') {
        return {
          outlineBlocks: blocks.slice(0, i),
          draftBlocks: blocks.slice(i + 2), // skip divider and heading
          dividerBlockId: block.id,
          headingBlockId: nextBlock.id,
        };
      }
    }

    // No divider found — all blocks are treated as draft (backward compat)
    return {
      outlineBlocks: [],
      draftBlocks: blocks,
      dividerBlockId: null,
      headingBlockId: null,
    };
  }

  async updatePageFromGhost(
    pageId: string,
    ghostPost: GhostPost,
    options: { updateTags?: boolean } = {}
  ): Promise<void> {
    const { updateTags = true } = options;

    // Build properties update
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const properties: any = {
      [this.titleProperty]: {
        title: [
          {
            type: 'text',
            text: { content: ghostPost.title },
          },
        ],
      },
    };

    // Update tags if requested
    if (updateTags && ghostPost.tags.length > 0) {
      properties[this.tagsProperty] = {
        multi_select: ghostPost.tags.map((t) => ({ name: t.name })),
      };
    }

    await this.client.pages.update({
      page_id: pageId,
      properties,
    });

    // Update page content — preserve outline blocks if draft divider exists
    await this.replaceDraftContent(pageId, ghostPost.html);
  }

  private async replaceDraftContent(pageId: string, html: string): Promise<void> {
    const log = logger.child('replaceDraftContent');
    const existingBlocks = await this.getAllBlocks(pageId);
    const split = this.splitBlocksAtDraftDivider(existingBlocks);

    if (split.dividerBlockId && split.headingBlockId) {
      // Divider exists — only delete draft blocks (after heading), preserve outline + divider + heading
      log.debug('Draft divider found, preserving outline blocks', {
        outlineBlocks: split.outlineBlocks.length,
        draftBlocks: split.draftBlocks.length,
      });

      for (const block of split.draftBlocks) {
        await this.client.blocks.delete({ block_id: block.id });
      }
    } else {
      // No divider — fall back to replacing all blocks (backward compat)
      log.debug('No draft divider found, replacing all blocks');
      for (const block of existingBlocks) {
        await this.client.blocks.delete({ block_id: block.id });
      }
    }

    // Append new content from Ghost
    const notionBlocks = this.htmlToNotionBlocks(html);
    if (notionBlocks.length > 0) {
      for (let i = 0; i < notionBlocks.length; i += 100) {
        const batch = notionBlocks.slice(i, i + 100);
        await this.client.blocks.children.append({
          block_id: pageId,
          children: batch,
        });
      }
    }
  }

  private htmlToNotionBlocks(html: string): Parameters<Client['blocks']['children']['append']>[0]['children'] {
    const blocks: Parameters<Client['blocks']['children']['append']>[0]['children'] = [];

    // Normalize HTML - remove extra whitespace but preserve structure
    const normalizedHtml = html.replace(/>\s+</g, '><').trim();

    // Parse HTML into blocks using a more robust approach
    this.parseHtmlToBlocks(normalizedHtml, blocks);

    return blocks;
  }

  private parseHtmlToBlocks(
    html: string,
    blocks: Parameters<Client['blocks']['children']['append']>[0]['children']
  ): void {
    // Match top-level HTML elements
    const elementRegex = /<(h[1-3]|p|blockquote|pre|hr|ul|ol|div|figure)([^>]*)>([\s\S]*?)<\/\1>|<(hr)\s*\/?>/gi;
    let match;
    let lastIndex = 0;

    while ((match = elementRegex.exec(html)) !== null) {
      // Check for text content between elements
      const textBefore = html.slice(lastIndex, match.index).trim();
      if (textBefore && !textBefore.startsWith('<')) {
        blocks.push({
          object: 'block',
          type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: this.stripHtmlTags(textBefore) } }] },
        });
      }
      lastIndex = match.index + match[0].length;

      const tag = (match[1] || match[4] || '').toLowerCase();
      const content = match[3] || '';

      switch (tag) {
        case 'h1':
          blocks.push({
            object: 'block',
            type: 'heading_1',
            heading_1: { rich_text: [{ type: 'text', text: { content: this.stripHtmlTags(content) } }] },
          });
          break;
        case 'h2':
          blocks.push({
            object: 'block',
            type: 'heading_2',
            heading_2: { rich_text: [{ type: 'text', text: { content: this.stripHtmlTags(content) } }] },
          });
          break;
        case 'h3':
          blocks.push({
            object: 'block',
            type: 'heading_3',
            heading_3: { rich_text: [{ type: 'text', text: { content: this.stripHtmlTags(content) } }] },
          });
          break;
        case 'p': {
          const text = this.stripHtmlTags(content);
          if (text) {
            blocks.push({
              object: 'block',
              type: 'paragraph',
              paragraph: { rich_text: [{ type: 'text', text: { content: text } }] },
            });
          }
          break;
        }
        case 'blockquote':
          blocks.push({
            object: 'block',
            type: 'quote',
            quote: { rich_text: [{ type: 'text', text: { content: this.stripHtmlTags(content) } }] },
          });
          break;
        case 'pre': {
          const codeMatch = content.match(/<code[^>]*>([\s\S]*?)<\/code>/);
          const code = codeMatch ? this.unescapeHtml(codeMatch[1]) : this.stripHtmlTags(content);
          blocks.push({
            object: 'block',
            type: 'code',
            code: {
              rich_text: [{ type: 'text', text: { content: code } }],
              language: 'plain text',
            },
          });
          break;
        }
        case 'hr':
          blocks.push({
            object: 'block',
            type: 'divider',
            divider: {},
          });
          break;
        case 'ul':
          this.parseListItems(content, 'bulleted_list_item', blocks);
          break;
        case 'ol':
          this.parseListItems(content, 'numbered_list_item', blocks);
          break;
        case 'div':
        case 'figure':
          // Skip these for now - could be enhanced to handle images
          break;
      }
    }

    // Check for remaining text after last element
    const textAfter = html.slice(lastIndex).trim();
    if (textAfter && !textAfter.startsWith('<')) {
      blocks.push({
        object: 'block',
        type: 'paragraph',
        paragraph: { rich_text: [{ type: 'text', text: { content: this.stripHtmlTags(textAfter) } }] },
      });
    }
  }

  private parseListItems(
    listContent: string,
    listType: 'bulleted_list_item' | 'numbered_list_item',
    blocks: Parameters<Client['blocks']['children']['append']>[0]['children']
  ): void {
    // Parse list items properly handling nested lists
    const items = this.extractListItems(listContent);

    for (const item of items) {
      // Handle nested lists first
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let children: any[] | undefined;
      if (item.nestedList) {
        children = [];
        const nestedType = item.nestedListType === 'ul' ? 'bulleted_list_item' : 'numbered_list_item';
        this.parseListItems(item.nestedList, nestedType, children);
      }

      if (listType === 'bulleted_list_item') {
        blocks.push({
          object: 'block',
          type: 'bulleted_list_item',
          bulleted_list_item: {
            rich_text: [{ type: 'text', text: { content: item.text } }],
            children: children,
          },
        });
      } else {
        blocks.push({
          object: 'block',
          type: 'numbered_list_item',
          numbered_list_item: {
            rich_text: [{ type: 'text', text: { content: item.text } }],
            children: children,
          },
        });
      }
    }
  }

  private extractListItems(listContent: string): Array<{ text: string; nestedList?: string; nestedListType?: 'ul' | 'ol' }> {
    const items: Array<{ text: string; nestedList?: string; nestedListType?: 'ul' | 'ol' }> = [];

    // Find each <li>...</li> at the current level (not nested)
    let depth = 0;
    let currentItemStart = -1;
    let i = 0;

    while (i < listContent.length) {
      // Check for <li> opening tag
      if (listContent.slice(i, i + 4).toLowerCase() === '<li>') {
        if (depth === 0) {
          currentItemStart = i + 4; // Start after <li>
        }
        depth++;
        i += 4;
        continue;
      }

      // Check for </li> closing tag
      if (listContent.slice(i, i + 5).toLowerCase() === '</li>') {
        depth--;
        if (depth === 0 && currentItemStart !== -1) {
          const itemContent = listContent.slice(currentItemStart, i);
          items.push(this.parseListItemContent(itemContent));
          currentItemStart = -1;
        }
        i += 5;
        continue;
      }

      // Check for nested <ul> or <ol> (adjust depth tracking)
      if (listContent.slice(i, i + 4).toLowerCase() === '<ul>' || listContent.slice(i, i + 4).toLowerCase() === '<ol>') {
        // Don't increment depth here - we track li depth only
        i += 4;
        continue;
      }
      if (listContent.slice(i, i + 5).toLowerCase() === '</ul>' || listContent.slice(i, i + 5).toLowerCase() === '</ol>') {
        i += 5;
        continue;
      }

      i++;
    }

    return items;
  }

  private parseListItemContent(content: string): { text: string; nestedList?: string; nestedListType?: 'ul' | 'ol' } {
    // Check for nested <ol> or <ul>
    const nestedOlMatch = content.match(/<ol>([\s\S]*)<\/ol>/i);
    const nestedUlMatch = content.match(/<ul>([\s\S]*)<\/ul>/i);

    let text = content;
    let nestedList: string | undefined;
    let nestedListType: 'ul' | 'ol' | undefined;

    if (nestedOlMatch) {
      text = content.slice(0, nestedOlMatch.index).trim();
      nestedList = nestedOlMatch[1];
      nestedListType = 'ol';
    } else if (nestedUlMatch) {
      text = content.slice(0, nestedUlMatch.index).trim();
      nestedList = nestedUlMatch[1];
      nestedListType = 'ul';
    }

    return {
      text: this.stripHtmlTags(text),
      nestedList,
      nestedListType,
    };
  }

  private stripHtmlTags(html: string): string {
    return this.unescapeHtml(html.replace(/<[^>]*>/g, ''));
  }

  private unescapeHtml(text: string): string {
    return text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'");
  }

  private async getAllBlocks(blockId: string): Promise<BlockWithChildren[]> {
    const blocks: BlockWithChildren[] = [];
    let cursor: string | undefined;

    do {
      const response = await this.client.blocks.children.list({
        block_id: blockId,
        start_cursor: cursor,
      });

      for (const block of response.results) {
        if ('type' in block) {
          const blockWithChildren = block as BlockWithChildren;
          blocks.push(blockWithChildren);
          if (block.has_children) {
            const children = await this.getAllBlocks(block.id);
            blockWithChildren.children = children;
          }
        }
      }

      cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
    } while (cursor);

    return blocks;
  }

  extractTitle(page: PageObjectResponse): string {
    const titleProp = page.properties[this.titleProperty];
    if (titleProp?.type === 'title') {
      return titleProp.title.map((t) => t.plain_text).join('');
    }
    return 'Untitled';
  }

  private richTextToHtml(richText: RichTextItemResponse[]): string {
    return richText
      .map((text) => {
        let html = this.escapeHtml(text.plain_text);
        if (text.annotations.bold) html = `<strong>${html}</strong>`;
        if (text.annotations.italic) html = `<em>${html}</em>`;
        if (text.annotations.strikethrough) html = `<del>${html}</del>`;
        if (text.annotations.underline) html = `<u>${html}</u>`;
        if (text.annotations.code) html = `<code>${html}</code>`;
        if (text.type === 'text' && text.text.link) {
          html = `<a href="${text.text.link.url}">${html}</a>`;
        }
        return html;
      })
      .join('');
  }

  private async blocksToHtml(blocks: BlockWithChildren[]): Promise<string> {
    const htmlParts: string[] = [];
    let i = 0;

    while (i < blocks.length) {
      const block = blocks[i];

      // Group consecutive bulleted list items
      if (block.type === 'bulleted_list_item') {
        const listItems: string[] = [];
        while (i < blocks.length && blocks[i].type === 'bulleted_list_item') {
          const itemHtml = await this.blockToHtml(blocks[i]);
          if (itemHtml) listItems.push(itemHtml);
          i++;
        }
        if (listItems.length > 0) {
          htmlParts.push(`<ul>${listItems.join('')}</ul>`);
        }
        continue;
      }

      // Group consecutive numbered list items
      if (block.type === 'numbered_list_item') {
        const listItems: string[] = [];
        while (i < blocks.length && blocks[i].type === 'numbered_list_item') {
          const itemHtml = await this.blockToHtml(blocks[i]);
          if (itemHtml) listItems.push(itemHtml);
          i++;
        }
        if (listItems.length > 0) {
          htmlParts.push(`<ol>${listItems.join('')}</ol>`);
        }
        continue;
      }

      // Handle other block types
      const html = await this.blockToHtml(block);
      if (html) htmlParts.push(html);
      i++;
    }

    return htmlParts.join('\n');
  }

  private async blockToHtml(block: BlockWithChildren): Promise<string> {
    switch (block.type) {
      case 'paragraph': {
        const pText = this.richTextToHtml(block.paragraph.rich_text);
        return pText ? `<p>${pText}</p>` : '';
      }

      case 'heading_1':
        return `<h1>${this.richTextToHtml(block.heading_1.rich_text)}</h1>`;

      case 'heading_2':
        return `<h2>${this.richTextToHtml(block.heading_2.rich_text)}</h2>`;

      case 'heading_3':
        return `<h3>${this.richTextToHtml(block.heading_3.rich_text)}</h3>`;

      case 'bulleted_list_item': {
        let bulletHtml = `<li>${this.richTextToHtml(block.bulleted_list_item.rich_text)}`;
        if (block.children) {
          bulletHtml += `<ul>${await this.blocksToHtml(block.children)}</ul>`;
        }
        return bulletHtml + '</li>';
      }

      case 'numbered_list_item': {
        let numHtml = `<li>${this.richTextToHtml(block.numbered_list_item.rich_text)}`;
        if (block.children) {
          numHtml += `<ol>${await this.blocksToHtml(block.children)}</ol>`;
        }
        return numHtml + '</li>';
      }

      case 'quote':
        return `<blockquote>${this.richTextToHtml(block.quote.rich_text)}</blockquote>`;

      case 'code': {
        const lang = block.code.language || '';
        const code = block.code.rich_text.map((t) => t.plain_text).join('');
        return `<pre><code class="language-${lang}">${this.escapeHtml(code)}</code></pre>`;
      }

      case 'divider':
        return '<hr />';

      case 'image': {
        const imageUrl =
          block.image.type === 'external'
            ? block.image.external.url
            : block.image.file.url;
        const caption = block.image.caption
          ? this.richTextToHtml(block.image.caption)
          : '';
        return `<figure><img src="${imageUrl}" alt="${caption}" />${
          caption ? `<figcaption>${caption}</figcaption>` : ''
        }</figure>`;
      }

      case 'callout': {
        const emoji = block.callout.icon?.type === 'emoji' ? block.callout.icon.emoji : '';
        return `<div class="callout">${emoji} ${this.richTextToHtml(block.callout.rich_text)}</div>`;
      }

      case 'toggle': {
        let toggleHtml = `<details><summary>${this.richTextToHtml(block.toggle.rich_text)}</summary>`;
        if (block.children) {
          toggleHtml += await this.blocksToHtml(block.children);
        }
        return toggleHtml + '</details>';
      }

      case 'bookmark':
        return `<a href="${block.bookmark.url}" class="bookmark">${block.bookmark.url}</a>`;

      default:
        return '';
    }
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}

// ============================================================================
// Claude AI Enhancement
// ============================================================================

class ClaudeEnhancer {
  private client: Anthropic;
  private model: string;

  constructor(cfg: Config['anthropic']) {
    this.client = new Anthropic({ apiKey: cfg.apiKey });
    this.model = cfg.model;
  }

  async enhance(title: string, content: string): Promise<ClaudeEnhancements> {
    const prompt = `You are a content editor helping to prepare a blog post for publication. Analyze the following article and provide enhancements.

ARTICLE TITLE: ${title}

ARTICLE CONTENT:
${content}

Please provide the following in JSON format:

1. **coverImageSuggestion**: A detailed description for a cover image that would complement this article.

2. **summary**: A compelling excerpt/summary of the article (max ${GHOST_LIMITS.excerpt} characters).

3. **metaDescription**: An SEO-optimized meta description (max ${GHOST_LIMITS.metaDescription} characters).

4. **imagePlacements**: An array of objects for suggested images:
   - "afterParagraph": The paragraph number (1-indexed) after which to insert the image
   - "description": A detailed description of the suggested image/illustration
   - "purpose": Why this image would enhance the reader's understanding

Respond ONLY with valid JSON:
{
  "coverImageSuggestion": "...",
  "summary": "...",
  "metaDescription": "...",
  "imagePlacements": [{"afterParagraph": 1, "description": "...", "purpose": "..."}]
}`;

    const response = await withRetry(
      () =>
        this.client.messages.create({
          model: this.model,
          max_tokens: 2000,
          messages: [{ role: 'user', content: prompt }],
        }),
      {},
      'Claude enhance'
    );

    const textContent = response.content.find((c) => c.type === 'text');
    if (!textContent || textContent.type !== 'text') {
      throw new Error('No text response from Claude');
    }

    const jsonMatch = textContent.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Could not parse JSON from Claude response');
    }

    const parsed = JSON.parse(jsonMatch[0]);

    // Filter AI artifacts from all text fields
    const filteredPlacements = (parsed.imagePlacements || []).map(
      (p: { afterParagraph: number; description: string; purpose: string }) => ({
        afterParagraph: p.afterParagraph,
        description: filterAIArtifacts(p.description),
        purpose: filterAIArtifacts(p.purpose),
      })
    );

    const enhancedContent = this.insertImagePlaceholders(content, filteredPlacements);

    return {
      coverImageSuggestion: filterAIArtifacts(parsed.coverImageSuggestion),
      summary: filterAIArtifacts(parsed.summary).slice(0, GHOST_LIMITS.excerpt),
      metaDescription: filterAIArtifacts(parsed.metaDescription).slice(0, GHOST_LIMITS.metaDescription),
      enhancedContent,
    };
  }

  private insertImagePlaceholders(
    content: string,
    placements: Array<{ afterParagraph: number; description: string; purpose: string }>
  ): string {
    if (!placements || placements.length === 0) return content;

    const sorted = [...placements].sort((a, b) => b.afterParagraph - a.afterParagraph);
    const paragraphs: string[] = [];
    const current = content;
    const regex = /<\/p>|<\/h[1-6]>|<\/blockquote>|<\/pre>|<\/figure>|<\/div>/gi;
    let match;
    let lastIndex = 0;

    while ((match = regex.exec(current)) !== null) {
      paragraphs.push(current.slice(lastIndex, match.index + match[0].length));
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < current.length) {
      paragraphs.push(current.slice(lastIndex));
    }

    for (const placement of sorted) {
      const index = Math.min(placement.afterParagraph, paragraphs.length);
      if (index > 0) {
        const placeholder = `
<div class="image-placeholder" style="border: 2px dashed #ccc; padding: 20px; margin: 20px 0; background: #f9f9f9; border-radius: 8px;">
  <p style="margin: 0 0 10px; font-weight: bold; color: #666;">📷 Suggested Image</p>
  <p style="margin: 0 0 10px;"><strong>Description:</strong> ${this.escapeHtml(placement.description)}</p>
  <p style="margin: 0; color: #888; font-size: 0.9em;"><strong>Purpose:</strong> ${this.escapeHtml(placement.purpose)}</p>
</div>`;
        paragraphs.splice(index, 0, placeholder);
      }
    }

    return paragraphs.join('');
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async generateOutline(title: string, existingContent: string): Promise<string> {
    const notesSection = existingContent.trim()
      ? `\n\nINITIAL NOTES/IDEAS:\n${existingContent}`
      : '';
    const prompt = `You are a creative writing assistant helping to brainstorm an article outline. Your goal is to generate DIVERGENT, creative ideas - not a single linear path.

ARTICLE TITLE: ${title}${notesSection}

Generate a creative outline that explores MULTIPLE DIRECTIONS this article could take. Each main point should represent a DIFFERENT ANGLE or APPROACH, not sequential steps.

Think of this as brainstorming: What are the various perspectives, themes, or angles this topic could explore?

Format your response as an HTML ordered list with nested ORDERED lists for sub-points:
<ol>
  <li>
    First major angle
    <ol>
      <li>Supporting point or exploration</li>
      <li>Another sub-point</li>
    </ol>
  </li>
  <li>
    Second major angle/direction
    <ol>
      <li>Supporting point</li>
      <li>
        Additional point
      </li>
      <li>
        Another point
        <ol>
          <li>Supporting point</li>
          <li>
            Additional point
          </li>
        </ol>
      </li>
    </ol>
  </li>
</ol>

Provide 4-7 main directions, each with 2-4 sub-points. Be creative and divergent - the author will select which directions to pursue.

Respond ONLY with the HTML list, no other text.`;

    const response = await withRetry(
      () =>
        this.client.messages.create({
          model: this.model,
          max_tokens: 2000,
          messages: [{ role: 'user', content: prompt }],
        }),
      {},
      'Claude generateOutline'
    );

    const textContent = response.content.find((c) => c.type === 'text');
    if (!textContent || textContent.type !== 'text') {
      throw new Error('No text response from Claude');
    }

    return filterAIArtifacts(textContent.text);
  }

  async draftSection(
    title: string,
    fullOutline: string,
    sectionHeading: string,
    sectionIndex: number,
    totalSections: number,
    previousContent: string,
    styleguide: string
  ): Promise<string> {
    const prompt = `You are writing section ${sectionIndex + 1} of ${totalSections} for an article.

ARTICLE TITLE: ${title}

FULL OUTLINE:
${fullOutline}

CURRENT SECTION TO WRITE: ${sectionHeading}

${previousContent ? `PREVIOUSLY WRITTEN CONTENT:\n${previousContent}\n\n` : ''}WRITING STYLE GUIDE:
${styleguide}

Write this section now. Start with an <h2> heading, then write 300-600 words of engaging, well-structured content.

Guidelines:
- Follow the writing style guide above closely — match the voice, sentence rhythm, argument structure, and lexical preferences described
- Include specific examples or details where appropriate
- Ensure smooth transitions if there is previous content
- Use paragraphs, and include subheadings (<h3>) if needed for longer sections
- Do not repeat content from previous sections

Respond ONLY with the HTML content for this section (starting with <h2>), no other text.`;

    const response = await withRetry(
      () =>
        this.client.messages.create({
          model: this.model,
          max_tokens: 2000,
          messages: [{ role: 'user', content: prompt }],
        }),
      {},
      'Claude draftSection'
    );

    const textContent = response.content.find((c) => c.type === 'text');
    if (!textContent || textContent.type !== 'text') {
      throw new Error('No text response from Claude');
    }

    return filterAIArtifacts(textContent.text);
  }
}

// ============================================================================
// Ghost Client
// ============================================================================

class GhostClient {
  private api: InstanceType<typeof GhostAdminAPI>;

  constructor(cfg: Config['ghost']) {
    this.api = new GhostAdminAPI({
      url: cfg.url,
      key: cfg.adminApiKey,
      version: cfg.apiVersion,
    });
  }

  async getEmptyDrafts(): Promise<GhostPost[]> {
    const log = logger.child('getEmptyDrafts');
    const posts: GhostPost[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
      const batch = await withRetry(
        () =>
          this.api.posts.browse({
            filter: 'status:draft',
            limit: 100,
            page,
            include: 'tags',
          }),
        {},
        'Ghost getEmptyDrafts'
      );

      for (const post of batch) {
        const html = (post.html || '').trim();
        if (!html) {
          posts.push({
            id: post.id,
            uuid: post.uuid,
            slug: post.slug,
            title: post.title,
            html: post.html || '',
            updated_at: post.updated_at,
            tags: (post.tags || []).map((t: { id: string; name: string; slug: string }) => ({
              id: t.id,
              name: t.name,
              slug: t.slug,
            })),
          });
        }
      }

      hasMore = (batch.meta?.pagination?.pages ?? 0) > page;
      page++;
    }

    log.debug(`Found ${posts.length} empty Ghost drafts`);
    return posts;
  }

  async getPost(ghostId: string): Promise<GhostPost | null> {
    try {
      const post = await withRetry(
        () => this.api.posts.read({ id: ghostId, include: 'tags' }),
        {},
        'Ghost getPost'
      );
      return {
        id: post.id,
        uuid: post.uuid,
        slug: post.slug,
        title: post.title,
        html: post.html,
        updated_at: post.updated_at,
        tags: (post.tags || []).map((t: { id: string; name: string; slug: string }) => ({
          id: t.id,
          name: t.name,
          slug: t.slug,
        })),
        custom_excerpt: post.custom_excerpt,
        meta_description: post.meta_description,
      };
    } catch {
      return null;
    }
  }

  async createRawDraft(title: string, html: string): Promise<GhostPost> {
    try {
      const post = await withRetry(
        () =>
          this.api.posts.add(
            {
              title,
              html,
              status: 'draft',
            },
            { source: 'html' }
          ),
        {},
        'Ghost createRawDraft'
      );

      return {
        id: post.id,
        uuid: post.uuid,
        slug: post.slug,
        title: post.title,
        html: post.html,
        updated_at: post.updated_at,
        tags: [],
      };
    } catch (error) {
      // Log full error details for debugging
      console.error('Ghost API error details:', JSON.stringify(error, null, 2));
      console.error('Title length:', title.length);
      console.error('HTML length:', html.length);
      console.error('HTML preview (first 500 chars):', html.substring(0, 500));
      throw error;
    }
  }

  async updatePostContent(
    ghostId: string,
    updatedAt: string,
    title: string,
    html: string
  ): Promise<GhostPost> {
    const post = await withRetry(
      () =>
        this.api.posts.edit(
          {
            id: ghostId,
            title,
            html,
            updated_at: updatedAt,
          },
          { source: 'html' }
        ),
      {},
      'Ghost updatePostContent'
    );

    return {
      id: post.id,
      uuid: post.uuid,
      slug: post.slug,
      title: post.title,
      html: post.html,
      updated_at: post.updated_at,
      tags: (post.tags || []).map((t: { id: string; name: string; slug: string }) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
      })),
    };
  }

  async updatePost(
    ghostId: string,
    updatedAt: string,
    title: string,
    enhancements: ClaudeEnhancements
  ): Promise<GhostPost> {
    const post = await withRetry(
      () =>
        this.api.posts.edit(
          {
            id: ghostId,
            title,
            html: enhancements.enhancedContent,
            custom_excerpt: enhancements.summary,
            meta_description: enhancements.metaDescription,
            codeinjection_head: `<!-- Cover Image Suggestion: ${enhancements.coverImageSuggestion.replace(/-->/g, '—>')} -->`,
            updated_at: updatedAt,
          },
          { source: 'html' }
        ),
      {},
      'Ghost updatePost'
    );

    return {
      id: post.id,
      uuid: post.uuid,
      slug: post.slug,
      title: post.title,
      html: post.html,
      updated_at: post.updated_at,
      tags: (post.tags || []).map((t: { id: string; name: string; slug: string }) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
      })),
    };
  }
}

// ============================================================================
// Main Publisher Logic
// ============================================================================

interface ProcessOptions {
  dryRun?: boolean;
  skipStatusCheck?: boolean;
  statusFilter?: string;
  forceDirection?: ForceDirection;
  enhance?: boolean;
}

async function processPage(
  pageId: string,
  cfg: Config,
  options: ProcessOptions = {}
): Promise<ProcessResult> {
  const log = logger.child('processPage');
  const { dryRun = false, skipStatusCheck = false, statusFilter, forceDirection, enhance = false } = options;

  const notion = new NotionClient(cfg.notion);
  const ghost = new GhostClient(cfg.ghost);

  try {
    // 1. Fetch content from Notion
    log.debug('Fetching page from Notion', { pageId });
    const notionPage = await notion.getPageContent(pageId);
    log.info(`Processing: "${notionPage.title}"`, { pageId, ghostId: notionPage.ghostId, status: notionPage.status });
    log.debug('Page details', {
      lastEditedTime: notionPage.lastEditedTime.toISOString(),
      contentLength: notionPage.content.length,
      blockCount: notionPage.blocks.length,
      status: notionPage.status,
    });

    // Check status filter (unless skipStatusCheck is true)
    if (!skipStatusCheck) {
      const requiredStatus = statusFilter ?? cfg.notion.draftStatusValue;
      if (notionPage.status !== requiredStatus) {
        log.info(`Skipping: status is "${notionPage.status}", not "${requiredStatus}"`);
        return {
          pageId,
          title: notionPage.title,
          ghostPostId: notionPage.ghostId || '',
          ghostSlug: '',
          success: true,
          syncDirection: 'none',
        };
      }
    }

    // 2. Check if this page has an existing Ghost post
    if (notionPage.ghostId) {
      log.debug('Found Ghost ID, fetching existing post', { ghostId: notionPage.ghostId });
      const existingGhostPost = await ghost.getPost(notionPage.ghostId);

      if (existingGhostPost) {
        // Determine sync direction
        const ghostUpdatedAt = new Date(existingGhostPost.updated_at);
        log.debug('Comparing timestamps', {
          notionLastEdited: notionPage.lastEditedTime.toISOString(),
          ghostUpdatedAt: ghostUpdatedAt.toISOString(),
          forceDirection: forceDirection || 'auto',
        });

        // Determine direction: forced or based on timestamps
        let direction: 'notion-to-ghost' | 'ghost-to-notion' | 'none';
        if (forceDirection) {
          direction = forceDirection;
          log.info(`Forcing sync direction: ${direction}`);
        } else if (notionPage.lastEditedTime > ghostUpdatedAt) {
          direction = 'notion-to-ghost';
        } else if (ghostUpdatedAt > notionPage.lastEditedTime) {
          direction = 'ghost-to-notion';
        } else {
          direction = 'none';
        }

        if (direction === 'notion-to-ghost') {
          // Update Ghost from Notion
          log.info('Syncing Notion → Ghost');

          if (dryRun) {
            log.info('[DRY RUN] Would update Ghost post', { ghostId: notionPage.ghostId });
            return {
              pageId,
              title: notionPage.title,
              ghostPostId: existingGhostPost.id,
              ghostSlug: existingGhostPost.slug,
              success: true,
              syncDirection: 'notion-to-ghost',
            };
          }

          const syncContent = notionPage.draftContent || notionPage.content;
          let updatedPost: GhostPost;

          if (enhance) {
            log.debug('Enhancing content with Claude');
            const claude = new ClaudeEnhancer(cfg.anthropic);
            const enhancements = await claude.enhance(notionPage.title, syncContent);
            log.debug('Claude enhancements received', {
              summaryLength: enhancements.summary.length,
              metaDescriptionLength: enhancements.metaDescription.length,
            });

            updatedPost = await ghost.updatePost(
              notionPage.ghostId,
              existingGhostPost.updated_at,
              notionPage.title,
              enhancements
            );
            log.info('Ghost post updated with enhancements', { ghostId: updatedPost.id, slug: updatedPost.slug });
          } else {
            updatedPost = await ghost.updatePostContent(
              notionPage.ghostId,
              existingGhostPost.updated_at,
              notionPage.title,
              syncContent
            );
            log.info('Ghost post updated', { ghostId: updatedPost.id, slug: updatedPost.slug });
          }

          return {
            pageId,
            title: notionPage.title,
            ghostPostId: updatedPost.id,
            ghostSlug: updatedPost.slug,
            success: true,
            syncDirection: 'notion-to-ghost',
          };
        } else if (direction === 'ghost-to-notion') {
          // Update Notion from Ghost
          log.info('Syncing Ghost → Notion');

          if (dryRun) {
            log.info('[DRY RUN] Would update Notion page from Ghost', {
              ghostId: existingGhostPost.id,
              ghostTags: existingGhostPost.tags.map((t) => t.name),
            });
            return {
              pageId,
              title: notionPage.title,
              ghostPostId: existingGhostPost.id,
              ghostSlug: existingGhostPost.slug,
              success: true,
              syncDirection: 'ghost-to-notion',
            };
          }

          log.debug('Updating Notion page from Ghost', {
            ghostTitle: existingGhostPost.title,
            ghostTags: existingGhostPost.tags.map((t) => t.name),
          });

          await notion.updatePageFromGhost(pageId, existingGhostPost);
          log.info('Notion page updated from Ghost', {
            tags: existingGhostPost.tags.map((t) => t.name),
          });

          return {
            pageId,
            title: existingGhostPost.title,
            ghostPostId: existingGhostPost.id,
            ghostSlug: existingGhostPost.slug,
            success: true,
            syncDirection: 'ghost-to-notion',
          };
        } else {
          // Same timestamp - no sync needed
          log.info('Timestamps match, no sync needed');
          return {
            pageId,
            title: notionPage.title,
            ghostPostId: existingGhostPost.id,
            ghostSlug: existingGhostPost.slug,
            success: true,
            syncDirection: 'none',
          };
        }
      }
      // Ghost post not found despite having ID - fall through to create new
      log.warn('Ghost ID exists but post not found, will create new', { ghostId: notionPage.ghostId });
    }

    // 3. No Ghost ID or Ghost post not found - create new Ghost draft
    log.info('Creating new Ghost draft');

    if (dryRun) {
      log.info(`[DRY RUN] Would create new Ghost draft, save ID to Notion${enhance ? ', then enhance' : ''}`);
      return {
        pageId,
        title: notionPage.title,
        ghostPostId: '(dry-run)',
        ghostSlug: '(dry-run)',
        success: true,
        syncDirection: 'created',
      };
    }

    // Step 1: Create raw Ghost draft with unenhanced content
    log.info('Creating raw Ghost draft');
    const newSyncContent = notionPage.draftContent || notionPage.content;
    const ghostPost = await ghost.createRawDraft(notionPage.title, newSyncContent);
    log.info('Ghost draft created', { ghostId: ghostPost.id, slug: ghostPost.slug });

    // Step 2: Save Ghost ID to Notion immediately
    try {
      log.debug('Saving Ghost ID to Notion');
      await notion.setGhostId(pageId, ghostPost.id);
      log.debug('Ghost ID saved to Notion');
    } catch (notionError) {
      log.error('Failed to save Ghost ID to Notion (Ghost post was created)', {
        ghostId: ghostPost.id,
        error: notionError instanceof Error ? notionError.message : String(notionError),
      });
    }

    if (enhance) {
      // Step 3: Enhance content with Claude
      log.debug('Enhancing content with Claude');
      const claude = new ClaudeEnhancer(cfg.anthropic);
      const enhancements = await claude.enhance(notionPage.title, newSyncContent);
      log.debug('Claude enhancements received', {
        summaryLength: enhancements.summary.length,
        metaDescriptionLength: enhancements.metaDescription.length,
        coverImageSuggestion: enhancements.coverImageSuggestion.substring(0, 100) + '...',
      });

      // Step 4: Update Ghost post with enhanced content
      log.info('Updating Ghost post with enhancements');
      const updatedPost = await ghost.updatePost(
        ghostPost.id,
        ghostPost.updated_at,
        notionPage.title,
        enhancements
      );
      log.info('Ghost post updated with enhancements', { ghostId: updatedPost.id, slug: updatedPost.slug });

      return {
        pageId,
        title: notionPage.title,
        ghostPostId: updatedPost.id,
        ghostSlug: updatedPost.slug,
        success: true,
        syncDirection: 'created',
      };
    }

    return {
      pageId,
      title: notionPage.title,
      ghostPostId: ghostPost.id,
      ghostSlug: ghostPost.slug,
      success: true,
      syncDirection: 'created',
    };
  } catch (error) {
    log.error('Failed to process page', {
      pageId,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      pageId,
      title: 'Unknown',
      ghostPostId: '',
      ghostSlug: '',
      success: false,
      syncDirection: 'none',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function processPages(
  cfg: Config,
  options: ProcessOptions = {}
): Promise<ProcessResult[]> {
  const log = logger.child('processPages');
  const { skipStatusCheck = false, statusFilter } = options;

  const notion = new NotionClient(cfg.notion);

  // Determine which pages to fetch based on options
  let pages;
  if (skipStatusCheck) {
    log.info('Fetching all pages from Notion (no status filter)');
    pages = await notion.getPages({ all: true });
  } else {
    const status = statusFilter ?? cfg.notion.draftStatusValue;
    log.info(`Fetching pages with status "${status}" from Notion`);
    pages = await notion.getPages({ status });
  }
  log.info(`Found ${pages.length} page(s)`);

  if (pages.length === 0) {
    log.info('No draft pages to process');
    return [];
  }

  const results: ProcessResult[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const title = notion.extractTitle(page);
    log.info(`Processing page ${i + 1}/${pages.length}: "${title}"`, { pageId: page.id });
    const result = await processPage(page.id, cfg, options);
    results.push(result);

    if (result.success) {
      log.info(`Completed: ${result.syncDirection}`, { title: result.title });
    } else {
      log.error(`Failed: ${result.error}`, { title: result.title });
    }
  }

  return results;
}

// ============================================================================
// Outline Mode Processing
// ============================================================================

interface OutlineOptions {
  dryRun?: boolean;
}

async function processOutlineMode(
  pageId: string,
  cfg: Config,
  options: OutlineOptions = {}
): Promise<OutlineResult> {
  const log = logger.child('processOutlineMode');
  const { dryRun = false } = options;

  const notion = new NotionClient(cfg.notion);
  const claude = new ClaudeEnhancer(cfg.anthropic);

  try {
    // 1. Fetch content from Notion
    log.debug('Fetching page from Notion', { pageId });
    const notionPage = await notion.getPageContent(pageId);
    log.info(`Processing outline for: "${notionPage.title}"`, { pageId, status: notionPage.status });

    // 2. Verify status is "Outline"
    if (notionPage.status !== 'Outline') {
      log.info(`Skipping: status is "${notionPage.status}", not "Outline"`);
      return {
        pageId,
        title: notionPage.title,
        success: true,
        outlineGenerated: false,
        statusUpdated: false,
      };
    }

    // 3. Generate outline with Claude
    log.info('Generating outline with Claude');

    if (dryRun) {
      log.info('[DRY RUN] Would generate outline and update status to "Brainstorm"');
      return {
        pageId,
        title: notionPage.title,
        success: true,
        outlineGenerated: false,
        statusUpdated: false,
      };
    }

    const cleanTitle = notionPage.title.replace(/^\[IDEA]\s*/i, '');
    const outlineHtml = await claude.generateOutline(cleanTitle, notionPage.content);
    log.debug('Outline generated', { length: outlineHtml.length });
    log.debug('Generated outline content:\n' + outlineHtml);

    // 5. Append outline with separator
    const separator = '<hr /><h2>Generated Outline</h2>';
    await notion.appendContent(pageId, separator + '\n' + outlineHtml);
    log.info('Outline appended to page');

    // 6. Update status to "Brainstorm"
    await notion.setStatus(pageId, 'Brainstorm');
    log.info('Status updated to "Brainstorm"');

    return {
      pageId,
      title: notionPage.title,
      success: true,
      outlineGenerated: true,
      statusUpdated: true,
    };
  } catch (error) {
    log.error('Failed to process outline', {
      pageId,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      pageId,
      title: 'Unknown',
      success: false,
      outlineGenerated: false,
      statusUpdated: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function processOutlinePages(
  cfg: Config,
  options: OutlineOptions = {}
): Promise<OutlineResult[]> {
  const log = logger.child('processOutlinePages');

  const notion = new NotionClient(cfg.notion);

  log.info('Fetching pages with status "Outline" from Notion');
  const pages = await notion.getPages({ status: 'Outline' });
  log.info(`Found ${pages.length} page(s)`);

  if (pages.length === 0) {
    log.info('No outline pages to process');
    return [];
  }

  const results: OutlineResult[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const title = notion.extractTitle(page);
    log.info(`Processing page ${i + 1}/${pages.length}: "${title}"`, { pageId: page.id });
    const result = await processOutlineMode(page.id, cfg, options);
    results.push(result);

    if (result.success) {
      log.info(`Completed: outline ${result.outlineGenerated ? 'generated' : 'skipped'}`, { title: result.title });
    } else {
      log.error(`Failed: ${result.error}`, { title: result.title });
    }
  }

  return results;
}

// ============================================================================
// Brainstorm Mode Processing
// ============================================================================

interface BrainstormOptions {
  dryRun?: boolean;
}

async function processBrainstormMode(
  pageId: string,
  cfg: Config,
  options: BrainstormOptions = {}
): Promise<BrainstormResult> {
  const log = logger.child('processBrainstormMode');
  const { dryRun = false } = options;

  const notion = new NotionClient(cfg.notion);
  const claude = new ClaudeEnhancer(cfg.anthropic);

  try {
    // 1. Fetch content from Notion
    log.debug('Fetching page from Notion', { pageId });
    const notionPage = await notion.getPageContent(pageId);
    log.info(`Processing brainstorm for: "${notionPage.title}"`, { pageId, status: notionPage.status });

    // 2. Verify status is "Brainstorm"
    if (notionPage.status !== 'Brainstorm') {
      log.info(`Skipping: status is "${notionPage.status}", not "Brainstorm"`);
      return {
        pageId,
        title: notionPage.title,
        success: true,
        sectionsCompleted: 0,
        totalSections: 0,
        statusUpdated: false,
      };
    }

    // 3. Check for outline (numbered list)
    if (!notion.hasOutline(notionPage)) {
      log.warn('Page has no outline (numbered list) to brainstorm from');
      return {
        pageId,
        title: notionPage.title,
        success: false,
        sectionsCompleted: 0,
        totalSections: 0,
        statusUpdated: false,
        error: 'Page has no outline (numbered list items)',
      };
    }

    // 4. Extract outline sections
    const sections = notion.extractOutlineSections(notionPage);
    log.info(`Found ${sections.length} outline sections`);

    if (dryRun) {
      log.info('[DRY RUN] Would draft sections and update status to "Draft"', {
        sections: sections.map((s, i) => `${i + 1}. ${s.substring(0, 50)}...`),
      });
      return {
        pageId,
        title: notionPage.title,
        success: true,
        sectionsCompleted: 0,
        totalSections: sections.length,
        statusUpdated: false,
      };
    }

    // 5. Load writing style guide
    const styleguidePath = join(__dirname, 'STYLEGUIDE.md');
    let styleguide: string;
    try {
      styleguide = readFileSync(styleguidePath, 'utf-8');
      log.debug('Loaded writing style guide', { length: styleguide.length });
    } catch (err) {
      log.warn('Could not load STYLEGUIDE.md, proceeding without style guide', {
        path: styleguidePath,
        error: err instanceof Error ? err.message : String(err),
      });
      styleguide = '';
    }

    // 6. Draft each section, saving after each
    const fullOutline = sections.map((s, i) => `${i + 1}. ${s}`).join('\n');
    let previousContent = '';
    let completedSections = 0;

    // Add separator before drafted content
    await notion.appendContent(pageId, '<hr /><h2>Draft Content</h2>');

    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      log.info(`Drafting section ${i + 1}/${sections.length}: "${section.substring(0, 50)}..."`);

      const sectionHtml = await claude.draftSection(
        notionPage.title,
        fullOutline,
        section,
        i,
        sections.length,
        previousContent,
        styleguide
      );

      log.debug(`Section ${i + 1} drafted content:\n` + sectionHtml);

      await notion.appendContent(pageId, sectionHtml);
      previousContent += '\n' + sectionHtml;
      completedSections++;

      log.debug(`Section ${i + 1} saved to Notion`, { length: sectionHtml.length });
    }

    // 7. Update status to "Draft"
    await notion.setStatus(pageId, 'Draft');
    log.info('Status updated to "Draft"');

    return {
      pageId,
      title: notionPage.title,
      success: true,
      sectionsCompleted: completedSections,
      totalSections: sections.length,
      statusUpdated: true,
    };
  } catch (error) {
    log.error('Failed to process brainstorm', {
      pageId,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      pageId,
      title: 'Unknown',
      success: false,
      sectionsCompleted: 0,
      totalSections: 0,
      statusUpdated: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function processBrainstormPages(
  cfg: Config,
  options: BrainstormOptions = {}
): Promise<BrainstormResult[]> {
  const log = logger.child('processBrainstormPages');

  const notion = new NotionClient(cfg.notion);

  log.info('Fetching pages with status "Brainstorm" from Notion');
  const pages = await notion.getPages({ status: 'Brainstorm' });
  log.info(`Found ${pages.length} page(s)`);

  if (pages.length === 0) {
    log.info('No brainstorm pages to process');
    return [];
  }

  const results: BrainstormResult[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const title = notion.extractTitle(page);
    log.info(`Processing page ${i + 1}/${pages.length}: "${title}"`, { pageId: page.id });
    const result = await processBrainstormMode(page.id, cfg, options);
    results.push(result);

    if (result.success) {
      log.info(`Completed: ${result.sectionsCompleted}/${result.totalSections} sections drafted`, { title: result.title });
    } else {
      log.error(`Failed: ${result.error}`, { title: result.title });
    }
  }

  return results;
}

// ============================================================================
// Pull Ideas from Ghost Mode Processing
// ============================================================================

interface PullIdeasOptions {
  dryRun?: boolean;
}

async function processPullIdeasFromGhost(
  cfg: Config,
  options: PullIdeasOptions = {}
): Promise<PullIdeasResult> {
  const log = logger.child('pullIdeasFromGhost');
  const { dryRun = false } = options;

  const notion = new NotionClient(cfg.notion);
  const ghost = new GhostClient(cfg.ghost);

  // 1. Get all empty Ghost drafts
  log.info('Fetching empty Ghost drafts');
  const emptyDrafts = await ghost.getEmptyDrafts();
  log.info(`Found ${emptyDrafts.length} empty Ghost draft(s)`);

  if (emptyDrafts.length === 0) {
    return {
      ghostDraftsFound: 0,
      ideasCreated: 0,
      skippedAlreadyLinked: 0,
      results: [],
    };
  }

  // 2. Get all existing Ghost IDs in Notion to avoid duplicates
  log.info('Fetching existing Ghost IDs from Notion');
  const existingGhostIds = await notion.getAllGhostIds();
  log.debug(`Found ${existingGhostIds.size} existing Ghost IDs in Notion`);

  // 3. Create Notion pages for each empty draft
  const results: PullIdeasResult['results'] = [];
  let ideasCreated = 0;
  let skippedAlreadyLinked = 0;

  for (const draft of emptyDrafts) {
    if (existingGhostIds.has(draft.id)) {
      log.debug(`Skipping Ghost draft "${draft.title}" — already linked in Notion`, { ghostId: draft.id });
      results.push({
        ghostId: draft.id,
        title: draft.title,
        skipped: true,
      });
      skippedAlreadyLinked++;
      continue;
    }

    if (dryRun) {
      log.info(`[DRY RUN] Would create Notion page: "[IDEA] ${draft.title}"`, { ghostId: draft.id });
      results.push({
        ghostId: draft.id,
        title: draft.title,
        skipped: false,
      });
      ideasCreated++;
      continue;
    }

    try {
      const notionPageId = await notion.createIdeaPage(draft.title, draft.id);
      log.info(`Created Notion page: "[IDEA] ${draft.title}"`, { ghostId: draft.id, notionPageId });
      results.push({
        ghostId: draft.id,
        title: draft.title,
        notionPageId,
        skipped: false,
      });
      ideasCreated++;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log.error(`Failed to create Notion page for "${draft.title}"`, { ghostId: draft.id, error: msg });
      results.push({
        ghostId: draft.id,
        title: draft.title,
        skipped: false,
        error: msg,
      });
    }
  }

  log.info('Pull ideas complete', {
    ghostDraftsFound: emptyDrafts.length,
    ideasCreated,
    skippedAlreadyLinked,
  });

  return {
    ghostDraftsFound: emptyDrafts.length,
    ideasCreated,
    skippedAlreadyLinked,
    results,
  };
}

// ============================================================================
// DigitalOcean Function Entry Point
// ============================================================================

export async function main(
  event: FunctionEvent,
  context?: FunctionContext
): Promise<FunctionResponse> {
  let cfg: Config;

  try {
    cfg = loadConfig();
  } catch (error) {
    logger.error('Configuration error', { error: error instanceof Error ? error.message : String(error) });
    return {
      statusCode: 500,
      body: {
        error: 'Configuration error',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }

  try {
    const mode = event.mode || 'sync';

    if (mode === 'outline') {
      // Outline mode
      if (event.pageId) {
        const result = await processOutlineMode(event.pageId, cfg);
        return {
          statusCode: result.success ? 200 : 500,
          headers: { 'Content-Type': 'application/json' },
          body: result,
        };
      }

      const results = await processOutlinePages(cfg);
      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);

      return {
        statusCode: failed.length > 0 ? 207 : 200,
        headers: { 'Content-Type': 'application/json' },
        body: {
          message: `Processed ${results.length} pages in outline mode`,
          successful: successful.length,
          failed: failed.length,
          results,
          activationId: context?.activationId,
          timestamp: new Date().toISOString(),
        },
      };
    } else if (mode === 'brainstorm') {
      // Brainstorm mode
      if (event.pageId) {
        const result = await processBrainstormMode(event.pageId, cfg);
        return {
          statusCode: result.success ? 200 : 500,
          headers: { 'Content-Type': 'application/json' },
          body: result,
        };
      }

      const results = await processBrainstormPages(cfg);
      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);

      return {
        statusCode: failed.length > 0 ? 207 : 200,
        headers: { 'Content-Type': 'application/json' },
        body: {
          message: `Processed ${results.length} pages in brainstorm mode`,
          successful: successful.length,
          failed: failed.length,
          results,
          activationId: context?.activationId,
          timestamp: new Date().toISOString(),
        },
      };
    } else if (mode === 'pull-ideas-from-ghost') {
      // Pull ideas from Ghost mode
      const result = await processPullIdeasFromGhost(cfg);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: {
          message: `Found ${result.ghostDraftsFound} empty drafts, created ${result.ideasCreated} ideas`,
          ...result,
          activationId: context?.activationId,
          timestamp: new Date().toISOString(),
        },
      };
    } else {
      // Default sync mode
      if (event.pageId) {
        const result = await processPage(event.pageId, cfg);
        return {
          statusCode: result.success ? 200 : 500,
          headers: { 'Content-Type': 'application/json' },
          body: result,
        };
      }

      const results = await processPages(cfg);
      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);

      return {
        statusCode: failed.length > 0 ? 207 : 200,
        headers: { 'Content-Type': 'application/json' },
        body: {
          message: `Processed ${results.length} pages`,
          successful: successful.length,
          failed: failed.length,
          results,
          activationId: context?.activationId,
          timestamp: new Date().toISOString(),
        },
      };
    }
  } catch (error) {
    logger.error('Function execution failed', { error: error instanceof Error ? error.message : String(error) });
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: {
        error: 'Function execution failed',
        message: error instanceof Error ? error.message : String(error),
        activationId: context?.activationId,
      },
    };
  }
}

// ============================================================================
// CLI Entry Point
// ============================================================================

async function runCLI(): Promise<void> {
  const argv = buildCLI();

  // Map yargs output to CLIOptions
  const options: CLIOptions = {
    pageId: argv['page-id'],
    verbose: argv.verbose,
    dryRun: argv['dry-run'],
    help: false, // yargs handles --help automatically
    allStatuses: argv.all,
    status: argv.status,
    forceDirection: argv['to-ghost']
      ? 'notion-to-ghost'
      : argv['to-notion']
        ? 'ghost-to-notion'
        : undefined,
    enhance: argv.enhance,
    mode: argv._[0] as ProcessingMode,
  };

  if (options.verbose) {
    setLogLevel('debug');
  }

  const modeLabels: Record<ProcessingMode, string> = {
    sync: 'Notion → Ghost sync',
    outline: 'Outline generation',
    brainstorm: 'Brainstorm drafting',
    'pull-ideas-from-ghost': 'Pull ideas from Ghost',
  };
  logger.info(`Starting ${modeLabels[options.mode]}`);

  let cfg: Config;
  try {
    cfg = loadConfig();
    logger.debug('Configuration loaded', {
      notionDatabase: cfg.notion.databaseId,
      ghostUrl: cfg.ghost.url,
      model: cfg.anthropic.model,
    });
  } catch (error) {
    logger.error('Configuration error', { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }

  const processOptions: ProcessOptions = {
    dryRun: options.dryRun,
    skipStatusCheck: options.allStatuses,
    statusFilter: options.status,
    forceDirection: options.forceDirection,
    enhance: options.enhance,
  };

  if (options.dryRun) {
    logger.info('Running in DRY RUN mode - no changes will be made');
  }

  if (options.forceDirection) {
    logger.info(`Forcing sync direction: ${options.forceDirection}`);
  }

  try {
    if (options.mode === 'outline') {
      // Outline mode processing
      let results: OutlineResult[];

      if (options.pageId) {
        logger.info('Processing single page for outline', { pageId: options.pageId });
        const result = await processOutlineMode(options.pageId, cfg, { dryRun: options.dryRun });
        results = [result];
      } else {
        results = await processOutlinePages(cfg, { dryRun: options.dryRun });
      }

      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);
      const generated = results.filter((r) => r.outlineGenerated);

      logger.info('Outline mode complete', {
        total: results.length,
        successful: successful.length,
        failed: failed.length,
        outlinesGenerated: generated.length,
      });

      if (failed.length > 0) {
        logger.warn('Failed pages:');
        failed.forEach((r) => logger.warn(`  - ${r.title}: ${r.error}`));
        process.exit(1);
      }
    } else if (options.mode === 'brainstorm') {
      // Brainstorm mode processing
      let results: BrainstormResult[];

      if (options.pageId) {
        logger.info('Processing single page for brainstorm', { pageId: options.pageId });
        const result = await processBrainstormMode(options.pageId, cfg, { dryRun: options.dryRun });
        results = [result];
      } else {
        results = await processBrainstormPages(cfg, { dryRun: options.dryRun });
      }

      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);
      const totalSections = results.reduce((sum, r) => sum + r.sectionsCompleted, 0);

      logger.info('Brainstorm mode complete', {
        total: results.length,
        successful: successful.length,
        failed: failed.length,
        totalSectionsDrafted: totalSections,
      });

      if (failed.length > 0) {
        logger.warn('Failed pages:');
        failed.forEach((r) => logger.warn(`  - ${r.title}: ${r.error}`));
        process.exit(1);
      }
    } else if (options.mode === 'pull-ideas-from-ghost') {
      // Pull ideas from Ghost mode
      const result = await processPullIdeasFromGhost(cfg, { dryRun: options.dryRun });

      logger.info('Pull ideas from Ghost complete', {
        ghostDraftsFound: result.ghostDraftsFound,
        ideasCreated: result.ideasCreated,
        skippedAlreadyLinked: result.skippedAlreadyLinked,
      });

      const errors = result.results.filter((r) => r.error);
      if (errors.length > 0) {
        logger.warn('Failed ideas:');
        errors.forEach((r) => logger.warn(`  - ${r.title}: ${r.error}`));
        process.exit(1);
      }
    } else {
      // Default sync mode
      let results: ProcessResult[];

      if (options.pageId) {
        logger.info('Processing single page', { pageId: options.pageId });
        const result = await processPage(options.pageId, cfg, processOptions);
        results = [result];
      } else {
        results = await processPages(cfg, processOptions);
      }

      // Summary
      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);
      const created = results.filter((r) => r.syncDirection === 'created');
      const updated = results.filter((r) => r.syncDirection === 'notion-to-ghost');
      const skipped = results.filter((r) => r.syncDirection === 'none' || r.syncDirection === 'ghost-to-notion');

      logger.info('Sync complete', {
        total: results.length,
        successful: successful.length,
        failed: failed.length,
        created: created.length,
        updated: updated.length,
        skipped: skipped.length,
      });

      if (failed.length > 0) {
        logger.warn('Failed pages:');
        failed.forEach((r) => logger.warn(`  - ${r.title}: ${r.error}`));
        process.exit(1);
      }
    }

    process.exit(0);
  } catch (error) {
    logger.error('Processing failed', { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }
}

// Run CLI if executed directly
if (require.main === module) {
  runCLI();
}
