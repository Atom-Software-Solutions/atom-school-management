/**
 * One real call to the assistant model with the production prompt and tool.
 * Usage: npx tsx scripts/smoke-assistant.ts "your question"
 */
import 'dotenv/config';
import Anthropic from '@anthropic-ai/sdk';
import helpIndex from '../src/assistant/help-index.json';
import type { HelpIndex } from '../src/assistant/help-articles';
import { ASSISTANT_MODEL, buildSystemPrompt, MAX_TOKENS, SUPPORT_TICKET_TOOL } from '../src/assistant/prompt';

async function main() {
  const client = new Anthropic();
  const question = process.argv[2] ?? 'How do I enrol a student in a class?';
  const stream = client.messages.stream({
    model: ASSISTANT_MODEL,
    max_tokens: MAX_TOKENS,
    system: buildSystemPrompt(helpIndex as HelpIndex, { role: 'TEACHER', page: '/students', schoolName: 'Test School' }),
    tools: [SUPPORT_TICKET_TOOL],
    messages: [{ role: 'user', content: question }],
  });
  for await (const e of stream) {
    if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') process.stdout.write(e.delta.text);
  }
  const msg = await stream.finalMessage();
  console.log('\n---');
  console.log('stop_reason:', msg.stop_reason);
  console.log('tool calls:', JSON.stringify(msg.content.filter((b) => b.type === 'tool_use')));
  console.log('usage:', JSON.stringify(msg.usage));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
