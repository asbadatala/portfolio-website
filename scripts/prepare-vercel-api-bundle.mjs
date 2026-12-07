#!/usr/bin/env node
/**
 * Copy site content the Python API must read at runtime into api_bundle/.
 * Vercel serves public/ from the CDN only; the serverless bundle needs this copy.
 */
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEST = join(ROOT, 'api_bundle', 'public');

rmSync(join(ROOT, 'api_bundle'), { recursive: true, force: true });
mkdirSync(join(DEST, 'content'), { recursive: true });
mkdirSync(join(DEST, 'blog'), { recursive: true });

cpSync(join(ROOT, 'public', 'content'), join(DEST, 'content'), { recursive: true });
cpSync(join(ROOT, 'public', 'blog'), join(DEST, 'blog'), { recursive: true });
// The knowledge base goes into every prompt (services/content.py knowledge_base()).
cpSync(join(ROOT, 'data_ingestion', 'documents'), join(ROOT, 'api_bundle', 'kb'), { recursive: true });

console.log('Prepared api_bundle/public for Vercel Python function');