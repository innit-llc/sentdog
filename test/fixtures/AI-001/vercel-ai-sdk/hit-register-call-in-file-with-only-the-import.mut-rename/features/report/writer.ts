import { streamText } from 'ai';
import { composeModel } from '../../lib/models';

export const reportWriter = {
  write: async (topic: string) => {
    const { text } = streamText({ model: composeModel(), prompt: topic });
    return await text;
  },
};
