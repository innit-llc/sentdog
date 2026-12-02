import {
  streamText,
} from "ai";
import { draftModel } from "../../lib/providers";

export const sheetHandler = {
  create: async (
    title: string,
  ) => {
    const { text } = streamText({
      model: draftModel(),
      prompt: title,
    });
    return await text;
  },
};
