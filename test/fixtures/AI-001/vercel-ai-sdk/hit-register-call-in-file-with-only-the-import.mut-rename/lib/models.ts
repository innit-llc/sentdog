import { openai } from '@ai-sdk/openai';

export const composeModel = () => openai('gpt-4o-mini');
