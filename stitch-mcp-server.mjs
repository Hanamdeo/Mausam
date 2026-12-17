import { StitchProxy } from '@google/stitch-sdk';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

if (!process.env.STITCH_API_KEY) {
  console.error('Set STITCH_API_KEY in the environment before starting the Stitch MCP server.');
  process.exit(1);
}

const proxy = new StitchProxy({ apiKey: process.env.STITCH_API_KEY });
await proxy.start(new StdioServerTransport());
